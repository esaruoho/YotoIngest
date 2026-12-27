// REPORT-CARD >> features/yoto-sync.feature
// Folder -> levelled audio -> Yoto playlist, updated in place so the card stays linked.
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import * as audio from './audio.mjs';
import * as api from './api.mjs';
import { level } from './level.mjs';
import { record } from './log.mjs';

const toLogFile = (text) => record('DETAIL', text);

export const ROOT = process.env.YOTO_ROOT || import.meta.dirname;
const STATE = path.join(ROOT, 'state.json');
const readJson = async (f, d) => (existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) : d);
export const SHIPPED = Boolean(process.env.YOTO_SHIPPED); // the app for others: no songs folder, no YouTube, no Terminal
export const loadConfig = () => readJson(path.join(ROOT, 'config.json'), { targetLufs: -16 });
export const loadState = () => readJson(STATE, { cardId: null, measured: {}, uploads: {}, songs: {} });
export const saveState = (s) => api.writeJson(STATE, s);

// Songs moved by hand in the app keep that order; songs added later go to the end. File names stay as they are.
const ORDER = path.join(ROOT, 'order.json');
export const loadOrder = () => readJson(ORDER, []);
export const saveOrder = (names) => api.writeJson(ORDER, names);
// Songs that belong in a certain order, such as a YouTube playlist: after everything else, in the order given.
export async function orderLast(names) {
  const { folder } = await loadConfig();
  const now = (await inOrder(await audio.listSongs(folder))).map((s) => s.name);
  await saveOrder([...now.filter((n) => !names.includes(n)), ...names]);
}
async function inOrder(songs) {
  const place = new Map((await readJson(ORDER, [])).map((n, i) => [n.normalize('NFC'), i]));
  return songs.map((s, i) => [place.get(s.name) ?? place.size + i, s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

// What was done to a song, in words.
const how = (s) => (!s.evened ? '' : `  (evened: quiet parts up to ${s.after.ride[1]} dB up, loud parts up to ${-s.after.ride[0]} dB down, highest peaks up to ${s.after.dip} dB softer${
  s.plain ? '' : '; Yoto may still change its volume'})`);
function checkLevel(title, after, target) {
  if (after.peak > audio.FINAL_CEILING || Math.abs(after.lufs - target) > 0.5) throw new Error(`Levelling check failed for ${title}: ${after.lufs} LUFS, peak ${after.peak} dBTP`);
}

// Changes made by hand in the app, kept on disk until they are on Yoto: playlist id -> { titles: { address: title }, urls: [order] }.
const EDITS = path.join(ROOT, 'edits.json');
export const loadEdits = () => readJson(EDITS, {});
export async function saveEdit(id, { titles = {}, urls }) {
  const all = await loadEdits(), e = all[id] ?? {};
  all[id] = { titles: { ...e.titles, ...titles }, urls: urls ?? e.urls };
  await api.writeJson(EDITS, all);
}
// Drops what has been done; anything changed meanwhile stays for the next update.
async function doneEdit(id, done) {
  const all = await loadEdits(), e = all[id];
  if (!e || !done) return;
  const titles = Object.fromEntries(Object.entries(e.titles).filter(([u, t]) => done.titles[u] !== t));
  const urls = JSON.stringify(e.urls) === JSON.stringify(done.urls) ? undefined : e.urls;
  if (urls || Object.keys(titles).length) all[id] = { titles, urls }; else delete all[id];
  await api.writeJson(EDITS, all);
}

export async function prepare(log = console.log, progress = () => {}) {
  const cfg = await loadConfig();
  const state = await loadState();
  const songs = await inOrder(await audio.listSongs(cfg.folder));
  if (!songs.length) throw new Error(`No songs in ${cfg.folder}. Nothing changed.`);
  // Three songs at a time: levelling is the slow part.
  const queue = [...songs];
  await Promise.all([0, 1, 2].map(async () => {
    for (let s; (s = queue.shift());) try {
      s.hash = await audio.sha256(s.file);
      if (!state.measured[s.hash]) progress(s, 'Levelling', 0.05);
      if (state.measured[s.hash]?.channels === undefined) state.measured[s.hash] = { ...(await audio.measure(s.file)), ...(await audio.probe(s.file)) };
      Object.assign(s, state.measured[s.hash]);
      s.title = audio.titleFor(s.name, s.tagTitle, cfg.titles);
      const r = await level(s.file, s.hash, s, cfg.targetLufs, path.join(ROOT, 'build'), state.measured, (f) => progress(s, 'Levelling', f));
      Object.assign(s, { renderKey: r.key, rendered: r.file, after: r.after, evened: r.evened, plain: r.plain, outSize: (await stat(r.file)).size,
        stored: state.uploads[r.key]?.info?.fileSize ?? s.duration * 14_000 }); // Yoto keeps its own smaller copy, about 100 kbps
      checkLevel(s.title, r.after, cfg.targetLufs);
    } catch (e) { s.broken = e; }
  }));
  await saveState(state);
  // A new file that cannot be used must not hold up the others. One that is already on Yoto stops the update instead: skipping it would take it off.
  const skipped = songs.filter((s) => s.broken), stop = skipped.find((s) => state.songs[s.name]) ?? (skipped.length === songs.length ? skipped[0] : null);
  if (stop) throw new Error(`${stop.name}: ${stop.broken.message.split('\n')[0].slice(0, 200)}`);
  for (const s of skipped) { songs.splice(songs.indexOf(s), 1); record('DETAIL', `${s.name}: ${s.broken.message}`); }
  log(`Target: ${cfg.targetLufs} LUFS\n  before   after    peak   title`);
  for (const s of songs) log(`${[s.lufs, s.after.lufs, s.after.peak].map((x) => x.toFixed(1).padStart(8)).join('')}   ${s.title}${how(s)}`);
  checkLimits(songs);
  return Object.assign(songs, { skipped: skipped.map((s) => s.name) });
}

export function checkLimits(songs) {
  const MB = 1024 * 1024;
  const bad = [];
  if (songs.length > 100) bad.push(`${songs.length} songs (max 100)`);
  if (songs.reduce((n, s) => n + s.duration, 0) > 5 * 3600) bad.push('over 5 hours in total');
  if (songs.reduce((n, s) => n + (s.stored ?? s.outSize), 0) > 500 * MB) bad.push('over 500 MB in total');
  for (const s of songs) {
    if (s.duration > 3600) bad.push(`${s.title} is over 60 minutes`);
    if (s.outSize > 100 * MB) bad.push(`${s.title} is over 100 MB`);
  }
  if (bad.length) throw new Error(`Too much for one Yoto card: ${bad.join('; ')}`);
}

// Pair folder songs with what is already on the card, to keep its titles and icons.
// Songs we uploaded match by audio id. Matching by length is only for the first time, before we have sent anything:
// later it could take a song added on the phone for a new one in the folder.
export function matchExisting(songs, chapters, known, uploads = {}) {
  const sent = (s) => uploads[s.renderKey] && `yoto:#${uploads[s.renderKey].sha}`;
  const old = chapters.flatMap((c) => c.tracks.map((t) => ({
    title: c.tracks.length === 1 ? c.title : t.title, url: t.trackUrl, duration: t.duration,
    icon: t.display?.icon16x16 || c.display?.icon16x16 || null })));
  const ours = new Set([...Object.values(known), ...Object.values(uploads).map((u) => `yoto:#${u.sha}`)]);
  const used = new Set();
  const matches = songs.map((s) => {
    const hit = old.find((o) => !used.has(o) && known[s.name] && o.url === known[s.name]) ?? old.find((o) => !used.has(o) && o.url === sent(s));
    if (hit) used.add(hit);
    return hit;
  });
  songs.forEach((s, i) => {
    if (matches[i] || Object.keys(known).length) return;
    const near = old.filter((o) => !used.has(o) && !ours.has(o.url) && Math.abs(o.duration - s.duration) <= 1.5)
      .sort((a, b) => Math.abs(a.duration - s.duration) - Math.abs(b.duration - s.duration))[0];
    if (near) { matches[i] = near; used.add(near); }
  });
  const rest = old.filter((o) => !used.has(o));
  return { matches, removed: rest.filter((o) => ours.has(o.url)), strangers: rest.filter((o) => !ours.has(o.url)) };
}

// Songs added on the phone stay on the playlist, each after the song it came after.
export function keepStrangers(chapters, matches, strangers, old, edit) {
  const list = chapters.map((c, i) => ({ c, url: matches[i]?.url ?? c.tracks[0].trackUrl })), urls = new Set(strangers.map((o) => o.url));
  const now = old.flatMap((c) => c.tracks.map((t) => t.trackUrl)), order = [...(edit?.urls ?? []), ...now.filter((u) => !edit?.urls?.includes(u))];
  const kept = old.filter((c) => c.tracks.some((t) => urls.has(t.trackUrl))).map((c) => {
    const tracks = c.tracks.filter((t) => urls.has(t.trackUrl)).map((t) => ({ ...t, title: edit?.titles?.[t.trackUrl] ?? t.title }));
    return { url: tracks[0].trackUrl, c: { ...c, title: (c.tracks.length === 1 && edit?.titles?.[tracks[0].trackUrl]) || c.title, tracks } };
  }).sort((a, b) => order.indexOf(a.url) - order.indexOf(b.url));
  for (const k of kept) {
    const before = new Set(order.slice(0, order.indexOf(k.url)));
    list.splice(list.findLastIndex((x) => before.has(x.url)) + 1, 0, k);
  }
  return list.map(({ c }, i) => ({ ...c, key: String(i + 1).padStart(2, '0'), overlayLabel: String(i + 1),
    tracks: c.tracks.map((t) => (c.tracks.length === 1 ? { ...t, overlayLabel: String(i + 1) } : t)) }));
}

const NO_PICTURE = 'yoto:#aUm9i3ex3qqAMYBv-i-O-pYMKuMJGICtR3Vhf289u2Q'; // Yoto's "choose a picture" sign
export function buildChapters(songs, matches, uploads, icons = {}) {
  return songs.map((s, i) => {
    const up = uploads[s.renderKey];
    const key = String(i + 1).padStart(2, '0');
    const title = matches[i]?.title || s.title;
    const display = { icon16x16: icons[s.name] || matches[i]?.icon || NO_PICTURE };
    const media = { duration: up.info.duration ?? Math.round(s.duration), fileSize: up.info.fileSize ?? s.outSize };
    return { key, title, overlayLabel: String(i + 1), display, ...media, defaultTrackDisplay: null, defaultTrackAmbient: null,
      tracks: [{ key: '01', uid: '', title, trackUrl: `yoto:#${up.sha}`, type: 'audio', overlayLabel: String(i + 1),
        format: up.info.format ?? 'mp3', ...(up.info.channels ? { channels: up.info.channels } : {}), display, ...media }] };
  });
}

// First run: find the one playlist that clearly holds these songs (at least two, and half
// of the playlist, matching by length). Anything ambiguous returns null: insert the card instead.
export async function findPlaylist() {
  const songs = await audio.listSongs((await loadConfig()).folder);
  for (const s of songs) s.duration = (await audio.probe(s.file)).duration;
  const hits = [];
  for (const { cardId } of await api.myPlaylists()) {
    const chapters = (await api.getPlaylist(cardId)).content?.chapters ?? [];
    const n = matchExisting(songs, chapters, {}).matches.filter(Boolean).length;
    if (n >= 2 && n * 2 >= chapters.flatMap((c) => c.tracks).length) hits.push(cardId);
  }
  return hits.length === 1 ? hits[0] : null;
}

const signature = (chapters) => JSON.stringify(chapters.flatMap((c) => c.tracks.map((t) => [t.trackUrl, t.title])));

// Shows only what changes. The full tables go to the log file, or to the screen with verbose.
export async function sync({ dryRun = false, replace = false, verbose = false, log = console.log, progress = () => {} } = {}) {
  const detail = verbose ? log : toLogFile;
  const first = await loadState();
  if (!first.cardId) throw new Error('No playlist chosen yet. Run: ./yoto pair');
  const edit = dryRun ? undefined : (await loadEdits())[first.cardId];
  if (edit?.urls) { // addresses in the new order first, then anything that arrived meanwhile
    const at = new Map(edit.urls.map((u, i) => [u, i]));
    const moved = Object.keys(first.songs).filter((n) => at.has(first.songs[n])).sort((a, b) => at.get(first.songs[a]) - at.get(first.songs[b]));
    await saveOrder([...moved, ...(await readJson(ORDER, [])).filter((n) => !moved.includes(n))]);
  }
  const songs = await prepare(detail, progress);
  const state = await loadState();
  const card = await api.getPlaylist(state.cardId);
  const { matches, removed, strangers } = matchExisting(songs, card.content.chapters, state.songs, state.uploads);
  songs.forEach((s, i) => { const t = edit?.titles[first.songs[s.name]]; if (t) { s.title = t; if (matches[i]) matches[i] = { ...matches[i], title: t }; } });
  detail(`\nPlaylist: ${card.title}`);
  songs.forEach((s, i) => detail(`  ${i + 1}. ${matches[i] ? `${matches[i].title}  <- ${s.name}` : `${s.title}  (new)`}`));
  removed.forEach((o) => detail(`  removed: ${o.title}`));
  strangers.forEach((o) => detail(`  on the card but not in the folder: ${o.title}`));
  if (dryRun) { detail('\nDry run: nothing uploaded or changed.'); return { changed: false, songs, strangers }; }
  // Before anything was ever sent, the playlist may be the wrong one: ask. After that, other songs on it were added on the phone.
  const keep = !replace && strangers.length > 0;
  if (keep && !Object.keys(state.songs).length)
    throw new Error(`The card has songs that are not in the folder: ${strangers.map((o) => o.title).join(', ')}. Add them to the folder, or run: ./yoto sync --replace`);
  if (keep) checkLimits([...songs, ...strangers.map((o) => ({ title: o.title, duration: o.duration || 0, outSize: 0 }))]);

  songs.forEach((s, i) => { if (!matches[i]) log(`+ ${s.title}  (${s.lufs.toFixed(1)} -> ${s.after.lufs.toFixed(1)} LUFS)${how(s)}`); });
  [...removed, ...(keep ? [] : strangers)].forEach((o) => log(`- ${o.title}`));
  // Three at a time. Each finished one is remembered, so an interrupted run does not start over.
  const queue = songs.filter((s, i) => !state.uploads[s.renderKey] && songs.findIndex((o) => o.renderKey === s.renderKey) === i);
  if (queue.some((s) => matches[songs.indexOf(s)])) log('Some older songs have a new volume: sending new copies of them too.');
  let saving = Promise.resolve();
  const results = await Promise.allSettled([0, 1, 2].map(async () => {
    for (let s; (s = queue.shift());) {
      log(`  uploading ${s.title}`);
      state.uploads[s.renderKey] = await api.uploadAudio(s.rendered, (step, f) => progress(s, step, f));
      await (saving = saving.then(() => saveState(state)));
    }
  }));
  const broken = results.find((r) => r.status === 'rejected');
  if (broken) throw broken.reason;
  // Songs without a picture get theirs from art/songs.json in the same update: each extra change makes the player fetch the playlist again.
  const icons = {}, pictures = await readJson(path.join(ROOT, 'art', 'songs.json'), {});
  const bare = (i) => !matches[i]?.icon || matches[i].icon === NO_PICTURE;
  for (const [i, s] of songs.entries()) {
    const icon = bare(i) && audio.pick(pictures, s.name);
    if (icon) icons[s.name] = await api.uploadIcon(path.join(ROOT, 'art', 'icons', `${icon}.png`)).catch((e) => { detail(`No picture for ${s.title}: ${e.message}`); });
  }
  const built = buildChapters(songs, matches, state.uploads, icons);
  const chapters = keep ? keepStrangers(built, matches, strangers, card.content.chapters, edit) : built;
  const changed = signature(chapters) !== signature(card.content.chapters) || Object.keys(icons).some((n) => icons[n]);
  if (changed) {
    const backup = path.join(ROOT, 'backups', `${card.cardId}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await api.writeJson(backup, card);
    const sum = (k) => chapters.reduce((n, c) => n + (c[k] || 0), 0);
    await api.savePlaylist({ cardId: card.cardId, title: card.title, ...(card.createdAt ? { createdAt: card.createdAt } : {}),
      metadata: { ...card.metadata, media: { ...card.metadata?.media, duration: sum('duration'), fileSize: sum('fileSize') } },
      content: { ...card.content, chapters } });
    const now = await api.getPlaylist(card.cardId);
    if (signature(now.content.chapters) !== signature(chapters))
      throw new Error(`Yoto saved something different from what was sent. Previous version: ${backup}`);
  }
  state.songs = Object.fromEntries(songs.map((s) => [s.name, `yoto:#${state.uploads[s.renderKey].sha}`]));
  await saveState(state);
  await doneEdit(card.cardId, edit);
  // Levelled copies of songs that are gone, or from older levelling, are of no more use.
  const inUse = new Set(songs.map((s) => path.basename(s.rendered))), dir = path.join(ROOT, 'build');
  for (const f of await readdir(dir).catch(() => [])) if (f.endsWith('.mp3') && !inUse.has(f)) await rm(path.join(dir, f), { force: true });
  await saveOrder(songs.map((s) => s.name)); // so the next new song goes to the end
  log(`${card.title}: ${changed ? 'updated and checked' : 'up to date'}, ${chapters.length} ${chapters.length === 1 ? 'song' : 'songs'}.`);
  if (songs.skipped.length) log(`Left out, damaged or not a song: ${songs.skipped.join(', ')}`);
  return { changed, songs, strangers, skipped: songs.skipped };
}

// New titles and order for a playlist that is not linked to the folder.
export async function editDirect(id) {
  const edit = (await loadEdits())[id];
  if (!edit) return false;
  const card = await api.getPlaylist(id), old = card.content.chapters;
  const at = new Map((edit.urls ?? []).map((u, i) => [u, i]));
  const chapters = old.map((c, i) => [at.get(c.tracks[0]?.trackUrl) ?? at.size + i, c]).sort((a, b) => a[0] - b[0]).map(([, c], i) => {
    const one = c.tracks.length === 1, titled = (t) => edit.titles[t.trackUrl] ?? t.title;
    return { ...c, key: String(i + 1).padStart(2, '0'), overlayLabel: String(i + 1), title: (one && edit.titles[c.tracks[0].trackUrl]) || c.title,
      tracks: c.tracks.map((t) => ({ ...t, title: titled(t), ...(one ? { overlayLabel: String(i + 1) } : {}) })) };
  });
  const changed = signature(chapters) !== signature(old);
  if (changed) {
    await api.writeJson(path.join(ROOT, 'backups', `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), card);
    await api.savePlaylist({ cardId: id, title: card.title, ...(card.createdAt ? { createdAt: card.createdAt } : {}),
      metadata: card.metadata, content: { ...card.content, chapters } });
    if (signature((await api.getPlaylist(id)).content.chapters) !== signature(chapters)) throw new Error('Yoto saved something different from what was sent. The previous version is in backups/.');
  }
  await doneEdit(id, edit);
  return changed;
}

// Writes a playlist: the version before goes to backups/, and what Yoto saved is read back.
async function write(card, { title = card.title, chapters = card.content?.chapters ?? [] }) {
  await api.writeJson(path.join(ROOT, 'backups', `${card.cardId}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), card);
  const all = chapters.map((c, i) => ({ ...c, key: String(i + 1).padStart(2, '0'), overlayLabel: String(i + 1),
    tracks: c.tracks.map((t) => (c.tracks.length === 1 ? { ...t, overlayLabel: String(i + 1) } : t)) }));
  const sum = (k) => all.reduce((n, c) => n + c.tracks.reduce((m, t) => m + (t[k] || 0), 0), 0);
  await api.savePlaylist({ cardId: card.cardId, title, ...(card.createdAt ? { createdAt: card.createdAt } : {}),
    metadata: { ...card.metadata, media: { ...card.metadata?.media, duration: sum('duration'), fileSize: sum('fileSize') } }, content: { ...card.content, chapters: all } });
  const now = await api.getPlaylist(card.cardId);
  if (now.title !== title || signature(now.content.chapters) !== signature(all)) throw new Error('Yoto saved something different from what was sent. The previous version is in backups/.');
}

// Returns the old title.
export async function renamePlaylist(id, title) {
  const card = await api.getPlaylist(id);
  if (card.title !== title) await write(card, { title });
  return card.title;
}

// One song, as it is on the playlist, and what comes before it: enough to put it back.
export async function findOn(id, url) {
  const chapters = (await api.getPlaylist(id)).content?.chapters ?? [], i = chapters.findIndex((c) => c.tracks.some((t) => t.trackUrl === url));
  if (i < 0) throw new Error('That song is no longer on the playlist.');
  const c = chapters[i], t = c.tracks.find((x) => x.trackUrl === url);
  return { chapter: { ...c, title: c.tracks.length === 1 ? c.title : t.title, tracks: [t] }, before: chapters.slice(0, i).flatMap((x) => x.tracks.map((y) => y.trackUrl)) };
}
export async function removeDirect(id, url) {
  const card = await api.getPlaylist(id);
  await write(card, { chapters: card.content.chapters.map((c) => ({ ...c, tracks: c.tracks.filter((t) => t.trackUrl !== url) })).filter((c) => c.tracks.length) });
}
export async function putBack(id, { chapter, before }) {
  const card = await api.getPlaylist(id), chapters = [...(card.content?.chapters ?? [])], has = (c, urls) => c.tracks.some((t) => urls.includes(t.trackUrl));
  if (chapters.some((c) => has(c, [chapter.tracks[0].trackUrl]))) return;
  checkLimits([...chapters.flatMap((c) => c.tracks), ...chapter.tracks].map((t) => ({ title: t.title, duration: t.duration || 0, outSize: t.fileSize || 0 })));
  chapters.splice(chapters.findLastIndex((c) => has(c, before)) + 1, 0, chapter);
  await write(card, { chapters });
}
export async function forgetEdits(id) { const all = await loadEdits(); if (all[id]) { delete all[id]; await api.writeJson(EDITS, all); } }

export async function createPlaylist(title) {
  const { card } = await api.savePlaylist({ title, metadata: { description: '' }, content: { chapters: [] } });
  if (!card?.cardId || (await api.getPlaylist(card.cardId)).title !== title) throw new Error('Yoto did not confirm the new playlist.');
  return card.cardId;
}

// Add one song to the end of a playlist that is not linked to the folder. Returns its address, or null if it is already there.
export async function addDirect(id, file, log = console.log, progress = () => {}) {
  progress('Levelling', 0.1);
  const cfg = await loadConfig();
  const m = { ...(await audio.measure(file)), ...(await audio.probe(file)) };
  const { key, file: rendered, after } = await level(file, await audio.sha256(file), m, cfg.targetLufs, path.join(ROOT, 'build'), {}, (f) => progress('Levelling', f));
  checkLevel(path.basename(file), after, cfg.targetLufs);
  const song = { title: audio.titleFor(path.basename(file).normalize('NFC'), m.tagTitle, cfg.titles), duration: m.duration,
    outSize: (await stat(rendered)).size, renderKey: 'x' };
  log(`+ ${song.title}  (${m.lufs.toFixed(1)} -> ${after.lufs.toFixed(1)} LUFS)`);
  const up = await api.uploadAudio(rendered, progress);
  if (!(await loadState()).uploads[key]) await rm(rendered, { force: true }); // not a song of the folder: no need to keep it
  return append(id, buildChapters([song], [], { x: up })[0]);
}

// Put a song that is already on one playlist at the end of another. The sound, title and picture are the same ones: nothing is uploaded.
export async function copyDirect(from, to, url) {
  const c = (await api.getPlaylist(from)).content.chapters.find((x) => x.tracks.some((t) => t.trackUrl === url));
  if (!c) throw new Error('That song is no longer on the playlist.');
  const t = c.tracks.find((x) => x.trackUrl === url), one = c.tracks.length === 1;
  return append(to, { ...c, title: one ? c.title : t.title, display: (one ? c.display : t.display) ?? c.display ?? { icon16x16: NO_PICTURE },
    duration: t.duration || 0, fileSize: t.fileSize || 0, tracks: [{ ...t, key: '01' }] });
}

async function append(id, added) {
  const url = added.tracks[0].trackUrl;
  const card = await api.getPlaylist(id);
  const old = card.content?.chapters ?? [];
  if (old.some((c) => c.tracks.some((t) => t.trackUrl === url))) return null;
  checkLimits([...old.flatMap((c) => c.tracks), added].map((t) => ({ title: t.title, duration: t.duration || 0, outSize: t.fileSize || 0 })));
  const used = new Set(old.map((c) => c.key));
  let n = old.length + 1;
  while (used.has(String(n).padStart(2, '0'))) n++;
  added.key = String(n).padStart(2, '0');
  added.overlayLabel = added.tracks[0].overlayLabel = String(old.length + 1);
  const chapters = [...old, added];
  await api.writeJson(path.join(ROOT, 'backups', `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), card);
  const media = card.metadata?.media ?? {};
  await api.savePlaylist({ cardId: id, title: card.title, ...(card.createdAt ? { createdAt: card.createdAt } : {}),
    metadata: { ...card.metadata, media: { ...media, duration: (media.duration || 0) + added.duration, fileSize: (media.fileSize || 0) + added.fileSize } },
    content: { ...card.content, chapters } });
  const now = await api.getPlaylist(id);
  if (signature(now.content.chapters) !== signature(chapters)) throw new Error('Yoto saved something different from what was sent. The previous version is in backups/.');
  return url;
}
