process.env.JWT_SECRET = 'location-test-secret-with-at-least-thirty-two-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupSocket, LOCATION_TTL_MS } = require('../src/socket');

function makeIo() {
  const broadcasts = [];
  return {
    broadcasts,
    use() {},
    on() {},
    to(room) { return { emit: (event, payload) => broadcasts.push({ room, event, payload }) }; }
  };
}

test('live locations expire after two minutes and are removed from admin updates', () => {
  assert.equal(LOCATION_TTL_MS, 120_000);
  let now = Date.parse('2026-12-23T10:00:00.000Z');
  const io = makeIo();
  const tracker = setupSocket(io, { db: {}, secret: 'test-secret', now: () => now, expirySweepIntervalMs: 60_000 });
  const id = 'gps-expiry-worker';
  tracker.clearNurseLocation(id);
  tracker.setNurseLocation(id, { userId: id, lat: 60.1, lng: 24.9, updatedAt: new Date(now).toISOString() });
  now += 119_999;
  assert.equal(tracker.getActiveLocations().some((location) => location.userId === id), true);
  now += 1;
  assert.equal(tracker.expireLocations(), true);
  assert.equal(tracker.getActiveLocations().some((location) => location.userId === id), false);
  assert.deepEqual(io.broadcasts.at(-1).payload, []);
  tracker.dispose();
});

test('a fresh coordinate replaces an older timestamp and receives a new expiry window', () => {
  let now = Date.parse('2026-12-23T10:00:00.000Z');
  const tracker = setupSocket(makeIo(), { db: {}, secret: 'test-secret', now: () => now, expirySweepIntervalMs: 60_000 });
  const id = 'gps-refresh-worker';
  tracker.clearNurseLocation(id);
  tracker.setNurseLocation(id, { userId: id, lat: 60.1, lng: 24.9, updatedAt: new Date(now).toISOString() });
  now += 100_000;
  tracker.setNurseLocation(id, { userId: id, lat: 60.2, lng: 25.0, updatedAt: new Date(now).toISOString() });
  now += 119_999;
  assert.equal(tracker.getActiveLocations().find((location) => location.userId === id).lat, 60.2);
  now += 1;
  assert.equal(tracker.expireLocations(), true);
  assert.equal(tracker.getActiveLocations().some((location) => location.userId === id), false);
  tracker.dispose();
});

test('periodic server expiry broadcasts removal without waiting for another location update', async () => {
  const now = Date.now();
  const io = makeIo();
  const tracker = setupSocket(io, {
    db: {}, secret: 'test-secret', now: () => Date.now(),
    locationTtlMs: 20, expirySweepIntervalMs: 5
  });
  const id = 'gps-sweep-worker';
  tracker.clearNurseLocation(id);
  tracker.setNurseLocation(id, { userId: id, lat: 60, lng: 24, updatedAt: new Date(now).toISOString() });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(tracker.getActiveLocations().some((location) => location.userId === id), false);
  assert.equal(io.broadcasts.some((event) => event.event === 'all_nurse_locations' && event.payload.length === 0), true);
  tracker.dispose();
});
