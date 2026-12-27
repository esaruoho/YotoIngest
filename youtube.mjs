// REPORT-CARD >> features/yoto-app.feature
// YouTube link -> mp3, with the same options as the ymp3 alias in ~/.bash_profile.
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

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
  const args = ['--flat-playlist', '--ignore-errors', '--print', '%(.{id,duration,title,playlist_title})j', '--', `https://www.youtube.com/playlist?list=${id}`];
  const { out, err } = await new Promise((resolve, reject) => {
    const p = spawn(process.env.YOTO_YTDLP || 'yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    let out = '', err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; }); p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('yt-dlp is not installed. Run: brew install yt-dlp') : e));
    p.on('close', () => resolve({ out, err }));
  });
  const rows = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (!rows.length) throw new Error(`YouTube did not show this playlist: ${(err.match(/^ERROR: .*$/m)?.[0] ?? 'it is empty or private').slice(0, 200)}`);
  return { title: rows[0].playlist_title || 'YouTube playlist', videos: rows.map((v) => ({ video: v.id, title: v.title ?? '', seconds: v.duration ? Math.round(v.duration) : null })) };
}

// Returns the mp3 in a new temporary folder; the caller deletes that folder.
export async function download(id, detail = () => {}, progress = () => {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yoto-youtube-'));
  const args = ['--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0', '--no-playlist',
    '--progress', '--newline', '--progress-template', 'download:PCT %(progress._percent_str)s',
    '--match-filters', '!is_live & duration<=3600', '--no-simulate', '--print', 'after_move:filepath',
    '-o', path.join(dir, '%(title).150B [%(id)s].%(ext)s'), '--', `https://www.youtube.com/watch?v=${id}`];
  const { code, out, err } = await new Promise((resolve, reject) => {
    const p = spawn(process.env.YOTO_YTDLP || 'yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000 });
    let out = '', err = '';
    const read = (stream, keep) => createInterface({ input: stream }).on('line', (l) => {
      const pct = l.match(/^PCT\s+([\d.]+)%/)?.[1];
      if (pct) progress(Number(pct) >= 100 ? 'Making the MP3' : 'Downloading', Number(pct) >= 100 ? null : pct / 100);
      else if (!l.startsWith('PCT')) keep(`${l}\n`);
    });
    read(p.stdout, (l) => { out += l; }); read(p.stderr, (l) => { err += l; });
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('yt-dlp is not installed. Run: brew install yt-dlp') : e));
    p.on('close', (code) => resolve({ code, out, err }));
  });
  if (err.trim()) detail(`yt-dlp: ${err.trim()}`);
  const file = out.trim().split('\n').pop();
  if (code !== 0) throw Object.assign(new Error(`YouTube download failed: ${(err.match(/^ERROR: .*$/m)?.[0] ?? `yt-dlp stopped (${code})`).slice(0, 220)}`), { dir });
  if (!file) throw Object.assign(new Error('Nothing downloaded: it is a live stream or longer than 60 minutes, the most Yoto takes per song.'), { dir });
  return { file, dir };
}
