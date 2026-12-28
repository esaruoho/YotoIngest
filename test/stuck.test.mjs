// REPORT-CARD >> features/yoto-app.feature
// One bad thing must never keep the other songs from the card. All four were real faults until 2026-12-27.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fakePlayer } from './fake-player.mjs';
import { fakeYoto } from './fake-yoto.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const synced = (m) => m.type === 'log' && /(updated and checked|up to date)/.test(m.text);
const ended = (m) => m.type === 'file' && ['failed', 'there', 'already'].includes(m.state);
async function app(body, f) {
  const y = await fakeYoto(), seen = [];
  const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env,
    ...(f && { YOTO_NO_LIVE: '', YOTO_MQTT: f.url }), YOTO_MOVE_WAIT: '300', YOTO_SYNC_RETRY: '1000', YOTO_LOOK_MS: '1500', YOTO_ANSWER_MS: '1200' } });
  createInterface({ input: p.stdout }).on('line', (l) => seen.push(JSON.parse(l)));
  const until = async (what, ok) => { for (const end = Date.now() + 25_000; ; await sleep(30)) { const m = seen.find(ok); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen.slice(-10), null, 1)}`); } };
  const say = (o) => { seen.length = 0; p.stdin.write(`${JSON.stringify(o)}\n`); };
  const song = (name, hz) => { const to = path.join(y.drop, name); y.tone(to, 5, hz); return to; };
  try { say({ do: 'start' }); await until('first update', synced); await body({ y, seen, until, say, song, names: () => y.cards.abcde.content.chapters.map((c) => `${c.key} ${c.title}`) }); }
  finally { p.stdin.end(); p.kill(); f?.close(); y.server.close(); y.server.closeAllConnections(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}

test('a damaged file never stops the songs after it', { concurrency: true }, () => app(async ({ y, until, say, song, names }) => {
  const bad = path.join(y.drop, 'Broken.mp3'); await writeFile(bad, 'not a song');
  say({ do: 'add', id: 'abcde', files: [bad] });
  assert.match((await until('refused', ended)).text, /damaged/);
  assert.ok(!(await readdir(y.folder)).includes('Broken.mp3'));
  await writeFile(path.join(y.folder, 'Also broken.mp3'), 'not a song'); // put straight into the folder
  say({ do: 'add', id: 'abcde', files: [song('Good.wav', 600)] });
  assert.equal((await until('good song', ended)).state, 'there'); assert.deepEqual(names(), ['01 First', '02 Good']);
  await until('said so', (m) => m.type === 'log' && /Left out.*Also broken\.mp3/.test(m.text));
  await writeFile(path.join(y.folder, 'Good.wav'), 'now damaged'); // already on Yoto: it stays there
  await until('stopped', (m) => m.type === 'error' && m.text.startsWith('Good.wav')); assert.deepEqual(names(), ['01 First', '02 Good']);
}));

test('a song added on the phone stays, in its place', { concurrency: true }, () => app(async ({ y, until, say, song, names }) => {
  y.cards.abcde.content.chapters.push({ key: '02', title: 'Phone', duration: 5, tracks: [{ key: '01', title: 'Phone', trackUrl: 'yoto:#phone', duration: 5 }] });
  say({ do: 'add', id: 'abcde', files: [song('Good.wav', 600)] }); // as long as the one from the phone
  assert.equal((await until('good song', ended)).state, 'there'); assert.deepEqual(names(), ['01 First', '02 Phone', '03 Good']);
  const u = y.cards.abcde.content.chapters.map((c) => c.tracks[0].trackUrl);
  say({ do: 'order', id: 'abcde', urls: [u[1], u[2], u[0]] }); await until('moved', synced); assert.deepEqual(names(), ['01 Phone', '02 Good', '03 First']);
  say({ do: 'rename', id: 'abcde', url: 'yoto:#phone', title: 'New name' }); await until('renamed', synced); assert.deepEqual(names(), ['01 New name', '02 Good', '03 First']);
  say({ do: 'add', id: 'abcde', files: [song('Last.wav', 800)] }); await until('last', ended); assert.deepEqual(names(), ['01 New name', '02 Good', '03 First', '04 Last']);
}));

test('an update that failed is tried again without help', { concurrency: true }, () => app(async ({ y, seen, until, song, names }) => {
  await sleep(6000); const card = y.cards.abcde; delete y.cards.abcde; seen.length = 0; // Yoto cannot be reached
  y.tone(path.join(y.folder, 'New.wav'), 5, 700); await until('failed', (m) => m.type === 'error');
  await sleep(2500); assert.equal(seen.filter((m) => m.type === 'error').length, 1); // said once
  y.cards.abcde = card; await until('sent later', synced); assert.deepEqual(names(), ['01 First', '02 New']);
}));

test('a player that is switched off stops showing a song', { concurrency: true }, async () => {
  const f = await fakePlayer({ lists: { other: [60] } });
  await app(async ({ y, seen, until }) => {
    f.act('card/start', { uri: 'https://yoto.io/other', chapterKey: '01', trackKey: '01' });
    await until('playing', (m) => m.type === 'playing' && m.status === 'playing');
    seen.length = 0; y.online = false; await sleep(3500); assert.ok(!seen.some((m) => m.type === 'playing' && !m.card)); // still reporting: believe the player
    f.status = 'stopped'; seen.length = 0; // now silent
    await until('nothing playing', (m) => m.type === 'playing' && !m.card); await until('off', (m) => m.type === 'players' && !m.players[0].online);
  }, f);
});

test('Yoto that never answers does not hold up the next song', { concurrency: true }, () => app(async ({ y, seen, until, song, say, names }) => {
  let n = 0; y.silent = (r) => r.method === 'GET' && r.url === '/content/other' && ++n === 1; // one lost answer: nobody notices
  say({ do: 'add', id: 'other', files: [song('Once.wav', 600)] });
  assert.equal((await until('after one lost answer', ended)).state, 'there'); assert.ok(n >= 2); assert.ok(!seen.some((m) => m.type === 'error'));
  y.silent = (r) => r.url === '/content/other'; const lost = song('Lost.wav', 700);
  say({ do: 'add', id: 'other', files: [lost] });
  const m = await until('gives up', ended); assert.equal(m.state, 'failed'); assert.match(m.text, /did not answer/);
  say({ do: 'add', id: 'abcde', files: [song('Next.wav', 800)] });
  assert.equal((await until('the next song', ended)).state, 'there'); assert.deepEqual(names(), ['01 First', '02 Next']);
}));

test('a song that never finishes converting is given up', { concurrency: true }, async () => {
  const y = await fakeYoto(), slow = path.join(y.root, 'ffprobe'), t = Date.now();
  try {
    await writeFile(slow, '#!/bin/bash\nexec sleep 30\n', { mode: 0o755 });
    const code = `import { probe } from ${JSON.stringify(path.resolve(import.meta.dirname, '../audio.mjs'))}; await probe('x').catch((e) => console.log(e.message));`;
    const said = await new Promise((r) => { let o = ''; const p = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, PATH: `${y.root}:${process.env.PATH}`, YOTO_SOUND_MS: '500' } }); p.stdout.on('data', (d) => { o += d; }); p.on('close', () => r(o)); });
    assert.match(said, /took too long/); assert.ok(Date.now() - t < 10_000);
  } finally { y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
