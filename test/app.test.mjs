// Drives the app's engine exactly as the Mac app does, against a pretend Yoto account.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { songAt, startOrder } from '../cards.mjs';
import { videoId } from '../youtube.mjs';
import { fakeYoto } from './fake-yoto.mjs';

test('YouTube links: one video is recognised, anything else is refused', () => {
  const id = 'dQw4w9WgXcQ';
  for (const l of [`https://www.youtube.com/watch?v=${id}&list=PL1&t=3s`, `https://youtu.be/${id}?si=x`, `https://music.youtube.com/watch?v=${id}`, `https://youtube.com/shorts/${id}`])
    assert.equal(videoId(l), id);
  for (const l of ['https://www.youtube.com/playlist?list=PL1', `https://evil.com/watch?v=${id}`, `file:///watch?v=${id}`, '--exec=x', ''])
    assert.equal(videoId(l), null);
});

test('starting a song, and knowing which one plays', () => {
  const card = { songs: [{ title: 'a', seconds: 231 }, { title: 'b', seconds: 200 }, { title: 'c', seconds: 200 }] };
  assert.deepEqual(startOrder('x', card, 1), { uri: 'https://yoto.io/x', chapterKey: '02', trackKey: '02', secondsIn: 0 });
  assert.deepEqual(startOrder('x', card), { uri: 'https://yoto.io/x' });
  assert.deepEqual([{ trackKey: '02' }, { trackKey: '09' }, {}, { trackKey: 'T38', trackLength: 231 }, { trackKey: 'T1', trackLength: 200 }].map((e) => songAt(e, card)), [1, null, null, 0, null]);
  const odd = { odd: true, songs: [{ title: 'a', seconds: 231, chapter: 'T38', track: 'T38' }, { title: 'b', seconds: 200 }] };
  assert.equal(startOrder('x', odd, 0).trackKey, 'T38');
  assert.equal(startOrder('x', odd, 1), null); // has to be found first
});

test('a card teaches its own numbers as it plays', async () => {
  const y = await fakeYoto(); y.server.close();
  await writeFile(path.join(y.root, 'cards.json'), JSON.stringify({ c: { songs: [{ title: 'a', seconds: 231 }, { title: 'b', seconds: 200 }] } }));
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const { learn, cardOrder } = await import(${JSON.stringify(path.resolve(import.meta.dirname, '../cards.mjs'))});
    const r = [];
    for (const e of [{ trackKey: '01' }, { trackKey: 'T38' }, { trackKey: 'T38', trackLength: 231 }, { trackKey: 'T38', trackLength: 231 }]) r.push(await learn({ cardId: 'c', chapterKey: e.trackKey, ...e }));
    console.log(JSON.stringify([r, (await cardOrder('c', 0)).trackKey]));`], { env: { ...process.env, ...y.env } });
  assert.deepEqual(JSON.parse(out), [[false, true, true, false], 'T38']);
  await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('finding songs with unguessable codes, on a player that behaves like a Mini 4', async () => {
  const y = await fakeYoto(); y.server.close();
  const secs = [231, 242, 247, 200, 200], codes = ['T38', 'T36', 'x9', 'T1', 'T40'];
  await writeFile(path.join(y.root, 'cards.json'), JSON.stringify({ c: { songs: secs.map((seconds, i) => ({ title: `s${i}`, seconds })) } }));
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `const { findSong } = await import(${JSON.stringify(path.resolve(import.meta.dirname, '../find.mjs'))});
    const secs = ${JSON.stringify(secs)}, codes = ${JSON.stringify(codes)}, ws = new Set(); let starts = 0;
    const say = (i, position, length = secs[i], sure = true) => { for (const w of [...ws]) { const e = { card: 'c', status: 'playing', key: codes[i], chapter: codes[i], position, length, sure }; if (w.ok(e)) { ws.delete(w); w.r(e); } } };
    const next = (ok, ms) => new Promise((r) => { const w = { ok, r }; ws.add(w); setTimeout(() => { ws.delete(w); r(null); }, 300); });
    const start = async (o) => { starts++;
      const i = Math.max(0, codes.indexOf(o.trackKey)); let s = o.secondsIn ?? 0;
      say((i + 1) % 5, 3, secs[0], false); // a late report about something else
      if (s > secs[i] - 12) s = 0;
      say(i, s + 5); if (s) { say(i, secs[i]); say(i + 1, secs[i], secs[i], false); } };
    const done = await findSong('c', 4, { start, next });
    let stop = 0; const { stored } = await import(${JSON.stringify(path.resolve(import.meta.dirname, '../cards.mjs'))});
    console.log(JSON.stringify([done, starts, (await stored('c')).songs.map((s) => s.track), await findSong('c', 4, { start, next, go: () => false })]));`], { env: { ...process.env, ...y.env } });
  assert.deepEqual(JSON.parse(out), [true, 5, codes, true]);
  await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('app engine: dropped files, both kinds of playlist, volume, single watcher', async () => {
  const y = await fakeYoto(), seen = [];
  // Stands in for yt-dlp: writes a tone where it is told to, or fails.
  const ytdlp = path.join(y.root, 'ytdlp'), wav = path.join(y.root, 'yt.mp3');
  y.tone(wav, 5, 900);
  await writeFile(ytdlp, `#!/bin/bash
case "$*" in *BADBADBAD00*) echo "ERROR: Video unavailable" >&2; exit 1;; *LIVELIVE000*) exit 0;; esac
while [ "$1" != -o ]; do shift; done
for id; do :; done; id="\${id##*=}"; case $id in quick*) sleep 0.6;; slow*) sleep 1.5;; esac
f="$(dirname "$2")/A song [$id].mp3"; [ "$id" = aaaaaaaaaaa ] && cat "${wav}" > "$f" || { echo 'PCT  42.0%'; echo 'PCT 100.0%'; ffmpeg -v error -f lavfi -i "sine=frequency=$((300 + $(printf %s "$id" | cksum | cut -d" " -f1) % 900)):duration=5" "$f"; }; echo "$f"
`);
  await chmod(ytdlp, 0o755);
  y.env.YOTO_YTDLP = ytdlp; y.env.YOTO_MOVE_WAIT = '400';
  const run = () => spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env } });
  const p = run();
  createInterface({ input: p.stdout }).on('line', (l) => seen.push(JSON.parse(l))); // every line must be JSON
  const tell = (o) => p.stdin.write(`${JSON.stringify(o)}\n`);
  const until = async (what, f) => {
    const end = Date.now() + 20_000;
    for (;;) { const m = seen.find(f); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen, null, 1)}`); await new Promise((r) => setTimeout(r, 50)); }
  };
  const drop = async (id, ...names) => {
    seen.length = 0;
    const files = names.map((n) => path.join(y.drop, n));
    tell({ do: 'add', id, files });
    return Promise.all(files.map((file) => until(file, (m) => m.type === 'file' && m.file === file && m.state !== 'working').then((m) => m.state)));
  };
  try {
    tell({ do: 'start' });
    const { players: [pl] } = await until('players', (m) => m.type === 'players');
    assert.deepEqual([pl.online, pl.day.volume, pl.day.button[0].title, pl.night.button[0].title], [true, 16, 'Folder list', 'Yoto title zzzzz']);
    // Bought cards: only a shop page with the same cover counts; own playlists and free titles are left out.
    const { cards } = await until('cards', (m) => m.type === 'cards' && m.cards.some((c) => c.songs));
    assert.deepEqual(cards.map((c) => [c.title, c.songs?.map((s) => [s.title, s.seconds]) ?? null]),
      [["Let's Go", [['Rock & Roll', 65], ["It's late", 3601]]], ['Other cover', null], ['Radio', null]]);
    const asks = y.pages.length; seen.length = 0; tell({ do: 'refresh' });
    await until('cards again', (m) => m.type === 'cards'); assert.equal(y.pages.length, asks); // kept, not fetched again
    seen.length = 0; tell({ do: 'play', id: 'buy01', index: 1 }); await until('play', (m) => m.type === 'log' && /Playing on Test player: It's late/.test(m.text));
    seen.length = 0; tell({ do: 'play', id: 'buy01', index: 9 }); await until('no such song', (m) => m.type === 'error');
    y.online = false; seen.length = 0; tell({ do: 'play', id: 'buy01' }); await until('player off', (m) => m.type === 'error' && /player is off/.test(m.text)); y.online = true;
    y.tone(path.join(y.drop, '01 First.wav'), 6, 700); y.tone(path.join(y.drop, 'New.flac'), 5, 600);
    await writeFile(path.join(y.drop, 'photo.jpg'), 'x');
    // Same name as a song in the folder: both must survive.
    assert.deepEqual(await drop('abcde', '01 First.wav', 'New.flac', 'photo.jpg'), ['there', 'there', 'failed']);
    assert.deepEqual((await readdir(y.folder)).sort(), ['01 First 2.wav', '01 First.wav', 'New.flac']);
    assert.equal(y.cards.abcde.content.chapters.length, 3);
    assert.deepEqual(await drop('abcde', 'New.flac'), ['already']);
    assert.deepEqual(await drop('other', 'New.flac'), ['there']);
    assert.deepEqual(await drop('other', 'New.flac'), ['already']);
    assert.deepEqual(y.cards.other.content.chapters.map((c) => [c.key, c.title]), [['01', 'Old song'], ['02', 'New']]);
    assert.deepEqual([y.cards.other.metadata.note, y.cards.other.content.config.x], ['keep', 1]);
    const paste = async (id, link) => { seen.length = 0; tell({ do: 'links', id, links: [link] });
      return until(link, (m) => m.type === 'file' && m.file === link && m.state !== 'working'); };
    const link = 'https://youtu.be/aaaaaaaaaaa';
    assert.equal((await paste('abcde', link)).state, 'there');
    assert.ok((await readdir(y.folder)).includes('A song [aaaaaaaaaaa].mp3'));
    const song = y.cards.abcde.content.chapters.find((c) => c.title === 'Short title');
    assert.equal(song.display.icon16x16, 'yoto:#pic'); // title and picture found by YouTube id, in one update
    assert.equal((await paste('abcde', link)).state, 'already');
    assert.equal((await paste('other', link)).state, 'there');
    assert.ok(seen.length); // each step is reported with a percentage
    seen.length = 0; tell({ do: 'links', id: 'abcde', links: ['https://youtu.be/progress000'] });
    await until('done', (m) => m.type === 'file' && m.state === 'there');
    const steps = seen.filter((m) => m.type === 'progress');
    assert.ok(steps.every((m) => m.file === 'https://youtu.be/progress000'), 'only the new song is sent');
    assert.deepEqual([...new Set(steps.map((m) => m.step))], ['Downloading', 'Making the MP3', 'Levelling', 'Uploading', 'Yoto is converting it']);
    assert.ok(steps.some((m) => m.step === 'Downloading' && m.percent === 42));
    assert.equal(steps.filter((m) => m.step === 'Uploading').at(-1).percent, 100);
    assert.equal(y.cards.abcde.content.chapters.at(-1).tracks[0].trackUrl, seen.find((m) => m.state === 'there').url); // it lands at the end
    const at = async (id) => { seen.length = 0; tell({ do: 'playlist', id }); return (await until('list', (m) => m.type === 'playlist' && m.id === id)).songs; };
    assert.equal((await at('abcde')).at(-1).link, 'https://youtu.be/progress000'); // the source stays with the song
    assert.equal((await at('other')).at(-1).link, link); assert.equal((await at('other'))[0].link, null);
    // A picture chosen later arrives by itself, nothing restarted.
    await writeFile(path.join(y.root, 'art/songs.json'), JSON.stringify({ aaaaaaaaaaa: 'sun', progress000: 'sun' }));
    for (let i = 0; i < 150 && y.cards.abcde.content.chapters.at(-1).display.icon16x16 !== 'yoto:#pic'; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(y.cards.abcde.content.chapters.at(-1).display.icon16x16, 'yoto:#pic');
    // Two links pasted one after another, one slower: still one update.
    seen.length = 0; const saves = y.saves, two = ['https://youtu.be/quick000000', 'https://youtu.be/slow0000000'];
    for (const l of two) { tell({ do: 'links', id: 'abcde', links: [l] }); await new Promise((r) => setTimeout(r, 200)); }
    for (const l of two) assert.equal((await until(l, (m) => m.type === 'file' && m.file === l && m.state !== 'working')).state, 'there');
    assert.equal(y.saves, saves + 1);
    assert.match((await paste('abcde', 'https://youtu.be/BADBADBAD00')).text, /Video unavailable/);
    assert.match((await paste('abcde', 'https://youtu.be/LIVELIVE000')).text, /live stream or longer/);
    assert.equal((await paste('abcde', 'https://example.com/x')).state, 'failed');
    // Three moves in a row: one update, last order wins, pictures and titles move along, file names stay.
    for (const id of ['abcde', 'other']) {
      const view = () => y.cards[id].content.chapters.map((c) => [c.title, c.display?.icon16x16, c.tracks[0].trackUrl]);
      const names = (await readdir(y.folder)).sort(), want = view().reverse(), before = y.saves;
      seen.length = 0;
      for (const v of [view(), [...view().slice(1), view()[0]], want]) tell({ do: 'order', id, urls: v.map((x) => x[2]) });
      await until('order', (m) => m.type === 'playlist' && m.id === id);
      assert.deepEqual(view(), want); assert.equal(y.saves, before + 1);
      assert.deepEqual(y.cards[id].content.chapters.map((c) => c.key), want.map((_, i) => String(i + 1).padStart(2, '0')));
      assert.deepEqual((await readdir(y.folder)).sort(), names);
    }
    assert.equal((await paste('abcde', 'https://youtu.be/aftermove00')).state, 'there');
    assert.equal(y.cards.abcde.content.chapters.at(-1).title, 'A song'); // new songs go last
    assert.equal(y.cards.abcde.content.chapters.at(-1).tracks[0].trackUrl, seen.findLast((m) => m.type === 'playlist').songs.at(-1).url);
    // Two new names and a new order at once: one update each, and a name survives the next sync.
    for (const id of ['abcde', 'other']) {
      const urls = y.cards[id].content.chapters.map((c) => c.tracks[0].trackUrl), before = y.saves; seen.length = 0;
      tell({ do: 'rename', id, url: urls[0], title: ' Eka  laulu ' }); tell({ do: 'rename', id, url: urls[1], title: 'Toka' }); tell({ do: 'order', id, urls: [urls[1], urls[0], ...urls.slice(2)] });
      await until('rename', (m) => m.type === 'playlist' && m.id === id && m.songs[1].title === 'Eka laulu');
      assert.deepEqual(y.cards[id].content.chapters.slice(0, 2).map((c) => [c.title, c.tracks[0].title, c.tracks[0].trackUrl]), [['Toka', 'Toka', urls[1]], ['Eka laulu', 'Eka laulu', urls[0]]]);
      assert.equal(y.saves, before + 1);
    }
    assert.equal((await paste('abcde', 'https://youtu.be/afterename0')).state, 'there');
    assert.deepEqual(y.cards.abcde.content.chapters.slice(0, 2).map((c) => c.title), ['Toka', 'Eka laulu']);
    seen.length = 0; tell({ do: 'rename', id: 'other', url: 'x', title: '  ' }); await until('empty name', (m) => m.type === 'error');
    seen.length = 0; tell({ do: 'create', title: 'Iltalaulut' });
    const { id: fresh } = await until('created', (m) => m.type === 'created');
    assert.ok(seen.find((m) => m.type === 'playlists').playlists.some((p) => p.id === fresh && p.title === 'Iltalaulut'));
    assert.equal(await drop(fresh, 'New.flac').then((r) => r[0]), 'there'); assert.equal(y.cards[fresh].content.chapters.length, 1);
    // A song from one playlist onto the other. The first one keeps it; sound, title and picture are the same.
    const carry = async (from, to, url) => { seen.length = 0; tell({ do: 'copy', from, to, url });
      return (await until('copy', (m) => m.type === 'file' && m.file === url && m.state !== 'working')).state; };
    const sunny = y.cards.abcde.content.chapters.find((c) => c.title === 'A song' && c.display.icon16x16 === 'yoto:#pic'), sum = y.cards.abcde.content.chapters.length;
    const sun = sunny.tracks[0].trackUrl;
    assert.equal(await carry('abcde', 'other', sun), 'there');
    const got = y.cards.other.content.chapters.at(-1);
    assert.deepEqual([got.title, got.display.icon16x16, got.tracks[0].trackUrl], ['A song', 'yoto:#pic', sun]);
    assert.equal(new Set(y.cards.other.content.chapters.map((c) => c.key)).size, y.cards.other.content.chapters.length);
    assert.equal(await carry('abcde', 'other', sun), 'already'); assert.equal(await carry('abcde', 'other', 'yoto:#gone'), 'failed');
    assert.equal(y.cards.abcde.content.chapters.length, sum);
    y.tone(path.join(y.root, 'sound.ogg'), 5, 1500); y.sound = await readFile(path.join(y.root, 'sound.ogg'));
    assert.equal(await carry('other', 'abcde', 'yoto:#Old song'), 'there'); // into the folder, as a file
    assert.ok((await readdir(y.folder)).includes('Old song.ogg')); assert.equal(y.cards.abcde.content.chapters.at(-1).title, 'Old song');
    assert.ok(y.cards.other.content.chapters.some((c) => c.title === 'Old song'));
    seen.length = 0; tell({ do: 'settings', id: 'p1', day: { volume: 10, time: '06:45' }, night: { volume: 6, brightness: 10, button: ['free1', 'other'] } });
    await until('volume', (m) => m.type === 'players' && m.players[0].day.volume === 10 && m.players[0].night.volume === 6);
    { const { day, night } = seen.findLast((m) => m.type === 'players').players[0], c = y.puts[0].config;
      assert.deepEqual([day.time, day.button, night.time, night.brightness, night.button], ['06:45', [{ id: 'abcde', title: 'Folder list' }], '22:30', 10, [{ id: 'free1', title: 'Radio' }, { id: 'other', title: 'Other list' }]]);
      assert.deepEqual([c.nightShortcutList, c.nightYotoDaily, c.nightYotoRadio, c.dayShortcutList], [['free1', 'other'], 'free1', 'other', ['abcde']]); }
    assert.equal(y.puts[0].config.clockFace, 'digital-sun'); // everything else is sent back too
    seen.length = 0; tell({ do: 'settings', id: 'p1', day: { volume: 99 } });
    await until('refusal', (m) => m.type === 'error'); assert.equal(y.puts.length, 1);
    const q = run(); let second = ''; q.stdout.on('data', (d) => { second += d; });
    q.stdin.write('{"do":"start"}\n');
    const end = Date.now() + 8000; while (!second.includes('running Yoto.command first') && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    q.kill(); assert.match(second, /running Yoto.command first/);
    const closed = new Promise((r) => p.on('exit', r)); p.stdin.end();
    assert.equal(await closed, 0); // quitting the app stops the engine
    // Killed in the middle of a download: the next start finishes it.
    const slow = 'https://youtu.be/slowcrash00';
    const a = run(); a.stdin.write('{"do":"start"}\n');
    await new Promise((r) => createInterface({ input: a.stdout }).on('line', (l) => {
      if (l.includes('"ready"')) a.stdin.write(`${JSON.stringify({ do: 'links', id: 'other', links: [slow] })}\n`);
      if (l.includes('Finding it')) r();
    }));
    const gone = new Promise((r) => a.on('exit', r)); a.kill('SIGKILL'); await gone;
    const count = y.cards.other.content.chapters.length;
    const b = run(), later = []; b.stdin.write('{"do":"start"}\n');
    createInterface({ input: b.stdout }).on('line', (l) => later.push(JSON.parse(l)));
    for (let i = 0; i < 150 && !later.some((m) => m.type === 'file' && m.state === 'there'); i++) await new Promise((r) => setTimeout(r, 100));
    b.kill();
    assert.ok(later.some((m) => m.type === 'resume' && m.links[0] === slow)); assert.equal(y.cards.other.content.chapters.length, count + 1);
  } finally { p.kill(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
