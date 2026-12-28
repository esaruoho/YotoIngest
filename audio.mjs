// REPORT-CARD >> features/yoto-sync.feature
// Reading, measuring and rendering songs with one fixed gain. What each song needs is decided in level.mjs.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

// A conversion that never ends must not hold up the other songs. An hour of sound takes about a minute.
export const LIMIT = { timeout: Number(process.env.YOTO_SOUND_MS ?? 900_000), killSignal: 'SIGKILL' };
const start = promisify(execFile);
export const run = (cmd, args, opts) => start(cmd, args, { ...LIMIT, ...opts }).catch((e) => { throw e.killed && e.signal === 'SIGKILL' ? new Error('This song took too long to read, so it was left out.') : e; });
export const AUDIO = new Set(['.mp3', '.m4a', '.aac', '.wav', '.flac', '.aif', '.aiff', '.ogg', '.opus']);
export const FINAL_CEILING = -1.0;  // dBTP the encoded file must stay under

export async function listSongs(folder) {
  const names = (await readdir(folder)).filter(
    (n) => !n.startsWith('.') && AUDIO.has(path.extname(n).toLowerCase()));
  names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return Promise.all(names.map(async (name) => {
    const file = path.join(folder, name);
    const s = await stat(file);
    return { name: name.normalize('NFC'), file, size: s.size, mtime: s.mtimeMs };
  }));
}

export async function sha256(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries',
    'format=duration:format_tags=title:stream=channels', '-select_streams', 'a:0', '-of', 'json', file]);
  const { format: f, streams } = JSON.parse(stdout);
  return { duration: Number(f.duration), tagTitle: f.tags?.title?.trim(), channels: streams?.[0]?.channels };
}

export async function measure(file) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', '-i', file,
    '-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'],
    { maxBuffer: 64 * 1024 * 1024 });
  const sum = stderr.slice(stderr.lastIndexOf('Summary:'));
  const lufs = Number(sum.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]);
  const peak = Number(sum.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1]);
  if (!Number.isFinite(lufs) || !Number.isFinite(peak) || lufs <= -69)
    throw new Error(`Could not measure loudness (silent or damaged?): ${file}`);
  return { lufs, peak };
}

export async function render(src, dst, gain) {
  if (existsSync(dst)) return;
  await mkdir(path.dirname(dst), { recursive: true });
  const tmp = `${dst}.part.mp3`;
  try {
    await run('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-i', src, '-map', '0:a:0',
      '-map_metadata', '-1', '-af', `volume=${gain}dB:precision=float`, '-ar', '44100',
      '-c:a', 'libmp3lame', '-b:a', '320k', tmp]);
    await rename(tmp, dst);
  } finally { await rm(tmp, { force: true }); }
}

// Look a song up by file name, or by the YouTube id its name ends with.
export const pick = (map, name) => Object.entries(map ?? {}).find(([k]) =>
  k.normalize('NFC') === name.normalize('NFC') || (/^[\w-]{11}$/.test(k) && name.includes(`[${k}]`)))?.[1];

export function titleFor(name, tagTitle, titles = {}) {
  const custom = pick(titles, name);
  if (custom) return custom;
  if (tagTitle) return tagTitle;
  return path.parse(name).name.replace(/\s*\[[\w-]{11}\]$/, '').replace(/^\d+[-_. ]+/, '').trim() || name;
}
