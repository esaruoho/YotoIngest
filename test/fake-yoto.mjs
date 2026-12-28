// A pretend Yoto account with two playlists and a player. Used by the app test, and by hand:
//   node test/fake-yoto.mjs   prints the settings to start the app against it.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';

export async function fakeYoto() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'yoto-app-'));
  const folder = path.join(root, 'songs'), drop = path.join(root, 'drop');
  for (const d of [folder, drop, path.join(root, 'auth')]) await mkdir(d);
  const tone = (file, sec, hz = 440) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${sec}`, file]);
  const own = (n) => ({ key: '01', title: n, duration: 60, fileSize: 9, tracks: [{ key: '01', title: n, trackUrl: `yoto:#${n}`, duration: 60, fileSize: 9 }] });
  const li = (t, d) => `<li class="Tracklist_item__x"><img src="https://pics/${d}" alt=""/><span class="Tracklist_trackTitle__x p">${t}</span><span class="Tracklist_duration__x">${d}</span></li>`;
  const bought = (cardId, title, slug, cover, more) => ({ cardId, reason: 'instant-access-add', shareType: 'yoto', card: { cardId, title, slug, content: { cover: { imageL: `https://c/${cover}` } }, metadata: { author: 'A' } }, ...more });
  const y = { online: true, pages: [], library: [bought('buy01', "Let's Go", 'lets', 'COVER1'), bought('buy02', 'Other cover', 'wrong', 'COVER2'),
    bought('free1', 'Radio', 'radio', 'COVER3', { reason: 'free-content-add' }), bought('abcde', 'Folder list', null, 'x', { reason: 'physical-add', shareType: 'myo' })],
    shop: { 'lets-go-digital': `COVER1<ol>${li('Rock &amp; Roll', '1:05')}${li('It&#x27;s late', '1:00:01')}</ol>`, wrong: `COVER9<ol>${li('Not this', '1:00')}</ol>` }, root, folder, drop, tone, puts: [], cards: {
    abcde: { cardId: 'abcde', title: 'Folder list', metadata: {}, content: { chapters: [] } },
    other: { cardId: 'other', title: 'Other list', metadata: { note: 'keep' }, content: { config: { x: 1 }, chapters: [own('Old song')] } } },
    config: { maxVolumeLimit: '16', nightMaxVolumeLimit: '16', dayTime: '07:30', nightTime: '22:30', headphonesVolumeLimited: true,
      shutdownTimeout: '3600', clockFace: 'digital-sun', nightDisplayBrightness: '20', dayShortcutList: ['abcde'], nightShortcutList: ['zzzzz'] } };
  const server = createServer(async (req, res) => {
    let b = Buffer.alloc(0); for await (const c of req) b = Buffer.concat([b, c]);
    const send = (o, code = 200) => { res.writeHead(code); res.end(JSON.stringify(o)); };
    if (y.silent?.(req)) return; // never answers
    const sha = req.url.match(/uploadUrl\?sha256=(\w+)/)?.[1];
    if (sha) return send({ upload: { uploadId: sha, uploadUrl: `${y.base}/put` } });
    if (req.url === '/put') return send({});
    const t = req.url.match(/upload\/(\w+)\/transcoded/)?.[1];
    if (t) return send({ transcode: { transcodedSha256: t, transcodedInfo: { duration: 5, fileSize: 10 } } });
    if (req.url.startsWith('/media/displayIcons/')) return send({ displayIcon: { mediaId: 'pic' } });
    if (req.url === '/card/family/library') return send({ cards: y.library });
    if (req.url.startsWith('/products/')) { y.pages.push(req.url); const page = y.shop[req.url.slice(10)]; res.writeHead(page ? 200 : 404); return res.end(page ?? ''); }
    if (req.url === '/content/mine') return send({ cards: Object.values(y.cards) });
    if (req.url === '/content') { const c = JSON.parse(b); c.cardId ??= `new${Object.keys(y.cards).length}`; y.saves = (y.saves ?? 0) + 1; y.cards[c.cardId] = c; return send({ card: c }); }
    if (y.down && req.url === '/device-v2/devices/mine') { y.missed = (y.missed ?? 0) + 1; return res.destroy(); } // no internet
    if (req.method === 'DELETE') { const id = req.url.split('/').pop(); if (!y.cards[id]) return send({}, 404); delete y.cards[id]; return send({ status: 'ok' }); }
    if (req.url === '/device-v2/devices/mine') return send({ devices: [{ deviceId: 'p1', name: 'Test player', online: y.online, deviceType: 'miniv4' }] });
    if (req.url === '/device-v2/p1/config') {
      if (req.method === 'PUT') { const put = JSON.parse(b); y.puts.push(put); y.config = put.config; return send({ status: 'ok' }); }
      return send({ device: { fwVersion: 'v1', config: y.config } });
    }
    if (req.url === '/sound') { res.writeHead(200); return res.end(y.sound); }
    const play = y.cards[req.url.match(/^\/content\/(\w+)\?playable=true/)?.[1]];
    if (play) { const card = structuredClone(play); for (const c of card.content.chapters) for (const t of c.tracks) t.trackUrl = `${y.base}/sound`; return send({ card }); }
    const card = y.cards[req.url.match(/^\/content\/(\w+)$/)?.[1]];
    card ? send({ card }) : send({}, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  y.server = server; y.base = `http://127.0.0.1:${server.address().port}`;
  const w = (f, o) => writeFile(path.join(root, f), JSON.stringify(o));
  await w('auth/auth.json', { clientId: 'c', scopes: 'test', refresh: 'r', access: `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 36000 })).toString('base64url')}.x` });
  await w('config.json', { folder, targetLufs: -16, lowestTargetLufs: -20, titles: { aaaaaaaaaaa: 'Short title' } });
  await mkdir(path.join(root, 'art/icons'), { recursive: true });
  await w('art/songs.json', { aaaaaaaaaaa: 'sun' }); await w('art/icons/sun.png', 'x');
  await w('state.json', { cardId: 'abcde', measured: {}, uploads: {}, songs: {} });
  tone(path.join(folder, '01 First.wav'), 4);
  y.env = { YOTO_API: y.base, YOTO_SHOP: y.base, YOTO_LOGIN: y.base, YOTO_ROOT: root, YOTO_AUTH_DIR: path.join(root, 'auth'), YOTO_SCOPES: 'test', YOTO_QUIET: '1', YOTO_TRASH: '/bin/rm', YOTO_NO_LIVE: '1' };
  return y;
}
if (process.argv[1] === import.meta.filename) {
  const y = await fakeYoto();
  y.tone(path.join(y.drop, 'Dropped song.wav'), 5, 600);
  console.log(Object.entries(y.env).map(([k, v]) => `${k}='${v}'`).join(' '));
}
