// REPORT-CARD >> features/shippable-app.feature
// The app for other people: a new user with nothing on the Mac yet. ENGINE=<folder> tests the copy inside a built app.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fakePlayer } from './fake-player.mjs';
import { fakeYoto } from './fake-yoto.mjs';

const engine = process.env.ENGINE ?? path.resolve(import.meta.dirname, '..');
async function open(y, extra = {}) {
  const root = path.join(y.root, 'fresh'), seen = [];
  await mkdir(root, { recursive: true });
  const p = spawn(process.env.NODE ?? process.execPath, [path.join(engine, 'yoto.mjs'), 'app'], { env: { ...process.env, ...y.env, YOTO_ROOT: root, YOTO_AUTH_DIR: path.join(root, 'login'), YOTO_SHIPPED: '1', YOTO_RETRY_MS: '200', ...extra } });
  createInterface({ input: p.stdout }).on('line', (l) => seen.push(JSON.parse(l)));
  const tell = (o) => p.stdin.write(`${JSON.stringify(o)}\n`);
  const until = async (what, f) => { for (const end = Date.now() + 20_000; ;) { const m = seen.find(f); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen.slice(-20), null, 1)}`); await new Promise((r) => setTimeout(r, 30)); } };
  return { p, seen, tell, until, root };
}

test('a new user: asks to connect, survives no internet, makes a playlist and adds a song', async () => {
  const y = await fakeYoto();
  y.cards = {}; // an account without playlists
  const a = await open(y);
  try {
    a.tell({ do: 'start' }); await a.until('login', (m) => m.type === 'login');
    await cp(path.join(y.root, 'auth'), path.join(a.root, 'login'), { recursive: true });
    y.down = true; a.tell({ do: 'start' }); await a.until('no internet', (m) => m.type === 'error' && /Trying again/.test(m.text));
    await new Promise((r) => setTimeout(r, 700)); assert.equal(a.seen.filter((m) => m.type === 'error').length, 1); // said once
    y.down = false; await a.until('ready', (m) => m.type === 'ready');
    assert.deepEqual(a.seen.findLast((m) => m.type === 'playlists').playlists, []);
    a.tell({ do: 'create', title: 'Bedtime' }); const { id } = await a.until('created', (m) => m.type === 'created');
    const song = path.join(y.drop, '01 Lullaby.wav'); y.tone(song, 5, 500);
    a.seen.length = 0; a.tell({ do: 'add', id, files: [song] });
    assert.equal((await a.until('song', (m) => m.type === 'file' && m.file === song && m.state !== 'working')).state, 'there');
    assert.deepEqual(y.cards[id].content.chapters.map((c) => c.title), ['Lullaby']);
    a.tell({ do: 'links', id, links: ['https://youtu.be/aaaaaaaaaaa'] });
    assert.match((await a.until('link', (m) => m.type === 'file' && m.state === 'failed')).text, /song files, not links/);
    const url = y.cards[id].content.chapters[0].tracks[0].trackUrl; a.seen.length = 0; a.tell({ do: 'rename', id, url, title: 'Sleep well' });
    await a.until('renamed', (m) => m.type === 'playlist' && m.songs[0].title === 'Sleep well');
    assert.ok(!a.seen.some((m) => m.type === 'error' || /Terminal|Yoto\.command|\.\/yoto/.test(m.text ?? '')));
  } finally { a.p.kill(); y.server.close(); await rm(y.root, { recursive: true, force: true }); }
});

test('known card codes: used when the lengths agree, forgotten when the player does not know them', async () => {
  // buy01 has two songs of 65 and 3601 seconds. The player knows them as K7 and Q2.
  for (const [codes, right] of [[[[65, 'K7', 'K7'], [3601, 'Q2', 'Q2']], true], [[[65, 'X1', 'X1'], [3601, 'X2', 'X2']], false], [[[64, 'X1', 'X1'], [3601, 'X2', 'X2']], null]]) {
    const y = await fakeYoto(), f = await fakePlayer({ strict: true, lengths: { K7: 65, Q2: 3601 } }), file = path.join(y.root, 'codes.json');
    await writeFile(file, JSON.stringify({ buy01: codes }));
    const a = await open(y, { YOTO_CODES: file, YOTO_NO_LIVE: '', YOTO_MQTT: f.url, YOTO_PLAYER_WAIT: '700' });
    await cp(path.join(y.root, 'auth'), path.join(a.root, 'login'), { recursive: true });
    try {
      a.tell({ do: 'start' }); await a.until('cards', (m) => m.type === 'cards' && m.cards.some((c) => c.songs));
      const kept = async () => JSON.parse(await readFile(path.join(a.root, 'cards.json'), 'utf8')).buy01;
      assert.deepEqual((await kept()).songs.map((s) => s.track ?? null), right === null ? [null, null] : codes.map((c) => c[2]));
      if (right) { a.tell({ do: 'play', id: 'buy01', index: 1 }); await a.until('plays', (m) => m.type === 'log' && /Playing on/.test(m.text)); assert.equal(f.key, 'Q2'); }
      if (right === false) {
        a.tell({ do: 'play', id: 'buy01', index: 1 });
        for (let i = 0; i < 100 && (await kept()).seeded; i++) await new Promise((r) => setTimeout(r, 50));
        assert.ok(!(await kept()).seeded); assert.ok((await kept()).songs.every((s) => !/^X/.test(s.track ?? '')));
      }
    } finally { a.p.kill(); f.close(); y.server.close(); await rm(y.root, { recursive: true, force: true }); }
  }
});
