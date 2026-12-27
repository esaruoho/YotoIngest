// REPORT-CARD >> features/yoto-app.feature
// The Mac app talks to this: one JSON object per line in, one per line out. Started with: node yoto.mjs app
import { execFile } from 'node:child_process';
import { constants, readFileSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import * as api from './api.mjs';
import * as audio from './audio.mjs';
import { cardOrder, learn, myCards, songAt, startOrder, unseed } from './cards.mjs';
import { findSong, lead } from './find.mjs';
import { record } from './log.mjs';
import { command } from './players.mjs';
import { addDirect, checkLimits, copyDirect, createPlaylist, editDirect, findOn, forgetEdits, loadConfig, loadEdits, loadOrder, loadState, orderLast, putBack, removeDirect, renamePlaylist, ROOT, saveOrder, SHIPPED, saveEdit, sync } from './sync.mjs';
import { inTurn, watchFolder } from './watch.mjs';
import { download, listId, readList, videoId } from './youtube.mjs';

const OTHER = SHIPPED ? 'Another copy of this app is already running. Quit that one first.' : 'Close the Terminal window running Yoto.command first.';
const ICONS = 'https://media-secure-v2.api.yotoplay.com/icons/';
const load = (name) => { try { return JSON.parse(readFileSync(path.join(ROOT, name), 'utf8')); } catch { return {}; } };
const store = (name, data) => writeFileSync(path.join(ROOT, name), JSON.stringify(data, null, 1));
// Links not finished yet, on disk: if the app is closed half-way, the next start carries on with them.
const pending = load('pending.json'); // link -> playlist id
// Where a song came from: its address on Yoto -> link.
const sources = load('sources.json');
// Songs the player had, or was heard playing: playlist id -> addresses. The rest are new, and the player fetches them when the card goes in.
const loaded = load('loaded.json');
function fresh(id, urls) {
  if (!loaded[id]) { loaded[id] = urls; store('loaded.json', loaded); } // seen for the first time: nothing to compare with
  return urls.filter((u) => !loaded[id].includes(u)).length;
}
function nowLoaded(id, urls) {
  loaded[id] = [...new Set([...(loaded[id] ?? []), ...urls])]; store('loaded.json', loaded);
  send('loaded', { id, fresh: fresh(id, (own.get(id)?.songs ?? []).map((s) => s.url)) });
}
const send = (type, data = {}) => {
  if (type === 'file' && data.state !== 'working' && data.file in pending) { delete pending[data.file]; store('pending.json', pending); }
  if (type === 'file' && data.url && /^https?:/.test(data.file) && !sources[data.url]) { sources[data.url] = data.file; store('sources.json', sources); }
  process.stdout.write(`${JSON.stringify({ type, ...data })}\n`);
  if (type === 'log' || type === 'error') record(type === 'error' ? 'ERROR' : 'INFO ', data.text);
};
const say = (text) => send('log', { text: text.trim() });
const fail = (e) => send('error', { text: e.message });

// How far one song is: by the name the window knows it by, or by its address for a song already on the playlist.
const lastSent = new Map();
function step(who, name, part) {
  const percent = part === null ? null : Math.round(part * 100), key = who.file ?? who.url;
  if (lastSent.get(key) === `${name}${percent}`) return;
  lastSent.set(key, `${name}${percent}`);
  send('progress', { ...who, step: name, percent });
}

async function playlist(id) {
  const [p, { cardId, songs: known }] = [await api.getPlaylist(id), await loadState()];
  const names = new Map(Object.entries(known).map(([n, u]) => [u, n]));
  const link = (url) => { // the file name of a YouTube song ends with the video id
    const video = names.get(url)?.match(/\[([\w-]{11})\]\.\w+$/)?.[1];
    return sources[url] ?? (video ? `https://www.youtube.com/watch?v=${video}` : null);
  };
  const songs = p.content.chapters.flatMap((c) => c.tracks.map((t) => {
    const icon = t.display?.icon16x16 || c.display?.icon16x16 || '';
    return { url: t.trackUrl, link: link(t.trackUrl), title: c.tracks.length === 1 ? c.title : t.title, seconds: Math.round(t.duration || 0),
      icon: icon.startsWith('yoto:#') ? ICONS + icon.slice(6) : icon.startsWith('http') ? icon : null };
  }));
  own.set(id, asCard(p));
  send('playlist', { id, title: p.title, cover: p.metadata?.cover?.imageL ?? null, linked: id === cardId, songs, fresh: fresh(id, songs.map((s) => s.url)) });
}

// An own playlist, in the shape of a bought card, so the player bar treats both the same.
const own = new Map();
const picture = (icon) => (icon?.startsWith('yoto:#') ? ICONS + icon.slice(6) : icon?.startsWith('http') ? icon : null);
const asCard = (p) => ({ id: p.cardId, title: p.title, songs: p.content.chapters.flatMap((c) => c.tracks.map((t) => ({
  title: c.tracks.length === 1 ? c.title : t.title, seconds: Math.round(t.duration || 0), chapter: c.key, track: t.key, url: t.trackUrl,
  icon: picture(t.display?.icon16x16 || c.display?.icon16x16) }))) });

const on = new Set(); // players Yoto says are online
// A player that is switched off just goes silent, so ask Yoto once a minute while one is on. Reports show it when it comes back.
async function stillOn() {
  if (!on.size || process.env.YOTO_NO_LIVE) return;
  const quiet = [...on].filter((id) => !(Date.now() - (last.get(id)?.at ?? 0) < LOOK));
  if (!quiet.length || hold) return;
  const now = new Set((await api.devices()).filter((d) => d.online).map((d) => d.deviceId)), off = quiet.filter((id) => !now.has(id) && !(Date.now() - (last.get(id)?.at ?? 0) < LOOK));
  if (!off.length || hold) return;
  for (const id of off) { on.delete(id); last.delete(id); show({ id, card: null }); }
  await overview();
}
const LOOK = Number(process.env.YOTO_LOOK_MS ?? 60_000);
async function overview() {
  const { cardId } = await loadState();
  const [lists, devices] = await Promise.all([api.myPlaylists(), api.devices()]);
  send('playlists', { playlists: lists.map((c) => ({ id: c.cardId, title: c.title, cover: c.metadata?.cover?.imageL ?? null, linked: c.cardId === cardId })) });
  on.clear(); for (const d of devices) if (d.online) on.add(d.deviceId);
  const names = new Map(lists.map((c) => [c.cardId, c.title]));
  // Radio and other free titles are only named in the library.
  for (const c of await api.familyLibrary().catch(() => [])) if (c.card?.title && !names.has(c.card.cardId)) names.set(c.card.cardId, c.card.title.trim());
  const title = async (id) => {
    if (!names.has(id)) names.set(id, await api.getPlaylist(id).then((p) => p.title, () => `Yoto title ${id}`));
    return names.get(id);
  };
  send('players', { players: await Promise.all(devices.map(async (d) => {
    const { config: c, ...full } = await api.device(d.deviceId);
    const button = async (ids) => Promise.all((ids ?? []).map(async (i) => ({ id: i, title: await title(i) })));
    const mode = async (k, volume, list) => ({ time: c[`${k}Time`], volume: Number(volume), brightness: /^\d+$/.test(c[`${k}DisplayBrightness`]) ? Number(c[`${k}DisplayBrightness`]) : null, button: await button(list) });
    return { id: d.deviceId, name: d.name, model: d.deviceType === 'miniv4' ? 'Yoto Mini (4th generation)' : [d.deviceType, d.generation].filter(Boolean).join(' '),
      online: Boolean(d.online), software: full.fwVersion || full.releaseChannelVersion || '',
      day: await mode('day', c.maxVolumeLimit, c.dayShortcutList), night: await mode('night', c.nightMaxVolumeLimit, c.nightShortcutList),
      headphoneLimit: Boolean(c.headphonesVolumeLimited), offAfter: Number(c.shutdownTimeout) || 0 };
  })) });
}

// Every dropped file ends as 'there' (read back from Yoto), 'already' or 'failed'.
// `shown` is what the window calls the file: its path, or the link it came from.
async function add(id, files, shown = (f) => f, ordered = false) {
  const { cardId } = await loadState();
  const { folder } = await loadConfig();
  const report = (file, state, text = '', url) => send('file', { file: shown(file), state, text, url });
  const good = [];
  for (const file of files) {
    if (audio.AUDIO.has(path.extname(file).toLowerCase()) && (await stat(file)).isFile()) good.push(file);
    else report(file, 'failed', 'Not a song file. Use MP3, M4A, FLAC, WAV, AIFF, OGG or Opus.');
  }
  if (id !== cardId) {
    for (const file of good) {
      report(file, 'working');
      try {
        const url = await addDirect(id, file, say, (n, f) => step({ file: shown(file) }, n, f));
        report(file, url ? 'there' : 'already', '', url ?? undefined);
      } catch (e) { report(file, 'failed', e.message); }
    }
    return playlist(id);
  }
  // The linked playlist mirrors the folder, so the song goes into the folder first.
  // Only a song that works and fits: a bad file in the folder would be in the way of every later update.
  const copied = [], onNow = good.length ? (await api.getPlaylist(id)).content.chapters.flatMap((c) => c.tracks).map((t) => ({ title: t.title, duration: t.duration || 0, outSize: t.fileSize || 0 })) : [];
  for (const file of good) {
    report(file, 'working');
    try {
      const name = path.basename(file), size = (await stat(file)).size;
      let twin = null;
      for (const s of await audio.listSongs(folder)) if (s.size === size && (await audio.sha256(s.file)) === (await audio.sha256(file))) twin = s.name;
      if (twin) { copied.push({ file, name: twin, state: 'already' }); continue; }
      const { duration } = await audio.measure(file).then(() => audio.probe(file)).catch((e) => { record('DETAIL', e.message); throw new Error('This file is damaged, silent or not a song.'); });
      const it = { title: name, duration, outSize: duration * 14_000 }; checkLimits([...onNow, it]); onNow.push(it);
      const taken = new Set((await readdir(folder)).map((n) => n.normalize('NFC').toLowerCase()));
      let to = name;
      for (let i = 2; taken.has(to.normalize('NFC').toLowerCase()); i++) to = `${path.parse(name).name} ${i}${path.extname(name)}`;
      // Under a hidden name first: a half-copied file must never be taken for a song.
      const half = path.join(folder, `.${process.pid}-${to}`);
      try { await copyFile(file, half, constants.COPYFILE_EXCL); await rename(half, path.join(folder, to)); }
      finally { await rm(half, { force: true }); }
      copied.push({ file, name: to.normalize('NFC'), state: 'there' });
    } catch (e) { report(file, 'failed', e.message); }
  }
  if (!copied.length) return;
  try {
    if (ordered) await orderLast(copied.filter((c) => c.state === 'there').map((c) => c.name));
    const known = (await loadState()).songs;
    const { skipped } = await sync({ log: say, progress: (s, n, f) => {
      const c = copied.find((x) => x.name === s.name);
      if (c) step({ file: shown(c.file) }, n, f); else if (known[s.name]) step({ url: known[s.name] }, n, f);
    } });
    const { songs } = await loadState();
    const on = new Set((await api.getPlaylist(id)).content.chapters.flatMap((c) => c.tracks.map((t) => t.trackUrl)));
    for (const c of copied) on.has(songs[c.name]) ? report(c.file, c.state, '', songs[c.name]) : report(c.file, 'failed', skipped.includes(c.name) ? 'This song could not be levelled.' : 'Yoto does not list this song.');
  } catch (e) { for (const c of copied) report(c.file, 'failed', e.message); }
  await playlist(id);
}

// Links are downloaded side by side. Everything that is ready when an update starts goes into that one update,
// also when the links were pasted one after another.
// Three downloads at a time, and an update after every ten songs: a long playlist fills up as it goes.
let downloading = 0, free = 3;
const queue = [];
const slot = async () => { if (free > 0) free--; else await new Promise((r) => queue.push(r)); };
const leave = () => { const next = queue.shift(); next ? next() : free++; };
const readyFiles = new Map(); // playlist id -> Map(file -> link)
const settle = async () => { for (let i = 0; downloading && i < 120; i++) await new Promise((r) => setTimeout(r, 250)); };
async function addLinks(id, links) {
  for (let i = 0; i < links.length; i += 10) await addSome(id, links.slice(i, i + 10), links.length > 1);
}
async function addSome(id, links, ordered) {
  const report = (link, state, text = '', name) => send('file', { file: link, state, text, name });
  const { cardId } = await loadState();
  const { folder } = await loadConfig();
  const here = id === cardId ? await audio.listSongs(folder) : [];
  const dirs = [];
  if (!readyFiles.has(id)) readyFiles.set(id, new Map());
  const mine = new Map();
  await Promise.all([...new Set(links)].map(async (link) => {
    const video = videoId(link);
    if (!video) return report(link, 'failed', 'Not a link to one YouTube video.');
    downloading++;
    await slot();
    try {
      let file = here.find((s) => s.name.includes(`[${video}]`))?.file;
      if (!file) {
        report(link, 'working', 'Finding it on YouTube');
        const got = await download(video, (t) => record('DETAIL', t), (n, f) => step({ file: link }, n, f));
        dirs.push(got.dir); file = got.file;
      }
      mine.set(link, file);
      report(link, 'working', 'Waiting for its turn', audio.titleFor(path.basename(file).normalize('NFC'), null, (await loadConfig()).titles));
    } catch (e) { if (e.dir) dirs.push(e.dir); report(link, 'failed', e.message); record('ERROR', e.message); }
    finally { leave(); downloading--; coming.delete(link); }
  }));
  for (const link of links) if (mine.has(link)) readyFiles.get(id).set(mine.get(link), link); // in the order asked for, not the order finished
  try {
    if (mine.size) await inTurn(async () => {
      if (!readyFiles.get(id).size) return; // an earlier update already took them
      await settle();
      const from = readyFiles.get(id);
      readyFiles.set(id, new Map());
      try { await add(id, [...from.keys()], (f) => from.get(f) ?? f, ordered); }
      catch (e) { for (const link of from.values()) report(link, 'failed', e.message); }
    });
  }
  finally { for (const d of dirs) await rm(d, { recursive: true, force: true }); }
}

// A link to a YouTube playlist becomes its songs. It asks first when not all fit, or when the link is to one song inside a playlist.
const CARD = { songs: 100, seconds: 5 * 3600 - 120 }; // a little under 5 hours: lengths are rounded. 500 MB is never reached first: Yoto stores about 13 kB a second
const coming = new Map(); // link -> { id, seconds }: on its way, not on the playlist yet
const asks = new Map(); // link -> what was asked
const watch = (video) => `https://www.youtube.com/watch?v=${video}`;
function fitting(videos, had = []) {
  let n = had.length, seconds = had.reduce((a, s) => a + s, 0), i = 0;
  for (; i < videos.length; i++) {
    n++; seconds += videos[i].seconds;
    if (n > CARD.songs || seconds > CARD.seconds) break;
  }
  return i;
}
async function addList(id, link) {
  send('file', { file: link, state: 'working', text: 'Reading the playlist' });
  try {
    const { title, videos } = await readList(listId(link));
    const chapters = (await api.getPlaylist(id)).content?.chapters ?? [], { cardId, songs: known } = await loadState();
    const urls = new Set(chapters.flatMap((c) => c.tracks.map((t) => t.trackUrl)));
    const have = new Set([...urls].map((u) => videoId(sources[u] ?? '')));
    if (id === cardId) for (const n of Object.keys(known)) have.add(n.match(/\[([\w-]{11})\]\.\w+$/)?.[1]);
    for (const [l, to] of Object.entries(pending)) if (to === id) have.add(videoId(l));
    const seen = new Set(), all = videos.filter((v) => !seen.has(v.video) && seen.add(v.video));
    const good = all.filter((v) => v.seconds && v.seconds <= 3600), fresh = good.filter((v) => !have.has(v.video));
    const had = [...chapters.flatMap((c) => c.tracks.map((t) => t.duration || 0)), ...Object.keys(pending).filter((l) => pending[l] === id).map((l) => coming.get(l)?.seconds ?? 240)];
    const ask = { id, title: title.slice(0, 95), fresh, good, fits: fitting(fresh, had), closed: all.length - good.length, video: videoId(link), new: 0 };
    for (let i = 0; i < good.length; ask.new++) i += fitting(good.slice(i));
    asks.set(link, ask);
    if (!good.length) throw new Error('No song on this playlist can be downloaded.');
    if (!ask.video && ask.fits === fresh.length) return await take(link, 'add');
    send('ask', { id, file: link, title: ask.title, count: good.length, fits: ask.fits, fresh: fresh.length, lists: ask.new, one: Boolean(ask.video), seconds: good.reduce((n, v) => n + v.seconds, 0) });
  } catch (e) { asks.delete(link); send('file', { file: link, state: 'failed', text: e.message }); }
}
async function take(link, how) {
  const ask = asks.get(link);
  if (!ask) return;
  asks.delete(link);
  const parts = []; // [playlist id, songs]
  if (how === 'one') parts.push([ask.id, [ask.good.find((v) => v.video === ask.video) ?? { video: ask.video, title: 'YouTube song', seconds: 240 }]]);
  if (how === 'add') parts.push([ask.id, ask.fresh.slice(0, ask.fits)]);
  if (how === 'new') for (let i = 0, n = 1; i < ask.good.length; n++) {
    const some = ask.good.slice(i, i + fitting(ask.good.slice(i))); i += some.length;
    parts.push([await create(n > 1 ? `${ask.title} ${n}` : ask.title, n === 1), some]);
  }
  send('list', { file: link, id: ask.id, songs: [] }); // the link's own row gives way to its songs
  for (const [id, songs] of parts) {
    for (const v of songs) { pending[watch(v.video)] = id; coming.set(watch(v.video), { id, seconds: v.seconds }); }
    send('list', { file: link, id, songs: songs.map((v) => ({ url: watch(v.video), link: null, title: v.title, seconds: v.seconds, icon: null })) });
  }
  store('pending.json', pending);
  if (how === 'add' || how === 'new') {
    const n = parts.reduce((a, [, s]) => a + s.length, 0), left = how === 'add' ? ask.fresh.length - n : 0, already = how === 'add' ? ask.good.length - ask.fresh.length : 0;
    say([`${ask.title}: ${n ? `adding ${n} ${n === 1 ? 'song' : 'songs'}` : 'nothing new to add'}`, already && `${already} already here`, left && `${left} did not fit`,
      ask.closed && `${ask.closed} skipped (private, live or over 60 minutes)`].filter(Boolean).join(', ') + '.');
  }
  for (const [id, songs] of parts) await addLinks(id, songs.map((v) => watch(v.video)));
}

// Put a song from one playlist on another too; the first keeps it. The window calls the song by its address.
async function copy(from, to, url) {
  const report = (state, text = '', now) => send('file', { file: url, state, text, url: now });
  let dir;
  try {
    report('working', 'Adding');
    if (!loaded[to]) fresh(to, asCard(await api.getPlaylist(to)).songs.map((s) => s.url));
    if (to !== (await loadState()).cardId) {
      report((await copyDirect(from, to, url)) ? 'there' : 'already', '', url);
      return await playlist(to);
    }
    // The linked playlist mirrors the folder, so the sound comes back from Yoto as a file.
    report('working', 'Fetching it from Yoto');
    const s = await api.trackSound(from, url);
    dir = await mkdtemp(path.join(os.tmpdir(), 'yoto-copy-'));
    const file = path.join(dir, `${s.title.replace(/[/:\0]/g, '-').replace(/^\.+/, '').slice(0, 80) || 'Song'}.${s.ext}`);
    await writeFile(file, s.data);
    await add(to, [file], () => url);
  } catch (e) { report('failed', e.message); }
  finally { if (dir) await rm(dir, { recursive: true, force: true }); }
}

// New order and new titles. Several in a row become one update: it starts a few seconds after the last one.
const timers = new Map();
let writing = Promise.resolve();
async function edit(id, change) {
  await (writing = writing.catch(() => {}).then(() => saveEdit(id, change)));
  soon(id);
}
function soon(id, tries = 0, wait = Number(process.env.YOTO_MOVE_WAIT ?? 4000)) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => inTurn(async () => {
    if (id === (await loadState()).cardId) await sync({ log: say });
    else if (await editDirect(id)) say('Saved and checked.');
  }).then(() => playlist(id).catch(fail), (e) => { // still on disk: try again by itself, for about an hour
    if (!tries) fail(new Error(`Not saved yet, trying again: ${e.message}`));
    if (tries < 10) soon(id, tries + 1); else { fail(e); playlist(id).catch(fail); }
  }), tries ? Math.min(Number(process.env.YOTO_SYNC_RETRY ?? 30_000) * 2 ** (tries - 1), 600_000) : wait));
}

// Undo: the last 20 changes to playlists, on disk so they outlive the app. Removed files are kept in removed/ as long as they can be undone.
let undos = [].concat(load('undo.json')).filter((u) => u.what);
const showUndo = () => send('undo', { text: undos.at(-1)?.text ?? null });
async function setUndos(list) {
  undos = list; store('undo.json', undos); showUndo();
  const keep = new Set(undos.flatMap((u) => (u.files ?? []).map((f) => f.kept))), dir = path.join(ROOT, 'removed');
  for (const f of await readdir(dir).catch(() => [])) if (!keep.has(f)) await rm(path.join(dir, f), { force: true });
}
// Quick changes one after another: strictly in the order they were made, or an older one could win.
let hand = Promise.resolve();
const byHand = (job) => (hand = hand.catch(() => {}).then(job));
const canUndo = (u) => setUndos([...undos, u].slice(-20));
const toTrash = (file) => promisify(execFile)(process.env.YOTO_TRASH ?? '/usr/bin/trash', [file]);
// What the window shows now: what is on Yoto, with changes that are still on their way.
async function view(id) {
  const songs = own.get(id)?.songs ?? [], e = (await loadEdits())[id];
  return { urls: e?.urls ?? songs.map((s) => s.url), title: (url) => e?.titles[url] ?? songs.find((s) => s.url === url)?.title };
}

async function remove(id, url) {
  try {
    const { cardId, songs } = await loadState(), { folder } = id === cardId ? await loadConfig() : {};
    const here = folder ? (await audio.listSongs(folder)) : [], mine = here.filter((s) => songs[s.name] === url);
    if (mine.length && mine.length === here.length) throw new Error('This is the last song in your songs folder. Add another one first.');
    const spot = await findOn(id, url), title = spot.chapter.title, order = await loadOrder(), files = [];
    for (const s of mine) { // the folder decides what is on this playlist, so the file goes too
      const kept = `${Date.now()}-${path.basename(s.file)}`;
      await mkdir(path.join(ROOT, 'removed'), { recursive: true });
      await copyFile(s.file, path.join(ROOT, 'removed', kept)); files.push({ name: path.basename(s.file), kept });
    }
    await canUndo({ what: 'remove', id, text: `Remove ${title}`, ...spot, files, order });
    for (const s of mine) await toTrash(s.file);
    if (mine.length) await sync({ log: () => {} }); else await removeDirect(id, url);
    say(`Removed ${title}.${mine.length ? ' The file is in the Trash.' : ''}`);
  } finally { await playlist(id); }
}

async function undo() {
  await hand.catch(() => {});
  const u = undos.at(-1);
  if (!u) throw new Error('There is nothing to undo.');
  if (u.what === 'edit') { await saveEdit(u.id, u.back); soon(u.id, 0, 0); }
  if (u.what === 'title') { await renamePlaylist(u.id, u.title); await overview(); await playlist(u.id); }
  if (u.what === 'remove') try {
    const { folder } = u.files.length ? await loadConfig() : {};
    await putBack(u.id, u);
    if (u.files.length) {
      const taken = new Set((await readdir(folder)).map((n) => n.normalize('NFC').toLowerCase()));
      for (const f of u.files) if (!taken.has(f.name.normalize('NFC').toLowerCase())) {
        const half = path.join(folder, `.${process.pid}-${f.name}`);
        await copyFile(path.join(ROOT, 'removed', f.kept), half); await rename(half, path.join(folder, f.name));
      }
      await saveOrder([...u.order, ...(await loadOrder()).filter((n) => !u.order.includes(n))]);
      await sync({ log: () => {} });
    }
  } finally { await playlist(u.id); }
  await setUndos(undos.filter((x) => x !== u));
  say(`Undone: ${u.text}`);
}

async function rename_(id, title) {
  const old = await renamePlaylist(id, title);
  if (old !== title) await canUndo({ what: 'title', id, title: old, text: `Rename ${old}` });
  await overview(); await playlist(id); say(`${old} is now ${title}.`);
}

async function erase(id) {
  if (id === (await loadState()).cardId) throw new Error('This playlist is linked to your songs folder, so it cannot be deleted here.');
  if (Object.values(pending).includes(id)) throw new Error('Songs are still on their way to this playlist. Wait until they are done.');
  const card = await api.getPlaylist(id);
  await api.writeJson(path.join(ROOT, 'backups', `${id}-deleted-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), card);
  clearTimeout(timers.get(id)); await forgetEdits(id);
  await api.deletePlaylist(id);
  if ((await api.myPlaylists()).some((c) => c.cardId === id)) throw new Error(`Yoto still lists ${card.title}. Try again.`);
  own.delete(id); delete loaded[id]; store('loaded.json', loaded);
  await setUndos(undos.filter((u) => u.id !== id));
  send('deleted', { id }); await overview(); say(`Deleted ${card.title}.`);
}

async function create(title, open = true) {
  const id = await createPlaylist(title);
  await overview();
  await playlist(id);
  if (open) send('created', { id });
  say(`New playlist: ${title}`);
  return id;
}

// Player settings. Only what is given changes; everything else on the player stays as it is.
let saving = Promise.resolve();
async function settings(id, { day, night, offAfter }) {
  const change = {}, whole = (v, most, what) => { if (!Number.isInteger(v) || v < 0 || v > most) throw new Error(`${what} must be from 0 to ${most}.`); return String(v); };
  for (const [k, m, volume] of [['day', day, 'maxVolumeLimit'], ['night', night, 'nightMaxVolumeLimit']]) {
    if (!m) continue;
    if (m.time !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(m.time)) throw new Error('That is not a time.'); change[`${k}Time`] = m.time; }
    if (m.volume !== undefined) change[volume] = whole(m.volume, 16, 'Volume');
    if (m.brightness !== undefined) change[`${k}DisplayBrightness`] = whole(m.brightness, 100, 'Brightness');
    if (m.button) {
      if (m.button.length > 20) throw new Error('The Green Button holds 20 titles.');
      change[`${k}ShortcutList`] = m.button;
      change[`${k}YotoDaily`] = m.button[0] ?? ''; change[`${k}YotoRadio`] = m.button[1] ?? ''; // Yoto keeps the first two here as well
    }
  }
  if (offAfter !== undefined) change.shutdownTimeout = whole(offAfter, 86_400, 'Time');
  try { await api.changeDevice(id, change); say('Player settings saved and checked.'); }
  finally { await overview(); }
}

// The bought cards. What is already known is shown first; missing song lists follow.
const known = new Map();
async function cards() {
  const tell = (list) => { for (const c of list) known.set(c.id, c); send('cards', { cards: list }); };
  const list = await myCards(tell);
  tell(list);
}

// Remote control: start a bought card, or one of its songs, on the player that is on.
const last = new Map(); // player -> what it last said
const waiting = new Set(); // looking for a certain report
const report = (ok, ms = 15_000) => new Promise((resolve) => {
  const w = { ok, end: (v) => { clearTimeout(t); waiting.delete(w); resolve(v); } }, t = setTimeout(() => w.end(null), ms);
  waiting.add(w);
});
let wish = 0; // the newest button press; an older one gives way to it
const FIRST = Number(process.env.YOTO_PLAYER_WAIT ?? 11_000); // a Mini 4 reports a new song after about 7 seconds

// What the window shows. A press shows at once; reports that do not know about it yet are held back until one does.
let shown = null, hold = null;
const show = (e) => { shown = { ...e, at: Date.now() }; send('playing', e); };
const settle_ = (mine) => { if (mine !== wish) return; hold = null; if (shown && last.has(shown.id)) show(last.get(shown.id)); };
const place = (e) => (e?.position ?? 0) + (e?.status === 'playing' ? (Date.now() - e.at) / 1000 : 0);

// Heard from in the last minutes: use it without asking Yoto's service first, which costs time on every press.
async function playerOn() {
  const live = [...last.values()].find((e) => Date.now() - e.at < 310_000);
  const found = live ? { deviceId: live.id, name: live.name } : (await api.devices()).find((d) => d.online);
  if (!found) { overview().catch(fail); throw new Error('The player is off or not on Wi-Fi. Turn it on, then press Play again.'); }
  return found;
}

async function play(id, index, seconds = 0, url) {
  const mine = ++wish, go = () => mine === wish;
  for (const w of [...waiting]) w.end(null);
  const card = known.get(id) ?? own.get(id);
  if (!card) throw new Error('That card is not in your library.');
  if (url) index = card.songs.findIndex((s) => s.url === url);
  if (!card.songs) index = null; else index ??= 0; // a card starts from its first song, not where it was last stopped
  const song = card.songs?.[index];
  const order = own.has(id) ? startOrder(id, card, index) : await cardOrder(id, index); // refuses a song that is not there
  const from = order && seconds ? Math.max(0, Math.min(Math.round(seconds), song.seconds - lead(song.seconds))) : 0;
  if (from) order.secondsIn = from;
  const player = await playerOn();
  if (!go()) return;
  const title = song?.title ?? card.title, dev = player.deviceId;
  const wanted = { id: dev, card: id, index: song ? index : null, track: title, cardTitle: card.title, icon: song?.icon ?? null, seconds: song?.seconds ?? null, position: from };
  hold = () => false;
  show({ ...wanted, status: 'starting' });
  try {
    // A paused player ignores a start, and a place inside a song only counts when that card is not already on. So stop first.
    let clean = false; // nothing from before the start can be mistaken for its result
    const start = async (o, always) => {
      const now = last.get(dev);
      clean = now?.card !== id;
      if (now?.card && !process.env.YOTO_NO_LIVE && (always || now.status !== 'playing' || (o.secondsIn && now.card === id))) {
        const off = report((e) => !e.card, 4000);
        await command(dev, 'card/stop');
        clean = Boolean(await off) || clean;
        if (!go()) return;
      }
      await command(dev, 'card/start', o);
    };
    const search = async () => {
      hold = () => false;
      const done = await findSong(id, index, { start, next: report, go, note: (n, t) => say(`Finding ${title} on the card: ${t} (${n} of ${index})`) });
      await cards();
      if (done) say(`Playing on ${player.name}: ${title}`);
    };
    if (!order) return await search();
    // A code like "T38" where "03" was expected: this card has its own codes.
    const coded = (e) => !own.has(id) && order.trackKey !== undefined && /^\d+$/.test(order.trackKey) && e.key && !/^\d+$/.test(e.key);
    const right = (e) => e.card === id && (order.trackKey === undefined || (e.key === order.trackKey && (!own.has(id) || e.chapter === order.chapterKey)));
    // Asked for a song it has not fetched yet, the player starts song 1 instead.
    let loading = false;
    const other = (e) => {
      if (!own.has(id) || !order.chapterKey || e.card !== id || !e.chapter || e.chapter === order.chapterKey) return false;
      if (e.status === 'stopped') { loading = true; return clean; }
      return e.status === 'playing' && (clean || loading);
    };
    const near = (e) => right(e) && e.status === 'playing' && (order.trackKey === undefined || Math.abs((e.position ?? 0) - from) < 20);
    hold = (e) => {
      if (near(e)) return true;
      // It is loading the right song and plays about a second later: start counting, the next report corrects it.
      if (right(e) && e.status === 'stopped' && shown.status === 'starting') show({ ...wanted, status: 'playing', position: from - 1 });
      return false;
    };
    let e = null;
    for (const again of [false, true]) {
      const heardIt = report((r) => near(r) || (r.card === id && r.status === 'playing' && coded(r)) || other(r), FIRST);
      await start(order, again);
      if (process.env.YOTO_NO_LIVE) return say(`Playing on ${player.name}: ${title}`);
      if ((e = await heardIt) || !go()) break;
    }
    if (!go()) return;
    if (e && !right(e) && own.has(id)) {
      const off = report((r) => !r.card, 4000);
      await command(dev, 'card/stop'); await off;
      if (!go()) return;
      throw new Error(`${player.name} does not have ${title} yet. Put the ${card.title} card in while the player is on Wi-Fi. If it is already in, take it out and put it back.`);
    }
    if (e && coded(e)) { await learn({ cardId: id, chapterKey: e.chapter, trackKey: e.key }); return await search(); }
    if (e) return say(`Playing on ${player.name}: ${title}`);
    if (!(await api.devices()).some((d) => d.deviceId === dev && d.online)) { last.delete(dev); show({ id: dev, card: null }); overview().catch(fail); throw new Error('The player is off or not on Wi-Fi. Turn it on, then press Play again.'); }
    if (await unseed(id)) return await search();
    throw new Error(`${player.name} did not start ${title}. Try again.`);
  } finally { settle_(mine); }
}

// Stop, pause and resume: shown at once, put back if the player does not follow.
async function press(name, status, text) {
  const player = await playerOn(), mine = ++wish;
  for (const w of [...waiting]) w.end(null);
  const ok = (e) => (status === 'stopped' ? !e.card || e.status === 'stopped' : e.status === status);
  hold = ok;
  if (status === 'stopped') show({ id: player.deviceId, card: null });
  else if (shown?.card) show({ ...shown, status, position: Math.max(0, Math.floor(place(shown))) });
  try {
    const heardIt = report(ok, 8000);
    await command(player.deviceId, name);
    if (process.env.YOTO_NO_LIVE || await heardIt) return say(text.replace('%', player.name));
    if (mine === wish) throw new Error(`${player.name} did not answer. Try again.`);
  } finally { settle_(mine); }
}
async function skip(by) {
  if (!shown?.card) throw new Error('Nothing is playing.');
  if (shown.index === null) throw new Error('The app does not know yet which song this is. Try again in a few seconds.');
  const { songs } = known.get(shown.card) ?? own.get(shown.card);
  const to = by < 0 && place(shown) > 4 ? shown.index : shown.index + by; // like a CD player: back to the start of the song first
  if (to >= songs.length) throw new Error('This is the last song.');
  return play(shown.card, Math.max(0, to));
}

// Every report from a player. Reports can be partial, so what it said before about the same card still counts.
const looked = new Set(), fetched = new Set();
function heard(e, d) {
  if (!on.has(d.deviceId)) { on.add(d.deviceId); overview().catch(fail); } // it was just switched on
  const before = last.get(d.deviceId), card = !('cardId' in e) ? before?.card ?? null : e.cardId && e.cardId !== 'none' ? e.cardId : null;
  const kept = card && before?.card === card ? before : null;
  const key = e.trackKey ?? kept?.key ?? null, same = kept?.key === key && (!own.has(card) || !e.chapterKey || kept.chapter === e.chapterKey) ? kept : null;
  const length = e.trackLength ?? same?.length ?? null, position = e.position ?? same?.position ?? null;
  // The first report after a change of song can still carry the length of the song before. Two alike can be trusted.
  const sure = Boolean(same && length && same.length === length && position > 0 && position < length);
  const about = known.get(card) ?? own.get(card), told = { ...e, ...(own.has(card) && { trackKey: key, chapterKey: e.chapterKey ?? same?.chapter }), cardId: card, trackLength: sure ? length : undefined };
  const index = !card ? null : songAt(told, about) ?? same?.index ?? null;
  const now = { id: d.deviceId, card, index, key, chapter: e.chapterKey ?? same?.chapter ?? null, length, position, sure, cardTitle: about?.title ?? null, icon: about?.songs?.[index]?.icon ?? null, seconds: about?.songs?.[index]?.seconds ?? (!about?.songs && length ? length : null), status: e.playbackStatus ?? kept?.status ?? null, track: e.trackTitle || about?.songs?.[index]?.title || (about && !about.songs ? about.title : null) };
  last.set(d.deviceId, { ...now, at: Date.now(), name: d.name });
  if (!hold || hold(now)) { hold = null; show(now); }
  if (card && !about && !fetched.has(card)) { fetched.add(card); api.getPlaylist(card).then((p) => { own.set(card, asCard(p)); }).catch(() => {}); } // an own playlist not opened yet
  // Heard playing a new song: the player has the new list, up to this song at least.
  const song = own.has(card) && sure && now.status === 'playing' ? about?.songs?.[index] : null;
  if (song && loaded[card] && !loaded[card].includes(song.url) && now.chapter === song.chapter && Math.abs(song.seconds - length) <= 1) nowLoaded(card, about.songs.slice(0, index + 1).map((s) => s.url));
  if (known.has(card)) learn(told).then((fresh) => fresh && cards()).catch((x) => record('DETAIL', x.message));
  for (const w of [...waiting]) if (w.ok(now)) w.end(now);
  // A card we have not seen: Yoto puts it in the library when it is first inserted.
  if (card && known.size && !known.has(card) && !looked.has(card)) { looked.add(card); setTimeout(() => cards().catch(fail), 8000).unref(); }
}

let resumed = false, started = false, told = false, retry;
let offline = false, again;
async function start() {
  if (!(await api.loggedIn())) return send('login');
  if (!started) {
    started = true;
    try {
      await watchFolder({ why: say, log: say, failed: fail, detail: (t) => record('DETAIL', t),
        done: async (r) => { if (r.changed) await loadState().then((s) => playlist(s.cardId)).catch(fail); },
        event: heard });
      if (told) say('Connected. The other window is closed.');
    } catch (e) {
      started = false;
      if (!e.taken) fail(e);
      else { // wait until the other window is closed
        if (!told) { told = true; send('error', { text: `${OTHER} This window then continues by itself.` }); }
        clearTimeout(retry); retry = setTimeout(() => start().catch(fail), 4000);
        if (told === 'shown') return;
        told = 'shown';
      }
    }
  }
  try { await overview(); } catch (e) { // no internet when the app opens: go on when it is back
    if (!offline) fail(new Error(`Cannot reach Yoto. Trying again until it works. (${e.message})`));
    offline = true; clearTimeout(again); again = setTimeout(() => start().catch(fail), Number(process.env.YOTO_RETRY_MS ?? 5000));
    return;
  }
  if (offline) { offline = false; say('Connected.'); }
  send('ready'); showUndo();
  cards().catch(fail);
  if (started && !resumed) {
    resumed = true;
    setInterval(() => stillOn().catch((e) => record('DETAIL', e.message)), LOOK).unref();
    for (const id of Object.keys(await loadEdits())) soon(id);
    for (const id of new Set(Object.values(pending))) {
      const links = Object.keys(pending).filter((l) => pending[l] === id);
      send('resume', { id, links });
      addLinks(id, links).catch(fail);
    }
  }
}

const ours = () => { if (!started) throw new Error(`${OTHER} Then try again.`); };
const clean = (t) => {
  const title = String(t ?? '').replace(/\s+/g, ' ').trim();
  if (!title || title.length > 100) throw new Error('A name must have from 1 to 100 characters.');
  return title;
};
const COMMANDS = {
  start,
  login: async () => {
    if (!process.env.YOTO_CLIENT_ID) throw new Error('YOTO_CLIENT_ID is missing from .env.');
    await api.login(process.env.YOTO_CLIENT_ID);
    await start();
  },
  refresh: async () => { await overview(); await cards(); },
  play: ({ id, index, seconds, url }) => play(id, index, seconds, url),
  pause: () => press('card/pause', 'paused', 'Paused.'),
  resume: () => press('card/resume', 'playing', 'Playing.'),
  skip: ({ by }) => skip(by),
  stop: () => press('card/stop', 'stopped', 'Stopped %.'),
  playlist: ({ id }) => playlist(id),
  loaded: ({ id }) => nowLoaded(id, (own.get(id)?.songs ?? []).map((s) => s.url)), // "Done" in the window
  add: ({ id, files }) => {
    if (started) return inTurn(() => add(id, files));
    for (const file of files) send('file', { file, state: 'failed', text: `${OTHER} Then drop it again.` });
  },
  links: ({ id, links }) => {
    if (SHIPPED) { for (const link of links) send('file', { file: link, state: 'failed', text: 'This app takes song files, not links.' }); return; }
    if (started) {
      const lists = links.filter(listId), songs = links.filter((l) => !listId(l));
      for (const l of songs) pending[l] = id;
      store('pending.json', pending);
      return Promise.all([addLinks(id, songs), ...lists.map((l) => addList(id, l))]);
    }
    for (const link of links) send('file', { file: link, state: 'failed', text: `${OTHER} Then paste it again.` });
  },
  take: ({ file, how }) => take(file, how),
  copy: ({ from, to, url }) => {
    if (started) return inTurn(() => copy(from, to, url));
    send('file', { file: url, state: 'failed', text: `${OTHER} Then try again.` });
  },
  order: ({ id, urls }) => { ours(); return byHand(async () => {
    const { urls: old } = await view(id);
    await canUndo({ what: 'edit', id, text: 'Change of Order', back: { urls: old } }); await edit(id, { urls });
  }); },
  rename: ({ id, url, title }) => { ours(); const to = clean(title); return byHand(async () => {
    const old = (await view(id)).title(url);
    if (old) await canUndo({ what: 'edit', id, text: `Rename ${old}`, back: { titles: { [url]: old } } });
    await edit(id, { titles: { [url]: to } });
  }); },
  remove: ({ id, url }) => { ours(); return inTurn(() => remove(id, url)); },
  undo: () => { ours(); return inTurn(undo); },
  title: ({ id, title }) => { ours(); const to = clean(title); return inTurn(() => rename_(id, to)); },
  delete: ({ id }) => { ours(); return inTurn(() => erase(id)); },
  create: ({ title }) => create(clean(title)),
  settings: ({ id, day, night, offAfter }) => (saving = saving.catch(() => {}).then(() => settings(id, { day, night, offAfter }))),
};

export async function bridge() {
  for await (const line of createInterface({ input: process.stdin })) {
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (Object.hasOwn(COMMANDS, m.do)) Promise.resolve().then(() => COMMANDS[m.do](m)).catch(fail);
  }
} // the app quit: stdin closed, and yoto.mjs exits
