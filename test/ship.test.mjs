// REPORT-CARD >> features/shippable-app.feature
// The app for other people: a new user with nothing on the Mac yet. ENGINE=<folder> tests the copy inside a built app.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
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
    const url = y.cards[id].content.chapters[0].tracks[0].trackUrl; a.seen.length = 0; a.tell({ do: 'rename', id, url, title: 'Sleep well' });
    await a.until('renamed', (m) => m.type === 'playlist' && m.songs[0].title === 'Sleep well');
    assert.ok(!a.seen.some((m) => m.type === 'error' || /Terminal|Yoto\.command|\.\/yoto/.test(m.text ?? '')));
  } finally { a.p.kill(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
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
    } finally { a.p.kill(); f.close(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  }
});

test('a YouTube link: works with its own yt-dlp, and fetches a newer one when YouTube has changed', async () => {
  const y = await fakeYoto(), args = path.join(y.root, 'args'), dir = path.join(y.root, 'inside'), pack = path.join(y.root, 'pack');
  const works = (v) => `#!/bin/bash
if [ "$1" = --version ]; then echo ${v}; exit; fi
echo "$*" >> "${args}"; for u; do :; done; while [ "$1" != -o ]; do shift; done
f="$(dirname "$2")/New song [\${u##*=}].mp3"; ffmpeg -v error -f lavfi -i "sine=frequency=$((300 + $(printf %s "$u" | cksum | cut -d" " -f1) % 900)):duration=4" "$f"; echo "$f"
`;
  await mkdir(dir); await mkdir(pack);
  await writeFile(path.join(dir, 'version'), '2026.9.30\n');
  await writeFile(path.join(dir, 'yt-dlp_macos'), `#!/bin/bash\necho "ERROR: YouTube has changed" >&2; exit 1\n`); await chmod(path.join(dir, 'yt-dlp_macos'), 0o755);
  await writeFile(path.join(pack, 'yt-dlp_macos'), works('2026.12.12')); await chmod(path.join(pack, 'yt-dlp_macos'), 0o755);
  execFileSync('/usr/bin/ditto', ['-ck', pack, path.join(y.root, 'y.zip')]);
  const zip = await readFile(path.join(y.root, 'y.zip')), right = createHash('sha256').update(zip).digest('hex');
  try { for (const good of [false, true]) {
    let asked = 0;
    const site = createServer((q, r) => {
      if (q.url === '/latest') { asked++; r.writeHead(302, { location: 'http://x/releases/tag/2026.12.12' }); return r.end(); }
      r.end(q.url.endsWith('SHA2-256SUMS') ? `${good ? right : '0'.repeat(64)}  yt-dlp_macos.zip\n` : zip);
    });
    await new Promise((r) => site.listen(0, '127.0.0.1', r));
    const a = await open(y, { YOTO_YTDLP: path.join(dir, 'yt-dlp_macos'), YOTO_YTDLP_SITE: `http://127.0.0.1:${site.address().port}` });
    await cp(path.join(y.root, 'auth'), path.join(a.root, 'login'), { recursive: true });
    try {
      a.tell({ do: 'start' }); await a.until('ready', (m) => m.type === 'ready');
      const links = ['https://youtu.be/aaaaaaaaaaa', 'https://youtu.be/bbbbbbbbbbb'].slice(0, good ? 2 : 1);
      a.tell({ do: 'links', id: 'other', links });
      for (const l of links) {
        const m = await a.until('link', (m) => m.type === 'file' && m.file === l && m.state !== 'working');
        if (good) assert.equal(m.state, 'there', m.text); else assert.match(m.text, /YouTube has changed/); // a wrong checksum is never run
      }
      assert.equal(asked, 1);
      if (good) {
        assert.match(await readFile(args, 'utf8'), /--ignore-config --no-js-runtimes --js-runtimes node:\//);
        assert.equal(await readFile(path.join(a.root, 'yt-dlp', 'version'), 'utf8'), '2026.12.12');
      } else await assert.rejects(readFile(args));
    } finally { a.p.kill(); site.closeAllConnections(); site.close(); }
  } } finally { y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
