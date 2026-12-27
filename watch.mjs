// REPORT-CARD >> features/yoto-app.feature
// Watches the songs folder and the card slot, and syncs one change at a time. Used by the app and by Yoto.command.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stat } from 'node:fs/promises';
import { listSongs } from './audio.mjs';
import { listen } from './players.mjs';
import { loadConfig, loadState, ROOT, SHIPPED, sync } from './sync.mjs';

// Two watchers would both rewrite the playlist, so only one may run.
function takeLock() {
  // Windows started before the lock existed are found by name. Tests use their own YOTO_ROOT.
  if (!process.env.YOTO_ROOT) {
    const others = execFileSync('ps', ['-axo', 'pid=,command=']).toString().split('\n').map((l) => l.trim().match(/^(\d+) \S*node (\S+)(?: (\w+))?$/))
      .filter((m) => m && Number(m[1]) !== process.pid && m[2] === path.join(ROOT, 'yoto.mjs') && [undefined, 'watch', 'app'].includes(m[3]));
    if (others.length) throw Object.assign(new Error('Yoto is already running in another window. Close that one first.'), { taken: true });
  }
  const file = path.join(ROOT, 'watch.lock');
  try {
    const pid = Number(readFileSync(file, 'utf8'));
    if (pid && pid !== process.pid && execFileSync('ps', ['-o', 'command=', '-p', String(pid)]).toString().includes('yoto.mjs'))
      throw Object.assign(new Error('Yoto is already running in another window. Close that one first.'), { taken: true });
  } catch (e) { if (e.taken) throw e; }
  writeFileSync(file, String(process.pid));
  process.on('exit', () => { try { if (Number(readFileSync(file, 'utf8')) === process.pid) rmSync(file); } catch { /* gone */ } });
}

// Runs jobs strictly one after another; a failed job does not stop the next.
let chain = Promise.resolve();
export const inTurn = (job) => { const p = chain.then(job); chain = p.catch(() => {}); return p; };

export async function watchFolder({ why = () => {}, log = console.log, done = () => {}, failed = () => {}, event, detail = () => {} }) {
  const { cardId } = await loadState();
  if (!cardId && !SHIPPED) throw new Error('No playlist chosen yet. Run: ./yoto pair');
  takeLock();
  const { folder } = await loadConfig();
  const linked = Boolean(cardId && folder); // the app for others has no songs folder: it only listens to the player
  // Pictures and settings count too, so new ones reach the playlist without a restart.
  const extra = ['config.json', 'art/songs.json'].map((f) => path.join(ROOT, f));
  const look = async () => JSON.stringify([(await listSongs(folder)).map((s) => [s.name, s.size, s.mtime]),
    await Promise.all(extra.map((f) => stat(f).then((s) => s.mtimeMs, () => 0)))]);
  let waiting = false, retry, tries = 0, said = null;
  const go = (reason) => {
    if (waiting || !linked) return;
    waiting = true;
    inTurn(async () => {
      waiting = false; clearTimeout(retry);
      if (reason) why(reason);
      try { const r = await sync({ log }); tries = 0; said = null; done(r); } catch (e) {
        if (said !== e.message) failed(e); // the same trouble again is not news
        said = e.message;
        // Try again by itself: after half a minute, then less often, at most every 10 minutes.
        retry = setTimeout(() => go(''), Math.min(Number(process.env.YOTO_SYNC_RETRY ?? 30_000) * 2 ** tries++, 600_000));
      }
    });
  };
  // No internet when the app opens: keep trying, then send what could not be sent.
  (async () => {
    for (let failed_ = false; ; failed_ = true) {
      try {
        await listen((id) => { if (id === cardId) go('Card inserted'); }, detail, event);
        if (failed_) go('Connected again');
        return;
      } catch (e) { if (!failed_) detail(`Cannot reach the player yet, trying again every 10 seconds: ${e.message}`); }
      await new Promise((r) => setTimeout(r, Number(process.env.YOTO_RETRY_MS ?? 10_000)));
    }
  })();
  if (linked) (async () => {
    let finished = null, previous = null;
    for (;;) {
      try {
        const now = await look();
        // Two identical looks in a row, so a file still being copied is not picked up.
        if (now === previous && now !== finished) { const first = finished === null; finished = now; go(first ? '' : 'Folder changed'); }
        previous = now;
      } catch (e) { failed(e); }
      await new Promise((r) => setTimeout(r, 5000));
    }
  })();
  return folder;
}
