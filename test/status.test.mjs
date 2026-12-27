import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeStatus } from '../players.mjs';

test('status is shown plainly, and missing values are not guessed', () => {
  const s = Object.fromEntries(describeStatus({ batteryLevel: 81, charging: true, cardInserted: false, freeDisk: 15728640 }));
  assert.equal(s.Battery, '81%'); assert.equal(s.Charging, 'yes'); assert.equal(s['Card in the slot'], 'no');
  assert.equal(s['Free storage'], '15.0 GB'); assert.equal(s.Volume, 'not reported');
  assert.equal(Object.fromEntries(describeStatus({})).Charging, 'not reported');
});
