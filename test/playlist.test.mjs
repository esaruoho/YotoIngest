// REPORT-CARD >> features/yoto-app.feature
// A link to a whole YouTube playlist, against a pretend Yoto and a pretend yt-dlp.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { listId } from '../youtube.mjs';
import { fakeYoto } from './fake-yoto.mjs';

test('playlist links are told from song links', () => {
  assert.equal(listId('https://www.youtube.com/playlist?list=PLabc_-1'), 'PLabc_-1');
  assert.equal(listId('https://youtu.be/dQw4w9WgXcQ?list=PLabc'), 'PLabc');
  for (const l of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ', 'https://www.youtube.com/playlist?list=WL', 'https://evil.com/playlist?list=PL1', 'https://www.youtube.com/playlist?list=--exec%20x', '']) assert.equal(listId(l), null);
});

test('a playlist arrives whole and in order; it asks when it does not fit', async () => {
  const y = await fakeYoto(), seen = [], id = (n) => `v${String(n).padStart(2, '0')}xxxxxxxx`;
  // Twelve songs in falling order, so sorting by name would turn them round; one is private, one is twice there.
  const lists = { PLshort: [...Array(12).keys()].map((i) => ({ id: id(30 - i), duration: 3, title: `Song ${30 - i}`, playlist_title: 'Lullabies' })),
    PLlong: [...Array(120).keys()].map((i) => ({ id: `w${String(i).padStart(3, '0')}xxxxxxx`, duration: 200, title: `Long ${i}`, playlist_title: 'Huge' })),
    PLtwo: [{ id: id(40), duration: 3, title: 'Song 40', playlist_title: 'Two' }, { id: id(41), duration: 3, title: 'Song 41', playlist_title: 'Two' }] };
  lists.PLshort.splice(3, 0, { id: 'PRIVATE0000', duration: null, title: '[Private video]', playlist_title: 'Lullabies' }, lists.PLshort[0]);
  for (const [k, v] of Object.entries(lists)) await writeFile(path.join(y.root, k), v.map((o) => JSON.stringify(o)).join('\n'));
  const ytdlp = path.join(y.root, 'ytdlp');
  await writeFile(ytdlp, `#!/bin/bash
for u; do :; done
if [ "$1" = --flat-playlist ]; then cat "${y.root}/\${u##*=}" 2>/dev/null || { echo "ERROR: The playlist does not exist." >&2; exit 1; }; exit; fi
i="\${u##*=}"; while [ "$1" != -o ]; do shift; done
echo x >> "${y.root}/now"; sleep 0.$((RANDOM % 4)); f="$(dirname "$2")/Song \${i:1:2} [$i].mp3"
ffmpeg -v error -f lavfi -i "sine=frequency=$((300 + 10#\${i:1:2} * 20)):duration=3" "$f"; echo "$f"
`);
  await chmod(ytdlp, 0o755);
  const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../yoto.mjs'), 'app'], { env: { ...process.env, ...y.env, YOTO_YTDLP: ytdlp } });
  createInterface({ input: p.stdout }).on('line', (l) => seen.push(JSON.parse(l)));
  const tell = (o) => p.stdin.write(`${JSON.stringify(o)}\n`);
  const until = async (what, f, ms = 40_000) => { for (const end = Date.now() + ms; ;) { const m = seen.find(f); if (m) return m; if (Date.now() > end) assert.fail(`${what}\n${JSON.stringify(seen.slice(-25), null, 1)}`); await new Promise((r) => setTimeout(r, 40)); } };
  const link = (l, v) => `https://www.youtube.com/${v ? `watch?v=${v}&` : 'playlist?'}list=${l}`;
  const titles = (c) => y.cards[c].content.chapters.map((x) => x.title);
  const want = [...Array(12).keys()].map((i) => `Song ${30 - i}`);
  try {
    tell({ do: 'start' }); await until('ready', (m) => m.type === 'ready'); await until('first song', () => titles('abcde').length === 1);
    // Both kinds of playlist: all twelve, in YouTube's order, and no question.
    for (const to of ['abcde', 'other']) {
      seen.length = 0; const before = titles(to), saves = y.saves ?? 0; tell({ do: 'links', id: to, links: [link('PLshort')] });
      const rows = await until('rows', (m) => m.type === 'list' && m.songs.length); assert.deepEqual(rows.songs.map((s) => s.title), want);
      await until('all there', () => seen.filter((m) => m.type === 'file' && m.state === 'there').length === 12);
      assert.deepEqual(titles(to), [...before, ...want]); assert.ok(!seen.some((m) => m.type === 'ask' || m.state === 'failed'));
      assert.ok(seen.some((m) => m.type === 'log' && m.text === 'Lullabies: adding 12 songs, 1 skipped (private, live or over 60 minutes).'));
      if (to === 'abcde') assert.equal((y.saves ?? 0) - saves, 2); // one update for each ten songs
    }
    await until('list', (m) => m.type === 'playlist' && m.id === 'other');
    seen.length = 0; tell({ do: 'links', id: 'abcde', links: [link('PLshort')] });
    await until('again', (m) => m.type === 'log' && m.text === 'Lullabies: nothing new to add, 12 already here, 1 skipped (private, live or over 60 minutes).');
    // Too long for one card: it asks. 13 songs are here and a card takes 100, so 87 fit. New playlists: 5 hours, so 89 on the first.
    seen.length = 0; tell({ do: 'links', id: 'abcde', links: [link('PLlong')] });
    const ask = await until('ask', (m) => m.type === 'ask');
    assert.deepEqual([ask.count, ask.fits, ask.lists, ask.one], [120, 87, 2, false]);
    tell({ do: 'take', file: ask.file, how: 'cancel' }); await until('gone', (m) => m.type === 'list' && !m.songs.length); assert.equal(titles('abcde').length, 13);
    // One song inside a playlist: just that song, or a new playlist.
    seen.length = 0; tell({ do: 'links', id: 'abcde', links: [link('PLtwo', id(41))] });
    assert.equal((await until('ask one', (m) => m.type === 'ask')).one, true); tell({ do: 'take', file: link('PLtwo', id(41)), how: 'one' });
    await until('one', (m) => m.type === 'file' && m.state === 'there'); assert.deepEqual(titles('abcde'), ['First', ...want, 'Song 41']);
    seen.length = 0; tell({ do: 'links', id: 'abcde', links: [link('PLtwo', id(41))] });
    await until('ask new', (m) => m.type === 'ask'); tell({ do: 'take', file: link('PLtwo', id(41)), how: 'new' });
    const { id: made } = await until('created', (m) => m.type === 'created');
    await until('two', () => seen.filter((m) => m.type === 'file' && m.state === 'there').length === 2);
    assert.deepEqual([y.cards[made].title, titles(made)], ['Two', ['Song 40', 'Song 41']]);
    seen.length = 0; tell({ do: 'links', id: 'abcde', links: [link('PLnone')] });
    assert.match((await until('no list', (m) => m.type === 'file' && m.state === 'failed')).text, /does not exist/);
  } finally { p.kill(); y.server.close(); await rm(y.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
