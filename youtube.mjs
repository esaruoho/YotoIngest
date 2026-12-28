// REPORT-CARD >> features/yoto-app.feature
// YouTube link -> mp3, with the same options as the ymp3 alias in ~/.bash_profile.
// The app for others carries its own yt-dlp, and fetches a newer one by itself when a download fails: YouTube changes often.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { ROOT, SHIPPED } from './sync.mjs';

const SITE = process.env.YOTO_YTDLP_SITE || 'https://github.com/yt-dlp/yt-dlp/releases', OWN = path.join(ROOT, 'yt-dlp');
const MISSING = SHIPPED ? 'The part that reads YouTube is missing. Download the app again.' : 'yt-dlp is not installed. Run: brew install yt-dlp';
// Nothing from this Mac's own yt-dlp settings, and the Node inside the app for YouTube's scripts.
const ALONE = SHIPPED ? ['--ignore-config', '--no-js-runtimes', '--js-runtimes', `node:${process.execPath}`, '--cache-dir', path.join(OWN, 'cache')] : [];
const line = (f) => readFile(f, 'utf8').then((t) => t.trim(), () => '');
// Dates as numbers, so 2026.9.1 comes before 2026.12.1.
const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

// The yt-dlp to use, and its version: the one inside the app, or a newer one fetched since.
async function program() {
  const inside = process.env.YOTO_YTDLP || (SHIPPED ? path.resolve(import.meta.dirname, '../yt-dlp/yt-dlp_macos') : 'yt-dlp');
  if (!SHIPPED) return { bin: inside, version: '' };
  const version = await line(path.join(path.dirname(inside), 'version')), got = await line(path.join(OWN, 'version'));
  return got && newer(got, version) ? { bin: path.join(OWN, got, 'yt-dlp_macos'), version: got } : { bin: inside, version };
}
let renewing = null, asked = -Infinity;
function renew(detail) { // asks at most once an hour; several failed songs share one try
  if (!renewing && performance.now() - asked > 3_600_000) {
    asked = performance.now();
    renewing = fetchNewer(detail).catch((e) => detail(`Newer yt-dlp: ${e.message}`)).finally(() => { renewing = null; });
  }
  return renewing;
}
async function fetchNewer(detail) {
  const get = async (url, ms) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`${r.status} from ${url}`); return r; };
  const to = await fetch(`${SITE}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  const v = to.headers.get('location')?.match(/\/tag\/(\d{4}\.\d{1,2}\.\d{1,2}(?:\.\d+)?)$/)?.[1], had = (await program()).version;
  if (!v || !newer(v, had)) return;
  const sums = await (await get(`${SITE}/download/${v}/SHA2-256SUMS`, 20_000)).text();
  const zip = Buffer.from(await (await get(`${SITE}/download/${v}/yt-dlp_macos.zip`, 300_000)).arrayBuffer());
  const sum = createHash('sha256').update(zip).digest('hex');
  if (!sums.split('\n').some((l) => l.trim() === `${sum}  yt-dlp_macos.zip`)) throw new Error(`${v} did not match its checksum`);
  await mkdir(OWN, { recursive: true });
  const part = await mkdtemp(path.join(OWN, 'part-')), run = promisify(execFile);
  try {
    await writeFile(path.join(part, 'y.zip'), zip);
    await run('/usr/bin/ditto', ['-xk', path.join(part, 'y.zip'), path.join(part, 'new')]);
    const says = (await run(path.join(part, 'new', 'yt-dlp_macos'), ['--version'], { timeout: 60_000 })).stdout.trim();
    if (says !== v) throw new Error(`${v} says it is ${says}`);
    await rm(path.join(OWN, v), { recursive: true, force: true });
    await rename(path.join(part, 'new'), path.join(OWN, v));
    await writeFile(path.join(OWN, 'version.tmp'), v); await rename(path.join(OWN, 'version.tmp'), path.join(OWN, 'version'));
    // The one used until now stays: another song may still be using it.
    for (const d of await readdir(OWN)) if (/^\d{4}\./.test(d) && d !== v && d !== had) await rm(path.join(OWN, d), { recursive: true, force: true });
    detail(`yt-dlp ${had || '?'} -> ${v}`);
  } finally { await rm(part, { recursive: true, force: true }); }
}
// Runs it; when it fails and there is a newer yt-dlp, once more with that one.
async function newest(run, failed, detail = () => {}, wait = () => {}) {
  const { bin } = await program();
  const first = await run(bin);
  if (!SHIPPED || !failed(first)) return first;
  wait(); await renew(detail);
  const now = (await program()).bin;
  return now === bin ? first : run(now);
}

// The video id, or null. A link to a whole playlist has none; a video inside a playlist gives just that video.
export function videoId(text) {
  let u; try { u = new URL(text); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  const [, first, second] = u.pathname.split('/');
  const id = host === 'youtu.be' ? first
    : host === 'youtube.com' ? (first === 'watch' ? u.searchParams.get('v') : ['shorts', 'live', 'embed'].includes(first) ? second : null) : null;
  return /^[\w-]{11}$/.test(id ?? '') ? id : null;
}

// The playlist id in a link, or null. YouTube's own endless mixes and private lists (RD, WL, LL) are not real playlists.
export function listId(text) {
  let u; try { u = new URL(text); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, ''), id = u.searchParams.get('list') ?? '';
  return ['http:', 'https:'].includes(u.protocol) && ['youtube.com', 'youtu.be'].includes(host) && /^[\w-]{2,64}$/.test(id) && !/^(RD|WL$|LL$)/.test(id) ? id : null;
}

// What is on a playlist, in its order, without downloading anything. seconds is null for private, deleted and live videos.
export async function readList(id) {
  const args = ['--flat-playlist', '--ignore-errors', '--print', '%(.{id,duration,title,playlist_title})j', ...ALONE, '--', `https://www.youtube.com/playlist?list=${id}`];
  const { out, err } = await newest((bin) => new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    let out = '', err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error(MISSING) : e));
    p.on('close', () => resolve({ out, err }));
  }), (r) => !r.out.trim());
  const rows = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (!rows.length) throw new Error(`YouTube did not show this playlist: ${(err.match(/^ERROR: .*$/m)?.[0] ?? 'it is empty or private').slice(0, 200)}`);
  return { title: rows[0].playlist_title || 'YouTube playlist', videos: rows.map((v) => ({ video: v.id, title: v.title ?? '', seconds: v.duration ? Math.round(v.duration) : null })) };
}

// Returns the mp3 in a new temporary folder; the caller deletes that folder.
export async function download(id, detail = () => {}, progress = () => {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yoto-youtube-'));
  const args = [...ALONE, '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0', '--no-playlist',
    '--progress', '--newline', '--progress-template', 'download:PCT %(progress._percent_str)s',
    '--match-filters', '!is_live & duration<=3600', '--no-simulate', '--print', 'after_move:filepath',
    '-o', path.join(dir, '%(title).150B [%(id)s].%(ext)s'), '--', `https://www.youtube.com/watch?v=${id}`];
  const { code, out, err } = await newest((bin) => new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 });
    let out = '', err = '';
    const read = (stream, keep) => createInterface({ input: stream }).on('line', (l) => {
      const pct = l.match(/^PCT\s+([\d.]+)%/)?.[1];
      if (pct) progress(Number(pct) >= 100 ? 'Making the MP3' : 'Downloading', Number(pct) >= 100 ? null : pct / 100);
      else if (!l.startsWith('PCT')) keep(`${l}\n`);
    });
    read(p.stdout, (l) => { out += l; }); read(p.stderr, (l) => { err += l; });
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error(MISSING) : e));
    p.on('close', (code) => resolve({ code, out, err }));
  }), (r) => r.code !== 0, detail, () => progress('Checking for a newer YouTube reader', null));
  if (err.trim()) detail(`yt-dlp: ${err.trim()}`);
  const file = out.trim().split('\n').pop();
  if (code !== 0) throw Object.assign(new Error(`YouTube download failed: ${(err.match(/^ERROR: .*$/m)?.[0] ?? `yt-dlp stopped (${code})`).slice(0, 220)}`), { dir });
  if (!file) throw Object.assign(new Error('Nothing downloaded: it is a live stream or longer than 60 minutes, the most Yoto takes per song.'), { dir });
  return { file, dir };
}
