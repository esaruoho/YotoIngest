// REPORT-CARD >> features/yoto-sync.feature
// Yoto login (browser + PKCE), REST calls and audio upload.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const API = process.env.YOTO_API || 'https://api.yotoplay.com';
const LOGIN = process.env.YOTO_LOGIN || 'https://login.yotoplay.com';
export const REDIRECT = 'http://127.0.0.1:8787/callback';
// Yoto rejects the whole login if we ask for any scope the app was not given in the dashboard,
// and shows that only in the browser. So ask for the minimum; YOTO_SCOPES in .env adds more.
// The view scopes must be named too: despite the docs, "manage" alone gets a 403 on GET /content/{id}.
const scopes = () => process.env.YOTO_SCOPES || 'user:content:manage user:content:view family:library:view';
// Tokens live outside the project so they never get synced or committed with it.
const AUTH_DIR = process.env.YOTO_AUTH_DIR || path.join(os.homedir(), '.config', 'yotoingest');
const AUTH_FILE = path.join(AUTH_DIR, 'auth.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Yoto must answer within this time: without a limit one silent answer would hold up every song after it.
const ANSWER = Number(process.env.YOTO_ANSWER_MS ?? 60_000);
const late = (e) => (e.name === 'TimeoutError' ? new Error(`Yoto did not answer in ${Math.round(ANSWER / 1000)} seconds.`) : e);

export async function writeJson(file, data, mode) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', mode ? { mode } : {});
  if (mode) await chmod(tmp, mode);
  await rename(tmp, file);
}

async function exchange(params) {
  const r = await fetch(`${LOGIN}/oauth/token`, { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(ANSWER) }).catch((e) => { throw late(e); });
  if (!r.ok) throw new Error(`Yoto login failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

export async function login(clientId) {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const url = new URL(`${LOGIN}/authorize`);
  url.search = new URLSearchParams({
    audience: 'https://api.yotoplay.com', scope: scopes(), response_type: 'code', client_id: clientId,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', redirect_uri: REDIRECT, state,
  });
  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url, REDIRECT);
      if (u.pathname !== '/callback' || u.searchParams.get('state') !== state) {
        res.writeHead(404).end(); return;
      }
      const c = u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
      res.end(`<!doctype html><html style="color-scheme:dark;background:#111;color:#eee;font:20px system-ui">
<p style="margin:20vh auto;text-align:center">${c ? 'Yoto is connected. You can close this tab.' : 'Login did not complete. Go back to the app and try again.'}`);
      clearTimeout(timer); server.close();
      if (c) resolve(c);
      else reject(new Error(`Yoto refused the login: ${u.searchParams.get('error_description') || u.searchParams.get('error')}`));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('Login timed out after 5 minutes.')); }, 300_000);
    server.on('error', (e) => { clearTimeout(timer); reject(e); });
    server.listen(8787, '127.0.0.1', () => {
      console.log(`Opening the Yoto login page. If it does not open, visit:\n${url}`);
      spawn('open', [url.toString()], { stdio: 'ignore' }).on('error', () => {});
    });
  });
  const t = await exchange({ grant_type: 'authorization_code', client_id: clientId,
    code_verifier: verifier, code, redirect_uri: REDIRECT });
  await writeJson(AUTH_FILE, { clientId, scopes: scopes(), access: t.access_token, refresh: t.refresh_token }, 0o600);
}

const expiry = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).exp * 1000;
// Without offline_access there is no refresh token, so an expired login means logging in again.
export async function loggedIn() {
  try {
    const a = JSON.parse(await readFile(AUTH_FILE, 'utf8'));
    if (a.scopes !== scopes()) return false; // permissions changed: log in again
    return Boolean(a.refresh) || expiry(a.access) > Date.now() + 60_000;
  } catch { return false; }
}

let refreshing;
export async function token() {
  let auth;
  try { auth = JSON.parse(await readFile(AUTH_FILE, 'utf8')); }
  catch { throw new Error(process.env.YOTO_SHIPPED ? 'Not connected to Yoto yet.' : 'Not logged in yet. Open Yoto.command, or run: ./yoto login'); }
  if (expiry(auth.access) > Date.now() + 60_000) return auth.access;
  if (!auth.refresh) throw new Error(process.env.YOTO_SHIPPED ? 'The connection to Yoto has expired. Quit the app and open it again to connect.' : 'The Yoto login has expired. Close this window and open Yoto.command again.');
  // Refresh tokens are single-use: share one refresh between concurrent callers.
  refreshing ??= (async () => {
    const t = await exchange({ grant_type: 'refresh_token', client_id: auth.clientId, refresh_token: auth.refresh });
    await writeJson(AUTH_FILE, { ...auth, access: t.access_token, refresh: t.refresh_token || auth.refresh }, 0o600);
    return t.access_token;
  })().finally(() => { refreshing = undefined; });
  return refreshing;
}

async function call(route, opts = {}) {
  return fetch(`${API}${route}`, { signal: AbortSignal.timeout(ANSWER), ...opts, headers: {
    Authorization: `Bearer ${await token()}`, Accept: 'application/json', ...opts.headers } });
}
// Reading is safe to repeat, so one hiccup on the line is tried once more. Writing is not repeated here.
async function json(route, opts, again = !opts?.method) {
  try { return await once(route, opts); }
  catch (e) {
    if (!again || !(e.name === 'TimeoutError' || e instanceof TypeError || e.status >= 500 || e.status === 429)) throw late(e);
    await sleep(1000);
    return json(route, opts, false);
  }
}
async function once(route, opts) {
  const r = await call(route, opts);
  if (!r.ok) throw Object.assign(new Error(`Yoto ${opts?.method || 'GET'} ${route} failed (${r.status}): ${(await r.text()).slice(0, 400)}`), { status: r.status });
  return r.json();
}

export const myPlaylists = async () => (await json('/content/mine')).cards;
// Every card in the family library, bought ones too. Titles and covers only.
export const familyLibrary = async () => (await json('/card/family/library')).cards;
export const getPlaylist = async (id) => (await json(`/content/${encodeURIComponent(id)}`)).card;
// The sound of one song on your own playlist, as Yoto stores it.
export async function trackSound(id, url) {
  const [raw, open] = await Promise.all([getPlaylist(id), json(`/content/${encodeURIComponent(id)}?playable=true&signingType=s3`)]);
  const at = raw.content.chapters.flatMap((c, i) => c.tracks.map((t, j) => [t, i, j])).find(([t]) => t.trackUrl === url);
  if (!at) throw new Error('That song is no longer on the playlist.');
  const [track, i, j] = at;
  const r = await fetch(open.card.content.chapters[i].tracks[j].trackUrl, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`Could not fetch the song from Yoto (${r.status}).`);
  const title = raw.content.chapters[i].tracks.length === 1 ? raw.content.chapters[i].title : track.title;
  return { title, ext: { mp3: 'mp3', aac: 'aac', m4a: 'm4a' }[track.format] ?? 'ogg', data: Buffer.from(await r.arrayBuffer()) };
}
export const devices = async () => (await json('/device-v2/devices/mine')).devices;
// Read-only. Needs family:devices:manage.
export const device = async (id) => (await json(`/device-v2/${encodeURIComponent(id)}/config`)).device;
export const deviceConfig = async (id) => (await device(id)).config;
// Yoto replaces the whole settings block, so send all of it with the change merged in, then read it back.
export async function changeDevice(id, change) {
  const before = await device(id);
  const config = { ...before.config, ...change };
  await json(`/device-v2/${encodeURIComponent(id)}/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: id, config }) });
  const now = await deviceConfig(id);
  const wrong = Object.keys(config).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(config[k]));
  if (wrong.length) throw new Error(`Yoto did not keep these settings: ${wrong.join(', ')}`);
}
export const savePlaylist = (body) => json('/content', { method: 'POST',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Cannot be undone. Yoto refuses it for anything the user did not make.
export const deletePlaylist = (id) => json(`/content/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Both picture endpoints take the raw file as the body.
const picture = async (route, file) => json(`${route}&filename=${encodeURIComponent(file.split('/').pop())}`,
  { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: await readFile(file) });
// Needs user:icons:manage. The same picture always returns the same id.
export const uploadIcon = async (file) =>
  `yoto:#${(await picture('/media/displayIcons/user/me/upload?autoConvert=true', file)).displayIcon.mediaId}`;
export const uploadCover = async (file) =>
  (await picture('/media/coverImage/user/me/upload?autoconvert=true&coverType=default', file)).coverImage.mediaUrl;

// fetch cannot report how much has been sent, so the file goes out in pieces here.
function put(url, data, onPart) {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? httpsRequest : httpRequest)(url, { method: 'PUT', timeout: 120_000,
      headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': data.length } }, (res) => {
      res.resume();
      res.on('end', () => (res.statusCode < 300 ? resolve() : reject(new Error(`Upload failed (${res.statusCode})`))));
    });
    req.on('timeout', () => req.destroy(new Error('Upload stopped: no answer for 2 minutes.')));
    req.on('error', reject);
    const size = 64 * 1024;
    let at = 0;
    const next = () => {
      onPart(data.length ? Math.min(1, at / data.length) : 1);
      if (at >= data.length) return req.end();
      const piece = data.subarray(at, at += size);
      req.write(piece, (e) => { if (!e) next(); });
    };
    next();
  });
}

// progress(step, 0..1): 'Uploading', then 'Yoto is converting it'.
export async function uploadAudio(file, progress = () => {}) {
  const data = await readFile(file);
  const sha256 = createHash('sha256').update(data).digest('hex');
  // Told the file's hash, Yoto answers without an upload address when it already holds the file.
  const { upload } = await json(`/media/transcode/audio/uploadUrl?sha256=${sha256}&filename=${encodeURIComponent(file.split('/').pop())}`);
  if (upload.uploadUrl) await put(upload.uploadUrl, data, (f) => progress('Uploading', f));
  progress('Yoto is converting it', 0);
  const end = Date.now() + 300_000;
  while (Date.now() < end) {
    // Yoto ignores loudnorm=false and always runs its own filter to -16 LUFS (seen 2026-12-24, YOTO.md section 13).
    const r = await call(`/media/upload/${upload.uploadId}/transcoded?loudnorm=false`);
    if (r.ok) {
      const { transcode } = await r.json().catch(() => ({}));
      if (transcode?.transcodedSha256) {
        progress('Yoto is converting it', 1);
        return { sha: transcode.transcodedSha256, info: transcode.transcodedInfo || {} };
      }
      if (transcode?.progress?.percent) progress('Yoto is converting it', transcode.progress.percent / 100);
    } else if (![404, 409, 425, 429].includes(r.status) && r.status < 500) {
      throw new Error(`Transcoding failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
    }
    await sleep(1000);
  }
  throw new Error('Yoto did not finish transcoding within 5 minutes.');
}
