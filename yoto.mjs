// REPORT-CARD >> features/yoto-sync.feature
import { execFile } from 'node:child_process';
import * as api from './api.mjs';
import { applyArt } from './art.mjs';
import { bridge } from './bridge.mjs';
import { record, startLog } from './log.mjs';
import { askStatus, describeStatus, listen } from './players.mjs';
import { createInterface } from 'node:readline/promises';
import { findPlaylist, loadState, prepare, ROOT, saveState, sync } from './sync.mjs';
import { watchFolder } from './watch.mjs';

const HELP = `./yoto                    do everything: connect, find the card's playlist, sync, keep watching
./yoto level              level the songs locally and show before/after
./yoto login              connect to your Yoto account (once; uses the ID in .env)
./yoto pair               put the card in the player; the Mac learns which playlist it is
./yoto playlists          list playlists, if you would rather choose by id
./yoto use <card-id>      choose a playlist by id
./yoto sync [--dry-run] [--replace]
./yoto status             battery, charging, storage and volume limits, from the player itself
./yoto art [--force]      put the song pictures and cover from art/ on the playlist
./yoto watch              keep running: folder changes and card inserts update the playlist`;

try { process.loadEnvFile(new URL('.env', import.meta.url)); } catch { /* no .env: ask for the ID */ }

const [cmd, ...args] = process.argv.slice(2);
startLog(ROOT, ['yoto', cmd, ...args].filter(Boolean).join(' '));
const notify = (text) => process.env.YOTO_QUIET || execFile('osascript', ['-e',
  'on run argv\ndisplay notification (item 1 of argv) with title "Yoto"\nend run', text], () => {});

async function choose(id) {
  const card = await api.getPlaylist(id);
  const state = await loadState();
  if (state.cardId !== id) state.songs = {};
  state.cardId = id;
  await saveState(state);
  console.log(`Using playlist: ${card.title}`);
}

async function pair() {
  const mine = new Map((await api.myPlaylists()).map((c) => [c.cardId, c.title]));
  console.log('Put the Make Your Own card in the player (take it out first if it is already in).');
  const id = await new Promise((resolve, reject) => {
    listen((cardId, d) => {
      if (mine.has(cardId)) resolve(cardId);
      else console.log(`${d.name} has card ${cardId}, which is not one of your own playlists.`);
    }).catch(reject);
    setTimeout(() => reject(new Error('No card seen in 3 minutes. Is the player on and on Wi-Fi?')), 180_000);
  });
  await choose(id);
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => process.kill(process.pid, 'SIGINT'));
  try {
    const answer = (await rl.question(question)).trim();
    record('ASK  ', `${question.trim()} -> ${answer}`);
    return answer;
  } finally { rl.close(); }
}

async function pickFromList() {
  const all = await api.myPlaylists();
  if (!all.length) throw new Error('This Yoto account has no Make Your Own playlists.');
  all.forEach((c, i) => console.log(`  ${i + 1}. ${c.title}`));
  const pick = all[Number(await ask('Which playlist is on the card? Number: ')) - 1];
  if (!pick) throw new Error('No playlist chosen.');
  await choose(pick.cardId);
}

async function everything() {
  if (!(await api.loggedIn())) {
    let id = process.env.YOTO_CLIENT_ID;
    if (!id) {
      console.log(`First time only. In the Yoto page that opens, create an app:
  type:          Public Client
  callback URL:  ${api.REDIRECT}
Then copy its Client ID.`);
      execFile('open', ['https://dashboard.yoto.dev/'], () => {});
      id = await ask('Paste the Client ID here: ');
      if (!id) throw new Error('No Client ID given.');
    }
    await api.login(id);
    console.log('Connected to Yoto.');
  }
  if (!(await loadState()).cardId) {
    console.log('Looking for the playlist that already holds these songs...');
    const found = await findPlaylist();
    if (found) await choose(found);
    else await pair().catch(async (e) => { console.log(e.message); await pickFromList(); });
  }
  const preview = await sync({ dryRun: true, log: (t) => record('DETAIL', t) });
  if (preview.strangers.length) {
    preview.strangers.forEach((o) => console.log(`  ${o.title}`));
    const yes = await ask(`${preview.strangers.length} song(s) on the card are not in the folder and would be removed. Continue? [y/N] `);
    if (!/^y(es)?$/i.test(yes)) throw new Error('Nothing changed. Add those songs to the folder and start again.');
    await sync({ replace: true });
  }
  await watch();
}

async function status() {
  for (const d of await api.devices()) {
    console.log(`${d.name} (${[d.deviceType, d.deviceFamily, d.generation].filter(Boolean).join(', ')}): ${d.online ? 'online' : 'offline'}`);
    if (!d.online) { console.log('  Turn it on and connect it to Wi-Fi; the API cannot reach it otherwise.'); continue; }
    try {
      const s = await askStatus(d);
      record('RAW  ', JSON.stringify(s));
      for (const [k, v] of describeStatus(s)) console.log(`  ${k}: ${v}`);
    } catch (e) { console.log(`  ${e.message}`); }
    try {
      const c = await api.deviceConfig(d.deviceId);
      console.log(`  Maximum volume: day ${c.maxVolumeLimit} (from ${c.dayTime}), night ${c.nightMaxVolumeLimit} (from ${c.nightTime}), out of 16`);
      console.log(`  Headphone volume limit: ${c.headphonesVolumeLimited ? 'on' : 'off'}`);
      const title = (id) => api.getPlaylist(id).then((p) => p.title, () => id);
      for (const [when, ids] of [['day', c.dayShortcutList], ['night', c.nightShortcutList]])
        if (ids) console.log(`  Green Button, ${when}: ${(await Promise.all(ids.map(title))).join(', ') || 'empty'}`);
    } catch (e) { console.log(`  Settings not readable: ${e.message}`); }
  }
}

async function watch() {
  const folder = await watchFolder({
    why: (t) => console.log(`\n[${new Date().toLocaleTimeString()}] ${t}`),
    done: (r) => { if (r.changed) notify(`Playlist updated: ${r.songs.length} songs`); },
    failed: (e) => { console.error(e.message); notify(e.message.slice(0, 180)); },
    detail: (t) => record('DETAIL', t) });
  console.log(`Watching ${folder.split('/').pop()}. Add or delete songs there; leave this window open.`);
  await new Promise(() => {});
}

try {
  if (!cmd) await everything();
  else if (cmd === 'level') await prepare();
  else if (cmd === 'login' && (args[0] || process.env.YOTO_CLIENT_ID)) { await api.login(args[0] || process.env.YOTO_CLIENT_ID); console.log('Connected to Yoto.'); }
  else if (cmd === 'playlists') for (const c of await api.myPlaylists()) console.log(`${c.cardId}  ${c.title}`);
  else if (cmd === 'use' && args[0]) await choose(args[0]);
  else if (cmd === 'pair') await pair();
  else if (cmd === 'sync') await sync({ dryRun: args.includes('--dry-run'), replace: args.includes('--replace'), verbose: args.includes('--dry-run') });
  else if (cmd === 'status') await status();
  else if (cmd === 'app') await bridge();
  else if (cmd === 'art') await applyArt({ force: args.includes('--force') });
  else if (cmd === 'watch') await watch();
  else console.log(HELP);
  process.exit(0);
} catch (e) { console.error(e.message); process.exit(1); }
