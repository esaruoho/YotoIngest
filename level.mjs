// REPORT-CARD >> features/yoto-sync.feature
// Yoto runs ffmpeg's loudnorm on every upload (YOTO.md section 13). It applies ONE plain volume change only when the
// song's range (LRA) is at most 7 and its peak, brought to -16 LUFS, is at most -2 dBTP. Otherwise it reshapes the song
// as it plays and lands up to 2 dB too loud. So: songs that fit get one fixed gain and nothing else. The others get
// the least levelling that makes them fit: a ride over seconds, and soft dips where a peak is still too high.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { render } from './audio.mjs';

const run = promisify(execFile);
const YOTO = { lufs: -16, peak: -2, range: 7 };
const MONO = 3.01; // Yoto counts a mono song as playing from both sides, ebur128 does not
const db = (x) => 10 ** (x / 20);

// What Yoto measures before it runs its filter. It uses ebur128: loudnorm's own meter can give a very different range.
export async function view(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', '-i', file, '-map', '0:a:0',
    '-af', 'ebur128=peak=true:dualmono=true:framelog=quiet', '-f', 'null', '-'], { maxBuffer: 64 * 1024 * 1024 });
  const sum = stderr.slice(stderr.lastIndexOf('Summary:')), get = (re) => Number(sum.match(re)?.[1]);
  const v = { lufs: get(/I:\s+(-?[\d.]+) LUFS/), peak: get(/Peak:\s+(-?[\d.]+) dBFS/), lra: get(/LRA:\s+(-?[\d.]+) LU/) };
  if (!Object.values(v).every(Number.isFinite)) throw new Error('Could not measure the levelled song.');
  return v;
}
export const plainForYoto = (v) => v.lra <= YOTO.range && v.peak + YOTO.lufs - v.lufs <= YOTO.peak;

// Loudest sample of every millisecond, oversampled so peaks between samples count.
function peaks(src, channels) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-i', src, '-map', '0:a:0', '-ac', String(channels), '-ar', '192000', '-f', 'f32le', '-']);
    const out = [], block = 192 * channels;
    let rest = Buffer.alloc(0), top = 0, n = 0;
    p.stdout.on('data', (d) => {
      const b = rest.length ? Buffer.concat([rest, d]) : d, whole = b.length >> 2;
      const f = b.byteOffset % 4 ? new Float32Array(Uint8Array.prototype.slice.call(b, 0, whole * 4).buffer) : new Float32Array(b.buffer, b.byteOffset, whole);
      for (let i = 0; i < whole; i++) { const a = Math.abs(f[i]); if (a > top) top = a; if (++n === block) { out.push(top); top = 0; n = 0; } }
      rest = Buffer.from(b.subarray(whole * 4));
    });
    p.on('error', reject);
    p.on('close', (code) => (code ? reject(new Error('Could not read the song.')) : resolve(Float32Array.from([...out, top]))));
  });
}

// Loudness of every 0.1 s, each over the 3 seconds around it.
async function loudness(src) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', src, '-map', '0:a:0', '-af',
    'ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.S:file=-', '-f', 'null', '-'], { maxBuffer: 256 * 1024 * 1024 });
  const s = stdout.split('\n').filter((l) => l.startsWith('lavfi.r128.S=')).map((l) => Number(l.slice(13)));
  return s.map((_, i) => { const v = s[Math.min(s.length - 1, Math.max(i + 15, 29))]; return Number.isFinite(v) ? v : -120; });
}

function rangeOf(s) {
  const loud = s.filter((x) => x > -70);
  const mean = 10 * Math.log10(loud.reduce((n, x) => n + 10 ** (x / 10), 0) / loud.length);
  const g = loud.filter((x) => x > mean - 20).sort((a, b) => a - b);
  return g[Math.round((g.length - 1) * 0.95)] - g[Math.round((g.length - 1) * 0.10)];
}

// dB per 0.1 s. Quiet parts come up, loud parts come down, by `share` of their distance from the song's loudness.
function rideCurve(s, middle, share) {
  const raw = s.map((x) => Math.max(-6, Math.min(6, -share * (Math.max(x, middle - 20) - middle))));
  const w = Array.from({ length: 31 }, (_, i) => Math.exp(-0.5 * ((i - 15) / 8) ** 2));
  return raw.map((_, i) => {
    let a = 0, b = 0;
    for (let k = -15; k <= 15; k++) if (i + k >= 0 && i + k < raw.length) { a += raw[i + k] * w[k + 15]; b += w[k + 15]; }
    return a / b;
  });
}

async function even(src, dst, m, target, step) {
  const channels = m.channels === 1 ? 1 : 2, layout = channels === 1 ? 'mono' : 'stereo', W = 60;
  const [top, heard] = await Promise.all([peaks(src, channels), loudness(src)]), s = channels === 1 ? heard.map((x) => x + MONO) : heard;
  const hann = Array.from({ length: 2 * W + 1 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 1)) / (2 * W + 2)));
  const total = hann.reduce((a, b) => a + b);
  const curveFile = `${dst}.gain`, tmp = `${dst}.part.mp3`;
  let base = target - m.lufs, ceiling = -2.4, wantRange = 6.7, best, closest = Infinity;
  await mkdir(path.dirname(dst), { recursive: true });
  try {
    for (let round = 0; round < 7; round++) {
      step(0.2 + round * 0.1);
      let ride = s.map(() => 0);
      if (rangeOf(s) > wantRange) {
        let lo = 0, hi = 0.9;
        for (let i = 0; i < 12; i++) { const k = (lo + hi) / 2; ride = rideCurve(s, m.lufs, k); if (rangeOf(s.map((x, j) => x + ride[j])) > wantRange) lo = k; else hi = k; }
        ride = rideCurve(s, m.lufs, hi);
      }
      const n = top.length, gain = new Float32Array(n + 5000), need = new Float32Array(n).fill(1), c = db(ceiling);
      for (let i = 0; i < gain.length; i++) {
        const x = Math.min(i / 100, ride.length - 1), j = Math.floor(x), next = ride[Math.min(j + 1, ride.length - 1)];
        gain[i] = db(base + ride[j] + (next - ride[j]) * (x - j));
      }
      let deepest = 1, dipped = 0;
      for (let i = 0; i < n; i++) {
        const p = top[i] * gain[i];
        if (p > c) for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) if (c / p < need[k]) need[k] = c / p;
      }
      const dip = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let a = 0;
        for (let k = -W; k <= W; k++) a += hann[k + W] * (need[Math.min(n - 1, Math.max(0, i + k))]);
        dip[i] = a / total; if (dip[i] < deepest) deepest = dip[i]; if (dip[i] < 0.989) dipped++;
      }
      for (let i = 0; i < n; i++) gain[i] *= dip[i];
      await writeFile(curveFile, Buffer.from(gain.buffer));
      await run('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-i', src, '-f', 'f32le', '-ar', '1000', '-ac', '1', '-i', curveFile,
        '-filter_complex', `[0:a:0]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=${layout}[a];` +
          `[1:a]aresample=44100,pan=${layout}|${channels === 1 ? 'c0=c0' : 'c0=c0|c1=c0'},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=${layout}[g];[a][g]amultiply[o]`,
        '-map', '[o]', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '320k', tmp]);
      const v = await view(tmp), over = v.peak + YOTO.lufs - v.lufs - YOTO.peak, off = target - v.lufs;
      const info = { ...v, ride: [Math.min(...ride), Math.max(...ride)].map((x) => Math.round(x * 10) / 10), dip: Math.round(-200 * Math.log10(deepest)) / 10, dipped: Math.round((dipped / n) * 1000) / 10 };
      const fits = plainForYoto(v), miss = Math.abs(off) + Math.max(0, over) + Math.max(0, v.lra - YOTO.range);
      if (miss < closest) { await rename(tmp, dst); best = info; closest = miss; }
      if (fits && Math.abs(off) <= 0.15) return info;
      base += off;
      if (over > -0.05) ceiling -= over + 0.1;
      if (v.lra > YOTO.range) wantRange -= v.lra - YOTO.range + 0.15;
    }
    return best;
  } finally { await rm(tmp, { force: true }); await rm(curveFile, { force: true }); }
}

// Returns { key, file, after, evened, plain }. `known` remembers what was measured before.
export async function level(src, hash, m, target, dir, known, step = () => {}) {
  if (m.channels === 1) m = { ...m, lufs: m.lufs + MONO };
  const gain = Math.round((target - m.lufs) * 100) / 100, short = hash.slice(0, 16);
  const at = (key) => ({ key, file: path.join(dir, `${key}.mp3`) });
  if (m.peak + gain <= YOTO.peak + 0.2) {
    const one = at(`${short}_${gain}dB`);
    const no = known[one.key]?.lra !== undefined && !plainForYoto(known[one.key]); // measured before: one gain is not enough
    if (!no && !existsSync(one.file)) step(0.1);
    if (!no) await render(src, one.file, gain);
    if (known[one.key]?.lra === undefined) known[one.key] = await view(one.file);
    if (plainForYoto(known[one.key])) return { ...one, after: known[one.key], evened: false, plain: true };
  }
  const two = at(`${short}_even1_${target}`);
  if (!existsSync(two.file) || !known[two.key]) known[two.key] = await even(src, two.file, m, target, step);
  return { ...two, after: known[two.key], evened: true, plain: plainForYoto(known[two.key]) };
}
