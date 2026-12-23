process.env.JWT_SECRET = 'gps-session-test-secret-with-at-least-thirty-two-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const {
  setupSocket,
  GPS_FIX_MAX_AGE_MS,
  GPS_FUTURE_CLOCK_SKEW_MS
} = require('../src/socket');

const USER_ID = 'gps-session-worker';
const SECRET = process.env.JWT_SECRET;

function makeHarness() {
  let now = Date.parse('2026-12-23T10:00:00.000Z');
  const broadcasts = [];
  const io = {
    middleware: null,
    connection: null,
    use(handler) { this.middleware = handler; },
    on(name, handler) { if (name === 'connection') this.connection = handler; },
    to(room) { return { emit: (event, payload) => broadcasts.push({ room, event, payload }) }; }
  };
  const db = {
    user: {
      findUnique: async ({ where }) => where.id === USER_ID
        ? { id: USER_ID, username: 'worker', name: 'Worker', role: 'HOITAJA', mustChangePin: false, authVersion: 0 }
        : null
    },
    workShift: { findFirst: async () => ({ id: 'active-shift', startTime: new Date(now - 1000) }) }
  };
  const tracker = setupSocket(io, { db, secret: SECRET, now: () => now, expirySweepIntervalMs: 60_000 });
  const handlers = new Map();
  const socket = {
    handshake: { auth: { token: jwt.sign({ id: USER_ID, authVersion: 0 }, SECRET, { expiresIn: '1h' }) } },
    data: {},
    disconnected: false,
    join() {},
    on(name, fn) { handlers.set(name, fn); },
    emit() {},
    disconnect() { this.disconnected = true; handlers.get('disconnect')?.(); }
  };

  return new Promise((resolve, reject) => {
    io.middleware(socket, (error) => {
      if (error) return reject(error);
      io.connection(socket);
      resolve({ tracker, socket, handlers, broadcasts, setNow(value) { now = value; } });
    });
  });
}

test('a fresh timestamped GPS fix is accepted and updatedAt uses server receive time', async () => {
  const harness = await makeHarness();
  const receivedAt = Date.parse('2026-12-23T10:00:00.000Z');
  await harness.handlers.get('gps_location_update')({ lat: 60.17, lng: 24.94, accuracy: 10, timestamp: receivedAt - 1000 });
  const location = harness.tracker.getActiveLocations().find((item) => item.userId === USER_ID);
  assert.equal(location.lat, 60.17);
  assert.equal(location.updatedAt, new Date(receivedAt).toISOString());
  harness.socket.disconnect();
  harness.tracker.dispose();
});

test('GPS fixes older than the maximum age are rejected', async () => {
  const harness = await makeHarness();
  const receivedAt = Date.parse('2026-12-23T10:00:00.000Z');
  await harness.handlers.get('gps_location_update')({ lat: 60, lng: 24, timestamp: receivedAt - GPS_FIX_MAX_AGE_MS - 1 });
  assert.equal(harness.tracker.getActiveLocations().some((item) => item.userId === USER_ID), false);
  harness.socket.disconnect();
  harness.tracker.dispose();
});

test('GPS timestamps beyond the allowed device clock skew are rejected', async () => {
  const harness = await makeHarness();
  const receivedAt = Date.parse('2026-12-23T10:00:00.000Z');
  await harness.handlers.get('gps_location_update')({ lat: 60, lng: 24, timestamp: receivedAt + GPS_FUTURE_CLOCK_SKEW_MS + 1 });
  assert.equal(harness.tracker.getActiveLocations().some((item) => item.userId === USER_ID), false);
  harness.socket.disconnect();
  harness.tracker.dispose();
});

test('missing and non-numeric GPS timestamps are rejected', async () => {
  const harness = await makeHarness();
  for (const payload of [
    { lat: 60, lng: 24 },
    { lat: 60, lng: 24, timestamp: '2026-12-23T10:00:00.000Z' },
    { lat: 60, lng: 24, timestamp: Number.NaN },
    { lat: 60, lng: 24, timestamp: 0 }
  ]) {
    await harness.handlers.get('gps_location_update')(payload);
  }
  assert.equal(harness.tracker.getActiveLocations().some((item) => item.userId === USER_ID), false);
  harness.socket.disconnect();
  harness.tracker.dispose();
});

test('a rejected stale fix cannot replace a live coordinate or refresh its expiry time', async () => {
  const harness = await makeHarness();
  const receivedAt = Date.parse('2026-12-23T10:00:00.000Z');
  harness.tracker.setNurseLocation(USER_ID, {
    userId: USER_ID, lat: 60.1, lng: 24.9,
    updatedAt: new Date(receivedAt - 5000).toISOString()
  });
  const before = harness.tracker.getActiveLocations().find((item) => item.userId === USER_ID);
  await harness.handlers.get('gps_location_update')({
    lat: 61, lng: 25, timestamp: receivedAt - GPS_FIX_MAX_AGE_MS - 1
  });
  const after = harness.tracker.getActiveLocations().find((item) => item.userId === USER_ID);
  assert.deepEqual(after, before);
  harness.socket.disconnect();
  harness.tracker.dispose();
});
