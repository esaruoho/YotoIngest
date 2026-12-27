// REPORT-CARD >> features/yoto-sync.feature
// Live link to the players over Yoto's MQTT service: tells us which card was inserted.
// A random client id per connection: two windows with the same id would keep disconnecting each other.
import { randomUUID } from 'node:crypto';
import mqtt from 'mqtt';
import { devices, token } from './api.mjs';

const URL_ = process.env.YOTO_MQTT ?? 'wss://aqrphjqbp3u2z-ats.iot.eu-west-2.amazonaws.com/mqtt';
// reconnectPeriod 0: we reconnect ourselves so each attempt has a fresh token.
const link = (id, password) => mqtt.connect(URL_, { keepalive: 300, reconnectPeriod: 0,
  ...(process.env.YOTO_MQTT ? {} : { port: 443, protocol: 'wss', ALPNProtocols: ['x-amzn-mqtt-ca'] }),
  username: `${id}?x-amz-customauthorizer-name=PublicJWTAuthorizer`, password, clientId: `YOTOINGEST${randomUUID().replaceAll('-', '')}` });
const open_ = new Map(); // player -> its listening connection; commands use it too, so a button works at once

// Calls onCard(cardId, player) when a player reports a different card. Returns a stop function.
// onEvent gets every report.
export async function listen(onCard, log = console.log, onEvent = () => {}) {
  if (process.env.YOTO_NO_LIVE) return () => {}; // tests: never contact the real service
  const list = await devices();
  if (!list.length) throw new Error('No Yoto player on this account.');
  const stops = list.map((d) => connect(d, onCard, log, onEvent));
  return () => stops.forEach((s) => s());
}

function connect(device, onCard, log, onEvent) {
  const id = device.deviceId;
  let client, keep, retry, stopped = false, last = null;
  const again = () => { if (!stopped && !retry) retry = setTimeout(() => { retry = undefined; open(); }, 10_000); };
  async function open() {
    let password;
    try { password = await token(); } catch (e) { log(`${device.name}: ${e.message}`); return again(); }
    if (stopped) return;
    client = link(id, password);
    const ask = () => client.publish(`device/${id}/command/events/request`, '{}', { qos: 1 }, () => {});
    client.on('connect', () => client.subscribe([`device/${id}/data/events`], (err) => {
      if (err) { log(`${device.name}: ${err.message}`); return client.end(true); }
      log(`Listening to ${device.name}`);
      open_.set(id, client); ask(); clearInterval(keep); keep = setInterval(ask, 295_000);
    }));
    client.on('message', (_t, raw) => {
      let e; try { e = JSON.parse(raw.toString()); } catch { return; }
      onEvent(e, device);
      if (!('cardId' in e)) return;
      if (e.cardId && e.cardId !== 'none' && e.cardId !== last) onCard(e.cardId, device);
      last = e.cardId;
    });
    client.on('error', (e) => log(`${device.name}: ${e.message}`));
    client.on('close', () => { if (open_.get(id) === client) open_.delete(id); clearInterval(keep); again(); });
  }
  open();
  return () => { stopped = true; clearInterval(keep); clearTimeout(retry); client?.end(true); };
}

// Tell one player to do something, for example 'card/start'. Resolves when Yoto's service has taken the message.
// A Mini 4 never answers these itself (checked 2026-12-25): see what it does from its reports.
export async function command(id, name, payload = {}, ms = 10_000) {
  if (process.env.YOTO_NO_LIVE) return;
  const ready = open_.get(id);
  if (ready?.connected) return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Yoto did not take the message.')), ms);
    ready.publish(`device/${id}/command/${name}`, JSON.stringify(payload), { qos: 1 }, (e) => { clearTimeout(timer); e ? reject(e) : resolve(); });
  });
  const password = await token();
  await new Promise((resolve, reject) => {
    const client = link(id, password);
    const end = (e) => { clearTimeout(timer); client.end(true); e ? reject(e) : resolve(); };
    const timer = setTimeout(() => end(new Error('Yoto did not take the message.')), ms);
    client.on('connect', () => client.publish(`device/${id}/command/${name}`, JSON.stringify(payload), { qos: 1 }, end));
    client.on('error', end);
  });
}

// Ask one player for its live status. Only works while the player is on and on Wi-Fi.
// A Mini 4 on v1.0.34 confirms the request but never sends the numbers (checked 2026-12-24).
export async function askStatus(device, ms = 6_000) {
  const id = device.deviceId;
  const password = await token();
  return new Promise((resolve, reject) => {
    const client = link(id, password);
    const end = (fn, v) => { clearTimeout(timer); client.end(true); fn(v); };
    let confirmed = false;
    const timer = setTimeout(() => end(reject, new Error(confirmed
      ? 'Battery, charging and storage: the player confirms the question but sends no numbers.'
      : 'The player did not answer.')), ms);
    client.on('connect', () => client.subscribe([`device/${id}/data/status`, `device/${id}/response`], (err) => {
      if (err) return end(reject, err);
      client.publish(`device/${id}/command/status/request`, '');
    }));
    client.on('message', (topic, raw) => {
      if (topic.endsWith('/response')) { confirmed = true; return; }
      try { const { status } = JSON.parse(raw.toString()); if (status) end(resolve, status); } catch { /* not a status */ }
    });
    client.on('error', (e) => end(reject, e));
  });
}

export function describeStatus(s) {
  const yes = (v) => (v === undefined ? 'not reported' : v ? 'yes' : 'no');
  return [
    ['Battery', s.batteryLevel === undefined ? 'not reported' : `${s.batteryLevel}%`],
    ['Charging', yes(s.charging)],
    ['Card in the slot', yes(s.cardInserted)],
    ['Playing', s.playingStatus ?? 'not reported'],
    ['Volume', s.userVolume === undefined ? 'not reported' : `${s.userVolume}%`],
    ['Free storage', s.freeDisk === undefined ? 'not reported' : `${(s.freeDisk / 1024 / 1024).toFixed(1)} GB`],
    ['Player software', s.fwVersion ?? 'not reported'],
  ];
}
