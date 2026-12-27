// A pretend Mini 4 behind a pretend Yoto message service. It has the habits seen on the real one (2026-12-25):
// a start is ignored while paused; a place in a song is ignored while that card is on; it first reports "stopped", later "playing".
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
const need = createRequire(createRequire(import.meta.url).resolve('mqtt'));
const { WebSocketServer } = need('ws'), packet = need('mqtt-packet');

export async function fakePlayer({ load = 150, tick = 200, lengths = {}, strict = false, lists = {} } = {}) {
  const p = { card: null, key: null, position: 0, status: 'stopped', got: [], links: 0 }, subs = new Set();
  const server = createServer(), wss = new WebSocketServer({ server, handleProtocols: () => 'mqtt' });
  const tell = () => { for (const s of subs) s.send(packet.generate({ cmd: 'publish', topic: 'device/p1/data/events', qos: 0, dup: false, retain: false,
    payload: JSON.stringify(p.card ? { cardId: p.card, chapterKey: p.chapter ?? p.key, trackKey: p.key, playbackStatus: p.status, ...(p.status === 'stopped' ? {} : { position: p.position, trackLength: lists[p.card]?.[Number(p.chapter) - 1] ?? lengths[p.key] ?? 60 }) } : { cardId: 'none', playbackStatus: 'stopped' }) })); };
  let later;
  const timer = setInterval(() => { if (p.status === 'playing') { p.position += 5; tell(); } }, tick);
  const act = (name, o) => {
    p.got.push(name);
    if (name === 'card/start') {
      if (p.status === 'paused' || (strict && !(o.trackKey in lengths))) return; // strict: a code it does not know does nothing
      const same = p.card === o.uri.split('/').pop(); clearTimeout(later);
      Object.assign(p, { card: o.uri.split('/').pop(), key: o.trackKey, position: same ? 0 : o.secondsIn ?? 0, status: 'stopped' });
      // lists: the songs it has fetched of an own playlist. Asked for a later one, it starts the first (seen 2026-12-26).
      p.chapter = lists[p.card] ? (lists[p.card][Number(o.chapterKey) - 1] ? o.chapterKey : '01') : null; tell();
      later = setTimeout(() => { p.status = 'playing'; }, load);
    } else if (name === 'card/stop') { clearTimeout(later); Object.assign(p, { card: null, status: 'stopped' }); tell(); }
    else if (name === 'card/pause') { p.status = 'paused'; tell(); }
    else if (name === 'card/resume') { p.status = 'playing'; tell(); }
    else if (name === 'events/request') tell();
  };
  wss.on('connection', (ws) => {
    p.links++;
    const parser = packet.parser();
    parser.on('packet', (m) => {
      if (m.cmd === 'connect') ws.send(packet.generate({ cmd: 'connack', returnCode: 0, sessionPresent: false }));
      if (m.cmd === 'subscribe') { subs.add(ws); ws.send(packet.generate({ cmd: 'suback', messageId: m.messageId, granted: [0] })); }
      if (m.cmd === 'pingreq') ws.send(packet.generate({ cmd: 'pingresp' }));
      if (m.cmd === 'publish') { if (m.qos) ws.send(packet.generate({ cmd: 'puback', messageId: m.messageId })); act(m.topic.split('/command/')[1], JSON.parse(m.payload.toString() || '{}')); }
    });
    ws.on('message', (d) => parser.parse(d)); ws.on('close', () => subs.delete(ws));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  p.act = act; p.lists = lists;
  p.url = `ws://127.0.0.1:${server.address().port}`;
  p.close = () => { clearInterval(timer); clearTimeout(later); for (const c of wss.clients) c.terminate(); server.close(); };
  return p;
}
