// REPORT-CARD >> features/yoto-app.feature
// The bought cards in the family library, with their song lists. Yoto's API keeps the contents of bought cards closed,
// but its public shop pages print the song list. A page counts only if it shows the same cover picture as the card.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { familyLibrary, writeJson } from './api.mjs';
import { ROOT } from './sync.mjs';

const SHOPS = process.env.YOTO_SHOP ? [process.env.YOTO_SHOP] : ['uk', 'eu', 'us'].map((r) => `https://${r}.yotoplay.com`);
const FILE = path.join(ROOT, 'cards.json');
const DAY = 24 * 3600_000;
// Song codes known beforehand, shipped with the app: card id -> [[seconds, chapter, track], ...]. Used only when every song length agrees.
const CODES = (() => { try { return JSON.parse(readFileSync(process.env.YOTO_CODES ?? path.join(import.meta.dirname, 'codes.json'), 'utf8')); } catch { return {}; } })();
function withCodes(id, got) {
  const c = CODES[id];
  if (!got.songs || c?.length !== got.songs.length || c.some(([s], i) => s !== got.songs[i].seconds)) return got;
  return { ...got, odd: true, seeded: true, songs: got.songs.map((s, i) => ({ ...s, chapter: c[i][1], track: c[i][2] })) };
}
const coverId = (c) => (c.content?.cover?.imageL ?? c.metadata?.cover?.imageL ?? '').split('?')[0].split('/').pop();
const plain = (t) => t.replace(/&(?:#x([\da-f]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_, h, d, n) => (n
  ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[n.toLowerCase()] : String.fromCodePoint(h ? parseInt(h, 16) : Number(d))))
  .replace(/\s+/g, ' ').trim();

export function songList(html) {
  return html.split('<li class="Tracklist_item').slice(1).map((part) => {
    const li = part.split('</li>')[0];
    const time = li.match(/Tracklist_duration[^>]*>([\d:]+)</)?.[1] ?? '0';
    return { title: plain(li.match(/Tracklist_trackTitle[^>]*>([^<]*)</)?.[1] ?? ''),
      seconds: time.split(':').reduce((s, n) => s * 60 + Number(n), 0), icon: li.match(/<img src="(https:[^"]+)"/)?.[1] ?? null };
  }).filter((s) => s.title);
}

export function pageNames(card) {
  const name = card.title.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return [...new Set([card.slug, name, `${name}-digital`].filter((s) => s && /^[\p{L}\p{N}-]+$/u.test(s)))];
}

async function findPage(card) {
  const cover = coverId(card);
  let reached = false;
  if (cover) for (const shop of SHOPS) for (const name of pageNames(card)) {
    const url = `${shop}/products/${encodeURIComponent(name)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!r) continue;
    reached = true;
    if (!r.ok) continue;
    const html = await r.text(), songs = html.includes(cover) ? songList(html) : [];
    if (songs.length) return { page: url, songs };
  }
  if (!reached) return null; // no internet: try again next time
  return { page: null, songs: null };
}

let turn = Promise.resolve(); // changes to cards.json, one at a time
const loadCards = async () => { try { return JSON.parse(await readFile(FILE, 'utf8')); } catch { return {}; } };

// Own playlists are left out. Everything else that was not bought is a 'sound': soundscapes, radio, podcasts. Song lists are kept in cards.json; a missing one is looked for once a day.
export async function myCards(show = () => {}) {
  const library = (await familyLibrary()).filter((c) => c.card && c.shareType !== 'myo');
  const isCard = (c) => ['instant-access-add', 'physical-add'].includes(c.reason);
  const bought = library.filter(isCard).map((c) => c.card), kind = new Map(library.map((c) => [c.card.cardId, isCard(c) ? 'card' : 'sound']));
  const list = (all) => library.map((c) => c.card).map((c) => ({ id: c.cardId, kind: kind.get(c.cardId), title: c.title.trim(), author: c.metadata?.author ?? null,
    cover: c.metadata?.cover?.imageL ?? c.content?.cover?.imageL ?? null, page: all[c.cardId]?.page ?? null, odd: all[c.cardId]?.odd ?? false,
    songs: all[c.cardId]?.songs ?? null }))
    .sort((a, b) => a.title.localeCompare(b.title));
  const known = await loadCards();
  const missing = bought.filter((c) => !known[c.cardId]?.songs && !(Date.now() - (known[c.cardId]?.looked ?? 0) < DAY));
  if (!missing.length) return list(known);
  show(list(known));
  const found = [], queue = [...missing];
  await Promise.all([1, 2, 3, 4].map(async () => { for (let c; (c = queue.shift());) { const got = await findPage(c); if (got) found.push([c.cardId, got]); } }));
  return (turn = turn.catch(() => {}).then(async () => {
    const all = await loadCards();
    for (const [id, got] of found) all[id] = { ...withCodes(id, got), looked: Date.now() };
    await writeJson(FILE, all);
    return list(all);
  }));
}

// Most bought cards number their songs 01, 02, 03, but not all: the first song of ABBA Gold is "T38" (seen 2026-12-25).
// So 01, 02, 03 is assumed until the player reports something else, and real numbers are kept as songs play.
// Chapter and track must both be sent: without the track the player carries on where that card was last stopped.
export function startOrder(id, card, at) {
  if (at === null || at === undefined) return { uri: `https://yoto.io/${id}` };
  const s = card?.songs?.[at];
  if (!s) throw new Error('That song is not on the card.');
  if (card.odd && !s.track) return null; // find.mjs finds it
  const n = String(at + 1).padStart(2, '0');
  return orderFor(id, { chapter: s.chapter ?? n, track: s.track ?? n });
}
export const orderFor = (id, s, secondsIn = 0) => ({ uri: `https://yoto.io/${id}`, chapterKey: s.chapter, trackKey: s.track, secondsIn });
export const stored = async (id) => (await loadCards())[id];
export const cardOrder = async (id, at) => startOrder(id, (await loadCards())[id], at);

// Which song a player's report is about. A Mini 4 sends no titles, but it does send the number and the length in seconds.
export function songAt(e, card) {
  const songs = card?.songs ?? [];
  const by = (f) => { const hits = songs.map((s, i) => (f(s) ? i : -1)).filter((i) => i >= 0); return hits.length === 1 ? hits[0] : null; };
  if (!e.trackKey) return null;
  // On an own playlist every song is track "01" of its own chapter: only the chapter tells them apart.
  if (e.chapterKey && songs.length && songs.every((s) => s.url && s.chapter)) {
    const near = (s) => !e.trackLength || Math.abs(s.seconds - e.trackLength) <= 1;
    return by((s) => s.chapter === e.chapterKey && s.track === e.trackKey && near(s)) ?? (e.trackLength ? by(near) : null);
  }
  const n = /^\d+$/.test(e.trackKey) ? Number(e.trackKey) - 1 : -1;
  return by((s) => s.track === e.trackKey) ?? (!card?.odd && songs[n] ? n : null)
    ?? (e.trackLength ? by((s) => s.seconds === e.trackLength) ?? by((s) => Math.abs(s.seconds - e.trackLength) <= 1) : null);
}

// Keep what a report teaches about a card. True when there was something new.
export const learn = (e) => (turn = turn.catch(() => {}).then(async () => {
  const all = await loadCards(), card = all[e.cardId];
  if (!card?.songs || !e.trackKey) return false;
  const odd = Boolean(card.odd) || !/^\d+$/.test(e.trackKey), i = songAt(e, { ...card, odd }), s = card.songs[i];
  if (odd === Boolean(card.odd) && (!s || !odd || s.track)) return false;
  if (odd) card.odd = true;
  if (s) { s.chapter = e.chapterKey ?? e.trackKey; s.track = e.trackKey; }
  await writeJson(FILE, all);
  return true;
}));

// The shipped codes do not work on this copy of the card: forget them, so they are read from the player instead.
export const unseed = (id) => (turn = turn.catch(() => {}).then(async () => {
  const all = await loadCards(), card = all[id];
  if (!card?.seeded) return false;
  delete card.seeded; for (const s of card.songs) { delete s.chapter; delete s.track; }
  await writeJson(FILE, all);
  return true;
}));

// Write down the codes of one song, found by its place on the card.
export const teach = (id, i, e) => (turn = turn.catch(() => {}).then(async () => {
  const all = await loadCards(), card = all[id];
  Object.assign(card.songs[i], { chapter: e.chapter, track: e.key });
  if (!/^\d+$/.test(e.key)) card.odd = true;
  await writeJson(FILE, all);
  return card;
}));
