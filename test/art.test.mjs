// Runs the real art code against a fake local Yoto server. Never contacts Yoto.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const DEFAULT = 'yoto:#aUm9i3ex3qqAMYBv-i-O-pYMKuMJGICtR3Vhf289u2Q';
let root, server, art, card, allowed = false, bodies = [];
const song = (n, icon) => ({ key: n, title: n, display: { icon16x16: icon },
  tracks: [{ key: '01', title: n, trackUrl: `yoto:#${n}`, display: { icon16x16: icon } }] });
before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'yoto-art-'));
  for (const d of ['auth', 'art/icons']) await mkdir(path.join(root, d), { recursive: true });
  card = { cardId: 'abcde', title: 'Test', metadata: { cover: { imageL: 'bee' }, media: { duration: 9 } },
    content: { config: { x: 1 }, chapters: [song('a', DEFAULT), song('own', 'yoto:#mine'), song('new', DEFAULT)] } };
  server = createServer(async (req, res) => {
    let b = Buffer.alloc(0); for await (const c of req) b = Buffer.concat([b, c]);
    const send = (o, code = 200) => { res.writeHead(code); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/media/displayIcons/')) { if (!allowed) return send({}, 403); bodies.push(b.toString()); return send({ displayIcon: { mediaId: 'I1' } }); }
    if (req.url.startsWith('/media/coverImage/')) { bodies.push(b.toString()); return send({ coverImage: { mediaUrl: 'newcover' } }); }
    if (req.method === 'POST' && req.url === '/content') card = JSON.parse(b);
    send({ card });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { YOTO_API: base, YOTO_LOGIN: base, YOTO_AUTH_DIR: path.join(root, 'auth'), YOTO_ROOT: root });
  const w = (f, s) => writeFile(path.join(root, f), typeof s === 'string' ? s : JSON.stringify(s));
  await w('auth/auth.json', { access: `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url')}.x` });
  await w('state.json', { cardId: 'abcde', measured: {}, uploads: {}, songs: { ['й.mp3'.normalize('NFD')]: 'yoto:#a', 'own.mp3': 'yoto:#own', 'new.mp3': 'yoto:#new' } });
  await w('art/songs.json', { ['й.mp3'.normalize('NFC')]: 'sun', 'own.mp3': 'sun' });
  await w('art/icons/sun.png', 'ICON'); await w('art/cover.png', 'COVER');
  art = await import('../art.mjs');
});
after(async () => { server.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
const icons = () => card.content.chapters.map((c) => [c.display.icon16x16, c.tracks[0].display.icon16x16]);

test('without the icon permission: cover is set, song pictures stay', async () => {
  const lines = [];
  await art.applyArt({ log: (l) => lines.push(l) });
  assert.equal(card.metadata.cover.imageL, 'newcover');
  assert.equal(icons()[0][0], DEFAULT);
  assert.match(lines.join('\n'), /user:icons:manage/);
});
test('with it: default icons change, own icons, songs and settings stay, backups are made', async () => {
  allowed = true; bodies = [];
  const r = await art.applyArt({ log: () => {} });
  assert.equal(r.icons, 1);
  assert.deepEqual(bodies, ['ICON', 'COVER']);
  assert.deepEqual(icons(), [['yoto:#I1', 'yoto:#I1'], ['yoto:#mine', 'yoto:#mine'], [DEFAULT, DEFAULT]]);
  assert.deepEqual(card.content.chapters.map((c) => c.tracks[0].trackUrl), ['yoto:#a', 'yoto:#own', 'yoto:#new']);
  assert.equal(card.content.config.x, 1); assert.equal(card.metadata.media.duration, 9);
  assert.equal((await readdir(path.join(root, 'backups'))).length, 2);
});
