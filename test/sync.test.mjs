// Runs the real sync code against a fake local Yoto server. Never contacts Yoto.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

let root, folder, server, sync, audio, card, uploads = 0, refreshes = 0, posts = 0, mine = ['abcde'], puts = 0, held = new Set();
const quiet = { log: () => {} };
const jwt = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.x`;
const tone = (name, sec, vol) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
  `sine=frequency=440:duration=${sec}`, '-af', `volume=${vol}dB`, path.join(folder, name)]);

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'yoto-test-'));
  folder = path.join(root, 'songs'); await mkdir(folder);
  const old = (title, duration) => ({ key: title, title, display: { icon16x16: `icon-${title}` },
    tracks: [{ key: '1', title, trackUrl: `yoto:#old-${title}`, duration, type: 'audio', format: 'mp3' }] });
  card = { cardId: 'abcde', title: 'Test', metadata: { cover: { imageL: 'cover' } },
    content: { config: { resumeTimeout: 5 }, chapters: [old('My name A', 4), old('Stranger', 99)] } };
  server = createServer(async (req, res) => {
    let body = Buffer.alloc(0); for await (const c of req) body = Buffer.concat([body, c]);
    const send = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/oauth/token') { refreshes++; return send({ access_token: jwt(Date.now() / 1000 + 3600), refresh_token: 'r2' }); }
    const sha = req.url.match(/uploadUrl\?sha256=([0-9a-f]{64})&filename=/)?.[1];
    if (sha) { uploads++; const known = held.has(sha); held.add(sha); return send({ upload: { uploadId: `u${uploads}`, uploadUrl: known ? null : `${process.env.YOTO_API}/put` } }); }
    if (req.url === '/put') { puts++; return send({}); }
    const t = req.url.match(/upload\/(u\d+)\/transcoded\?loudnorm=false/);
    if (t) return send({ transcode: { transcodedSha256: `sha-${t[1]}`, transcodedInfo: { duration: 4, fileSize: 10, format: 'opus', channels: 'mono' } } });
    if (req.method === 'POST' && req.url === '/content') { posts++; card = JSON.parse(body); return send({ card }); }
    if (req.url === '/content/mine') return send({ cards: mine.map((cardId) => ({ cardId })) });
    if (req.url === '/content/twin1') return send({ card: { ...card, cardId: 'twin1' } });
    if (req.url === '/content/abcde') return send({ card });
    send({}, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { YOTO_API: base, YOTO_LOGIN: base, YOTO_AUTH_DIR: path.join(root, 'auth'), YOTO_ROOT: root });
  await mkdir(path.join(root, 'auth'));
  await writeFile(path.join(root, 'auth', 'auth.json'), JSON.stringify({ clientId: 'c', access: jwt(1), refresh: 'r1' }));
  await writeFile(path.join(root, 'config.json'), JSON.stringify({ folder, targetLufs: -16, lowestTargetLufs: -20 }));
  await writeFile(path.join(root, 'state.json'), JSON.stringify({ cardId: 'abcde', measured: {}, uploads: {}, songs: {} }));
  sync = await import('../sync.mjs'); audio = await import('../audio.mjs');
  tone('01-a.wav', 4, 0); tone('02-b.wav', 7, 12);
});
after(async () => { server.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('levelling: a song that fits gets one fixed gain, others are evened just enough for Yoto to leave them alone', async () => {
  const { level, plainForYoto } = await import('../level.mjs');
  const make = (name, af) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=40:c=pink:a=0.4:seed=3', '-af', `${af},volume=-6dB`, '-ar', '44100', path.join(root, name)]);
  make('calm.wav', "volume='if(lt(mod(t,8),4),1,0.7)':eval=frame"); make('wide.wav', "volume='if(lt(mod(t,20),10),1,0.36)':eval=frame"); make('extreme.wav', "volume='if(lt(mod(t,20),10),1,0.15)':eval=frame");
  make('spiky.wav', "volume='if(lt(mod(t,2),0.01),6,0.5)':eval=frame");
  const got = await Promise.all(['calm', 'wide', 'spiky', 'extreme'].map(async (n) => {
    const f = path.join(root, `${n}.wav`), known = {}, m = { ...(await audio.measure(f)), ...(await audio.probe(f)) };
    const r = await level(f, n.padEnd(16, '0'), m, -16, path.join(root, 'lv'), known);
    return { ...r, again: await level(f, n.padEnd(16, '0'), m, -16, path.join(root, 'lv'), known) };
  }));
  const extreme = got.pop(); // too wide to even out gently: right volume, but marked
  assert.ok(!extreme.plain && Math.abs(extreme.after.lufs + 16) <= 0.5 && extreme.after.peak <= -1, JSON.stringify(extreme));
  assert.deepEqual(got.map((r) => r.evened), [false, true, true]);
  for (const r of got) { assert.ok(plainForYoto(r.after) && r.plain, JSON.stringify(r)); assert.ok(Math.abs(r.after.lufs + 16) <= 0.3, JSON.stringify(r)); assert.equal(r.again.key, r.key); }
});
test('dry run changes nothing', async () => {
  await sync.sync({ dryRun: true, ...quiet });
  assert.equal(uploads + posts, 0);
});
test('refuses to drop songs it does not know', async () => {
  await assert.rejects(sync.sync(quiet), /not in the folder/);
  assert.equal(uploads + posts, 0);
});
test('updates same card, keeps title/icon/cover/config, backs up first', async () => {
  const r = await sync.sync({ replace: true, ...quiet });
  assert.ok(r.changed); assert.equal(card.cardId, 'abcde');
  assert.deepEqual(card.content.chapters.map((c) => c.title), ['My name A', 'b']);
  assert.equal(card.content.chapters[0].display.icon16x16, 'icon-My name A');
  assert.equal(card.metadata.cover.imageL, 'cover'); assert.equal(card.content.config.resumeTimeout, 5);
  assert.equal((await readdir(path.join(root, 'backups'))).length, 1);
  for (const s of r.songs) assert.ok(Math.abs(s.after.lufs + 16) < 0.5 && s.after.peak <= -1);
});
test('a file Yoto already holds is not sent again', async () => {
  const api = await import('../api.mjs');
  const before = [puts, uploads];
  const f = path.join(folder, '01-a.wav');
  await api.uploadAudio(f); await api.uploadAudio(f);
  assert.equal(puts, before[0] + 1);
  uploads = before[1];
});
test('second run uploads and writes nothing', async () => {
  const r = await sync.sync(quiet);
  assert.equal(r.changed, false); assert.equal(uploads, 2); assert.equal(posts, 1);
});
test('finds the playlist by its songs, but not when two look alike', async () => {
  for (const c of card.content.chapters) c.tracks[0].duration = c.title === 'b' ? 7 : 4;
  assert.equal(await sync.findPlaylist(), 'abcde');
  mine = ['abcde', 'twin1'];
  assert.equal(await sync.findPlaylist(), null);
});
test('adding and deleting folder songs needs no flag', async () => {
  tone('03-c.wav', 5, 3); await sync.sync(quiet);
  assert.equal(uploads, 3); assert.equal(card.content.chapters.length, 3);
  await rm(path.join(folder, '02-b.wav')); await sync.sync(quiet);
  assert.deepEqual(card.content.chapters.map((c) => c.title), ['My name A', 'c']); assert.equal(uploads, 3);
});
test('empty folder never empties the card', async () => {
  for (const f of await readdir(folder)) await rm(path.join(folder, f));
  await assert.rejects(sync.sync(quiet), /No songs/);
  assert.equal(card.content.chapters.length, 2);
});
test('expired login refreshed once', () => assert.equal(refreshes, 1));
test('login without a refresh token counts until it expires', async () => {
  const api = await import('../api.mjs');
  const file = path.join(root, 'auth', 'auth.json');
  const live = { clientId: 'c', access: jwt(Date.now() / 1000 + 3600) };
  await writeFile(file, JSON.stringify({ ...live, scopes: 'user:content:manage' }));
  assert.equal(await api.loggedIn(), false, 'old permissions mean a new login');
  await writeFile(file, JSON.stringify({ ...live, scopes: 'user:content:manage user:content:view family:library:view' }));
  assert.equal(await api.loggedIn(), true);
  await writeFile(file, JSON.stringify({ clientId: 'c', access: jwt(1) }));
  assert.equal(await api.loggedIn(), false);
  await assert.rejects(api.token(), /expired/);
});
