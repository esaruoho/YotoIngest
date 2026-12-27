// REPORT-CARD >> features/yoto-app.feature
// Removing songs, renaming and deleting playlists, and Undo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fakeYoto } from './fake-yoto.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function app(body) {
  const y = await fakeYoto(), seen = []; let p;
  const until = async (what, ok) => { for (const end = Date.now() + 15_000; ; await sleep(20)) { const m = seen.find(ok); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen.slice(-12), null, 1)}`); } };
  const open = async () => {
    p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env, YOTO_MOVE_WAIT: '300' } });
    createInterface({ input: p.stdout }).on('line', (l) => seen.push(JSON.parse(l)));
    seen.length = 0; p.stdin.write('{"do":"start"}\n'); await until('first update', (m) => m.type === 'log' && /(updated and checked|up to date)/.test(m.text));
  };
  const close = async () => { p.stdin.end(); await new Promise((r) => { p.on('exit', r); p.kill(); }); };
  const ask = async (o, text) => { seen.length = 0; p.stdin.write(`${JSON.stringify(o)}\n`); return until(text, (m) => (m.type === 'log' || m.type === 'error') && m.text.includes(text)); };
  const list = (id) => y.cards[id].content.chapters.map((c) => `${c.key} ${c.title}`), url = (id, i) => y.cards[id].content.chapters[i].tracks[0].trackUrl;
  try { await open(); await body({ y, seen, until, ask, list, url, again: async () => { await close(); await open(); } }); }
  finally { await close(); y.server.close(); y.server.closeAllConnections(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

test('a song leaves the folder playlist with its file, and Undo brings back both, also after a restart', { concurrency: true }, () => app(async ({ y, until, ask, list, url, again }) => {
  for (const [n, hz] of [['02 Second.wav', 500], ['03 Third.wav', 600]]) y.tone(path.join(y.drop, n), 4, hz);
  await ask({ do: 'add', id: 'abcde', files: ['02 Second.wav', '03 Third.wav'].map((n) => path.join(y.drop, n)) }, 'updated and checked');
  await until('there', (m) => m.type === 'playlist' && m.songs.length === 3);
  y.cards.abcde.content.chapters[1].display = y.cards.abcde.content.chapters[1].tracks[0].display = { icon16x16: 'yoto:#mine' };
  await ask({ do: 'rename', id: 'abcde', url: url('abcde', 1), title: 'My name' }, 'updated and checked');
  await until('shown', (m) => m.type === 'playlist' && m.songs[1].title === 'My name');
  const before = structuredClone(y.cards.abcde.content.chapters);
  await ask({ do: 'remove', id: 'abcde', url: url('abcde', 1) }, 'The file is in the Trash');
  assert.deepEqual(list('abcde'), ['01 First', '02 Third']); assert.ok(!(await readdir(y.folder)).includes('02 Second.wav'));
  assert.equal((await readdir(path.join(y.root, 'build'))).length, 2); // its levelled copy is gone too
  await again(); assert.equal((await until('offered', (m) => m.type === 'undo')).text, 'Remove My name');
  await ask({ do: 'undo' }, 'Undone: Remove My name');
  assert.deepEqual(y.cards.abcde.content.chapters, before); assert.ok((await readdir(y.folder)).includes('02 Second.wav'));
  assert.deepEqual(await readdir(path.join(y.root, 'removed')), []);
  await ask({ do: 'undo' }, 'Undone: Rename'); await until('old name', (m) => m.type === 'playlist' && m.songs[1].title === 'Second');
  await ask({ do: 'undo' }, 'nothing to undo');
}));

test('other playlists: remove, move, rename and delete', { concurrency: true }, () => app(async ({ y, until, ask, list, url }) => {
  const ch = (n, i) => ({ key: `0${i}`, title: n, duration: 60, tracks: [{ key: '01', title: n, trackUrl: `yoto:#${n}`, duration: 60 }] });
  y.cards.other.content.chapters = [ch('A', 1), ch('B', 2), ch('C', 3)];
  await ask({ do: 'remove', id: 'other', url: 'yoto:#A' }, 'Removed A.'); assert.deepEqual(list('other'), ['01 B', '02 C']); assert.equal(y.cards.other.metadata.note, 'keep');
  await ask({ do: 'remove', id: 'other', url: 'yoto:#C' }, 'Removed C.');
  await ask({ do: 'undo' }, 'Undone: Remove C'); await ask({ do: 'undo' }, 'Undone: Remove A'); assert.deepEqual(list('other'), ['01 A', '02 B', '03 C']);
  await ask({ do: 'order', id: 'other', urls: ['yoto:#C', 'yoto:#A', 'yoto:#B'] }, 'Saved and checked'); assert.deepEqual(list('other'), ['01 C', '02 A', '03 B']);
  await until('shown', (m) => m.type === 'playlist' && m.songs[0].title === 'C');
  await ask({ do: 'undo' }, 'Undone'); await until('saved', (m) => m.type === 'log' && m.text === 'Saved and checked.'); assert.deepEqual(list('other'), ['01 A', '02 B', '03 C']);
  await ask({ do: 'title', id: 'other', title: 'Car songs' }, 'Other list is now Car songs.'); assert.equal(y.cards.other.title, 'Car songs');
  await ask({ do: 'undo' }, 'Undone: Rename Other list'); assert.equal(y.cards.other.title, 'Other list');
  assert.equal((await ask({ do: 'delete', id: 'abcde' }, 'linked to your songs folder')).type, 'error'); assert.ok(y.cards.abcde);
  assert.match((await ask({ do: 'remove', id: 'abcde', url: url('abcde', 0) }, 'last song')).text, /last song/); assert.ok((await readdir(y.folder)).includes('01 First.wav'));
  await ask({ do: 'delete', id: 'other' }, 'Deleted Other list.'); assert.ok(!y.cards.other);
  assert.equal((await readdir(path.join(y.root, 'backups'))).filter((f) => f.startsWith('other-deleted-')).length, 1);
}));
