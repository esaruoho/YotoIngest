// REPORT-CARD >> features/yoto-app.feature
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fakePlayer } from './fake-player.mjs';
import { fakeYoto } from './fake-yoto.mjs';

test('player bar: every press shows at once and the player follows', async () => {
  const y = await fakeYoto(), f = await fakePlayer({ lengths: { '01': 65, '02': 3601 } }), seen = [];
  delete y.env.YOTO_NO_LIVE;
  const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env, YOTO_NO_LIVE: '', YOTO_MQTT: f.url, YOTO_PLAYER_WAIT: '1500' } });
  createInterface({ input: p.stdout }).on('line', (l) => seen.push({ ...JSON.parse(l), t: Date.now() }));
  const until = async (what, ok) => { for (const end = Date.now() + 9000; ;) { const m = seen.find(ok); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen.slice(-15), null, 1)}\n${f.got}`); await new Promise((r) => setTimeout(r, 10)); } };
  // Press a button; what the window shows first must be right, and at once.
  const press = async (o, first, log) => {
    // A report of how it was can already be on its way when the button is pressed.
    const was = seen.findLast((x) => x.type === 'playing'), old = (x) => was && x.status === was.status && x.index === was.index && x.card === was.card;
    seen.length = 0; const t = Date.now(); p.stdin.write(`${JSON.stringify(o)}\n`);
    const m = await until(JSON.stringify(o), (x) => x.type === 'playing' && !old(x));
    for (const [k, v] of Object.entries(first)) assert.equal(m[k] ?? null, v, `${JSON.stringify(o)} ${k}`);
    assert.ok(m.t - t < 150, `took ${m.t - t} ms`);
    await until(log, (x) => x.type === 'log' && x.text === log);
    assert.equal(seen.find((x) => x.type === 'error'), undefined);
    return seen.slice(seen.indexOf(m)).filter((x) => x.type === 'playing');
  };
  try {
    p.stdin.write('{"do":"start"}\n');
    await until('cards', (m) => m.type === 'cards' && m.cards[0].songs); await until('list', (m) => m.type === 'playing');
    const one = await press({ do: 'play', id: 'buy01', index: 1 }, { status: 'starting', index: 1, track: "It's late", position: 0 }, "Playing on Test player: It's late");
    assert.ok(one.every((m) => m.index === 1)); // never another song in between
    await press({ do: 'pause' }, { status: 'paused', index: 1 }, 'Paused.');
    // Paused: the whole card must still start, from its first song.
    const all = await press({ do: 'play', id: 'buy01' }, { status: 'starting', index: 0, track: 'Rock & Roll', position: 0 }, 'Playing on Test player: Rock & Roll');
    assert.ok(all.every((m) => m.index === 0)); assert.equal(f.key, '01');
    await press({ do: 'pause' }, { status: 'paused' }, 'Paused.');
    await press({ do: 'resume' }, { status: 'playing' }, 'Playing.');
    await press({ do: 'skip', by: 1 }, { status: 'starting', index: 1 }, "Playing on Test player: It's late");
    await press({ do: 'play', id: 'buy01', index: 1, seconds: 1000 }, { status: 'starting', position: 1000 }, "Playing on Test player: It's late");
    assert.ok(f.position >= 1000);
    await press({ do: 'stop' }, { card: null }, 'Stopped Test player.');
    assert.equal(f.card, null); assert.equal(f.links, 1); // everything over one connection
  } finally { p.stdin.end(); p.kill(); f.close(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('a new song: the app says to put the card in, never plays song 1 instead, and notices when the player has it', async () => {
  const y = await fakeYoto(), f = await fakePlayer({ lists: { other: [60, 90] } }), seen = [];
  const song = (n, i, d) => ({ key: `0${i}`, title: n, duration: d, tracks: [{ key: '01', title: n, trackUrl: `yoto:#${n}`, duration: d }] });
  const chapters = y.cards.other.content.chapters = [song('One', 1, 60), song('Two', 2, 90)];
  delete y.env.YOTO_NO_LIVE;
  const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env, YOTO_NO_LIVE: '', YOTO_MQTT: f.url, YOTO_PLAYER_WAIT: '1500' } });
  createInterface({ input: p.stdout }).on('line', (l) => seen.push(JSON.parse(l)));
  const until = async (what, ok) => { for (const end = Date.now() + 9000; ;) { const m = seen.find(ok); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen.slice(-12), null, 1)}\n${f.got}`); await new Promise((r) => setTimeout(r, 10)); } };
  const ask = async (o, what, ok) => { seen.length = 0; p.stdin.write(`${JSON.stringify(o)}\n`); return until(what, ok); };
  const list = (m) => m.type === 'playlist' && m.id === 'other';
  try {
    p.stdin.write('{"do":"start"}\n'); await until('player', (m) => m.type === 'playing');
    assert.equal((await ask({ do: 'playlist', id: 'other' }, 'list', list)).fresh, 0);
    // Songs on an own playlist are told apart by chapter.
    await ask({ do: 'play', id: 'other', index: 1 }, 'song 2', (m) => m.type === 'log' && m.text === 'Playing on Test player: Two');
    await until('song 2 shown', (m) => m.type === 'playing' && m.position > 5); assert.ok(seen.filter((m) => m.type === 'playing').every((m) => m.index === 1));
    chapters.push(song('Three', 3, 75));
    assert.equal((await ask({ do: 'playlist', id: 'other' }, 'list', list)).fresh, 1);
    for (const from of ['playing', 'stopped']) { // the player still has two songs
      const e = await ask({ do: 'play', id: 'other', index: 2 }, `told what to do, ${from}`, (m) => m.type === 'error');
      assert.match(e.text, /does not have Three yet\. Put the Other list card in/);
      assert.equal(f.card, null); assert.ok(!seen.some((m) => m.type === 'playing' && m.index === 0) && !seen.some((m) => m.type === 'log' && /^Playing/.test(m.text)));
    }
    f.act('card/start', { uri: 'https://yoto.io/other', chapterKey: '01', trackKey: '01' }); // an old song proves nothing
    seen.length = 0; await until('song 1', (m) => m.type === 'playing' && m.position > 10); assert.ok(!seen.some((m) => m.type === 'loaded'));
    f.lists.other.push(75); // the card went in
    await ask({ do: 'play', id: 'other', index: 2 }, 'song 3', (m) => m.type === 'log' && m.text === 'Playing on Test player: Three');
    assert.equal((await until('noticed', (m) => m.type === 'loaded')).fresh, 0);
    assert.equal((await ask({ do: 'playlist', id: 'other' }, 'list', list)).fresh, 0);
    chapters.push(song('Four', 4, 80)); assert.equal((await ask({ do: 'playlist', id: 'other' }, 'list', list)).fresh, 1);
    assert.equal((await ask({ do: 'loaded', id: 'other' }, 'Done', (m) => m.type === 'loaded')).fresh, 0);
  } finally { p.stdin.end(); p.kill(); f.close(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('opened without internet: the app finds the player once the internet is back', async () => {
  const y = await fakeYoto(), f = await fakePlayer({ lengths: { '01': 65, '02': 3601 } }), logs = [];
  delete y.env.YOTO_NO_LIVE; y.down = true;
  const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env, YOTO_NO_LIVE: '', YOTO_MQTT: f.url, YOTO_RETRY_MS: '200' } });
  createInterface({ input: p.stdout }).on('line', (l) => logs.push(l));
  const until = async (what, ok) => { for (const end = Date.now() + 9000; !ok();) { if (Date.now() > end) assert.fail(`${what}\n${logs.slice(-15).join('\n')}`); await new Promise((r) => setTimeout(r, 20)); } };
  try {
    p.stdin.write('{"do":"start"}\n');
    await until('several tries', () => y.missed >= 5);
    assert.equal(f.links, 0);
    y.down = false;
    await until('listening', () => f.links === 1);
    await until('player shown', () => logs.some((l) => l.includes('"type":"playing"')));
  } finally { p.stdin.end(); p.kill(); f.close(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
