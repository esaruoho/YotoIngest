// Starts the real "yoto watch", then adds and deletes a song while it runs. Fake local Yoto server.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('a song added or deleted while watching reaches the playlist by itself', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'yoto-watch-'));
  const folder = path.join(root, 'songs'); await mkdir(folder); await mkdir(path.join(root, 'auth'));
  const tone = (n, sec) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=duration=${sec}`, path.join(folder, n)]);
  let card = { cardId: 'abcde', title: 'Test', content: { chapters: [] } }, n = 0, out = '';
  const server = createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += req.url === '/content' ? c : '';
    const send = (o, code = 200) => { res.writeHead(code); res.end(JSON.stringify(o)); };
    if (req.url.includes('/uploadUrl?sha256=')) return send({ upload: { uploadId: `u${++n}`, uploadUrl: `${base}/put` } });
    if (req.url === '/put') return send({});
    const t = req.url.match(/upload\/(u\d+)\//);
    if (t) return send({ transcode: { transcodedSha256: t[1], transcodedInfo: {} } });
    if (req.method === 'POST' && req.url === '/content') { card = JSON.parse(b); return send({ card }); }
    if (req.url === '/content/abcde') return send({ card });
    send({}, 403);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const access = `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url')}.x`;
  await writeFile(path.join(root, 'auth/auth.json'), JSON.stringify({ clientId: 'c', access }));
  await writeFile(path.join(root, 'config.json'), JSON.stringify({ folder, targetLufs: -16, lowestTargetLufs: -20 }));
  await writeFile(path.join(root, 'state.json'), JSON.stringify({ cardId: 'abcde', measured: {}, uploads: {}, songs: {} }));
  tone('01-first.wav', 3);
  const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'watch'], { env: { ...process.env,
    YOTO_API: base, YOTO_LOGIN: base, YOTO_ROOT: root, YOTO_AUTH_DIR: path.join(root, 'auth'), YOTO_QUIET: '1' } });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const until = async (count) => {
    const end = Date.now() + 25_000;
    while (card.content.chapters.length !== count) {
      if (Date.now() > end) assert.fail(`expected ${count} songs\n${out}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  try {
    await until(1);
    tone('02-second.wav', 5); await until(2);
    await new Promise((r) => setTimeout(r, 500));
    await rm(path.join(folder, '02-second.wav')); await until(1);
    await new Promise((r) => setTimeout(r, 500));
    assert.match(out, /\+ second/); assert.match(out, /- second/); assert.ok(!out.includes('Shared target'));
    console.log(out);
  } finally { p.kill(); server.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
