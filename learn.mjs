// REPORT-CARD >> features/yoto-app.feature
// Reads the missing song codes of bought cards from the player, once. It plays the end of each song, so it can be heard.
//   node learn.mjs [minutes]     default 40; run again to carry on. Stops by itself when someone uses the player.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { devices } from './api.mjs';
import { findSong } from './find.mjs';
import { command, listen } from './players.mjs';
import { ROOT } from './sync.mjs';

const until = Date.now() + Number(process.argv[2] ?? 40) * 60_000;
const load = async () => JSON.parse(await readFile(path.join(ROOT, 'cards.json'), 'utf8'));
let last = {}, busy = false, mine = null;
const waits = new Set();
const next = (ok, ms) => new Promise((r) => { const w = { ok, end: (v) => { clearTimeout(t); waits.delete(w); r(v); } }, t = setTimeout(() => w.end(null), ms); waits.add(w); });
const stop = await listen(() => {}, console.log, (e) => {
  const card = 'cardId' in e ? (e.cardId === 'none' ? null : e.cardId) : last.card, key = e.trackKey ?? (card === last.card ? last.key : null);
  const same = card === last.card && key === last.key, length = e.trackLength ?? (same ? last.length : null), position = e.position ?? (same ? last.position : null);
  last = { card, key, length, position, chapter: e.chapterKey ?? (same ? last.chapter : null), status: e.playbackStatus ?? last.status, sure: Boolean(same && length && last.length === length && position > 0 && position < length) };
  if (mine && ((card && !mine.includes(card)) || last.status === 'paused')) busy = true;
  for (const w of [...waits]) if (busy || w.ok(last)) w.end(busy ? null : last);
});
await new Promise((r) => setTimeout(r, 4000));
const player = (await devices()).find((d) => d.online);
if (player && last.status === 'paused') { const off = next((e) => !e.card, 6000); await command(player.deviceId, 'card/stop'); await off; }
if (!player || last.status === 'playing') { console.log(player ? 'Someone is using the player. Try again later.' : 'The player is off.'); stop(); process.exit(1); }
const start = async (o) => {
  if (o.secondsIn && last.card) { const off = next((e) => !e.card, 6000); await command(player.deviceId, 'card/stop'); await off; }
  await command(player.deviceId, 'card/start', o);
};
try {
  for (const [id, card] of Object.entries(await load())) {
    if (!card.odd || card.songs.every((s) => s.track) || busy || Date.now() > until) continue;
    mine = [id, last.card];
    try { await findSong(id, card.songs.length - 1, { start, next, go: () => !busy && Date.now() < until, note: (n, t) => console.log(`${n + 1}/${card.songs.length} ${t}`) }); }
    catch (e) { console.log(e.message); }
  }
} finally {
  if (busy) console.log('Someone is using the player, so this stopped. Run it again to carry on.');
  else await command(player.deviceId, 'card/stop');
  for (const c of Object.values(await load())) if (c.odd) console.log(`${c.songs.filter((s) => s.track).length} of ${c.songs.length}  ${c.page}`);
  stop();
}
process.exit(0);
