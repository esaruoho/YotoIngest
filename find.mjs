// REPORT-CARD >> features/yoto-app.feature
// Some bought cards give their songs codes nobody can guess: ABBA Gold goes T38, T36. Only the player tells them.
// So: start a known song near its end, let the player roll into the next one, and keep the code it reports.
// Songs play in the order of the list, so this also tells apart two songs of the same length.
import { orderFor, songAt, stored, teach } from './cards.mjs';

// A Mini 4 starts from the beginning when asked for the last seconds: 10 of 231 was refused, 15 was not (2026-12-25).
export const lead = (seconds) => Math.max(15, Math.ceil(seconds * 0.07));

// Finds every song after the last known one, up to song number `to` (from 0). That song is then playing from its start.
// start(order) sends an order to the player. next(test, ms) resolves with the first later report that passes, or null.
export async function findSong(id, to, { start, next, note = () => {}, go = () => true }) {
  let card = await stored(id), at = to;
  const back = () => { at = to; while (at >= 0 && !card.songs[at].track) at--; };
  back();
  if (at < 0) { // nothing to begin from: see where the card starts by itself
    const heard = next((e) => e.card === id && e.status === 'playing' && e.sure, 25_000);
    await start({ uri: `https://yoto.io/${id}` });
    const e = await heard;
    if (!go()) return false;
    const i = e ? songAt({ trackKey: e.key, trackLength: e.length }, { ...card, odd: true }) : null;
    if (i !== null) { card = await teach(id, i, e); back(); }
    if (at < 0) throw new Error('This card started in the middle. Play it from its first song once, then try again.');
  }
  for (; at < to; at++) {
    const from = card.songs[at], want = card.songs[at + 1];
    let e = null;
    for (const more of [1, 2]) { // a second try starts earlier
      if (!go()) return false;
      const left = Math.min(lead(from.seconds) * more, from.seconds);
      note(at + 1, want.title);
      let end = false; // the old song was heard near its end, so what comes next is the next song
      const rolled = next((r) => {
        if (r.card !== id || r.status !== 'playing') return false;
        if (r.key === from.track) { end ||= r.position >= from.seconds - 9 && r.position <= from.seconds + 2; return false; }
        return end && Boolean(r.key && r.chapter);
      }, (left + 20) * 1000);
      await start(orderFor(id, from, from.seconds - left));
      if ((e = await rolled) || !go()) break;
    }
    if (!go()) return false;
    if (!e) throw new Error(`The card does not go on to ${want.title} by itself. Turn to it on the player once and let it play 15 seconds; the app then remembers it.`);
    card = await teach(id, at + 1, e);
  }
  return true;
}
