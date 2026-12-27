// REPORT-CARD >> features/yoto-sync.feature
// Puts the song icons and the cover from art/ on the playlist. Draw them first with art/make_art.py.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import * as api from './api.mjs';
import { pick } from './audio.mjs';
import { loadState, ROOT } from './sync.mjs';

const PLACEHOLDER = 'yoto:#aUm9i3ex3qqAMYBv-i-O-pYMKuMJGICtR3Vhf289u2Q';

// Songs that already have a picture of their own keep it, unless force is set.
export async function applyArt({ force = false, log = console.log } = {}) {
  const state = await loadState();
  if (!state.cardId) throw new Error('No playlist chosen yet. Run: ./yoto pair');
  const dir = path.join(ROOT, 'art');
  const map = JSON.parse(await readFile(path.join(dir, 'songs.json'), 'utf8'));
  const old = await api.getPlaylist(state.cardId);
  const card = structuredClone(old);
  const todo = [];
  for (const c of card.content.chapters) for (const t of c.tracks) {
    const name = Object.keys(state.songs).find((n) => state.songs[n] === t.trackUrl);
    const icon = name && pick(map, name);
    const now = t.display?.icon16x16;
    if (!icon) log(`  no picture yet: ${c.title}`);
    else if (force || !now || now === PLACEHOLDER) todo.push({ c, t, icon });
  }
  let icons = 0;
  try {
    const ids = {};
    for (const { icon } of todo) ids[icon] ??= await api.uploadIcon(path.join(dir, 'icons', `${icon}.png`));
    for (const { c, t, icon } of todo) {
      t.display = { ...t.display, icon16x16: ids[icon] };
      c.display = { ...c.display, icon16x16: ids[icon] };
      icons++;
    }
  } catch (e) {
    if (!/\(403\)/.test(e.message)) throw e;
    log('  Song pictures skipped: the permission user:icons:manage is not on yet (see PLAN.md).');
  }
  const cover = await api.uploadCover(path.join(dir, 'cover.png'));
  card.metadata = { ...card.metadata, cover: { ...card.metadata?.cover, imageL: cover } };
  await api.writeJson(path.join(ROOT, 'backups', `${card.cardId}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), old);
  await api.savePlaylist({ cardId: card.cardId, title: card.title, ...(card.createdAt ? { createdAt: card.createdAt } : {}),
    metadata: card.metadata, content: card.content });
  const now = await api.getPlaylist(card.cardId);
  const view = (p) => JSON.stringify([p.metadata?.cover?.imageL,
    p.content.chapters.map((c) => [c.title, c.tracks.map((t) => [t.trackUrl, t.display?.icon16x16])])]);
  if (view(now) !== view(card)) throw new Error('Yoto saved something different from what was sent. The previous version is in backups/.');
  log(`${card.title}: cover and ${icons} song pictures set and checked.`);
  return { icons, cover };
}
