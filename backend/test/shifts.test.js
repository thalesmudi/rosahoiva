process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const createShiftsRouter = require('../src/routes/shifts');
const { createAuthMiddleware } = require('../src/middleware/auth');

const NURSE_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const SHIFT_ID = '33333333-3333-4333-8333-333333333333';
const SECRET = process.env.JWT_SECRET;

function makeApp(db, role = 'HOITAJA', reverseGeocode = async () => null, socketTracker = { setNurseLocation() {}, clearNurseLocation() {}, getActiveLocations: () => [] }) {
  const auth = createAuthMiddleware({ db, secret: SECRET });
  const emitted = [];
  const app = express();
  app.use(express.json());
  app.use('/shifts', createShiftsRouter(
    { to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }) },
    socketTracker,
    { prisma: db, authMiddleware: auth, adminOnly: (req, res, next) => req.user.role === 'ADMIN' ? next() : res.sendStatus(403), reverseGeocode }
  ));
  const id = role === 'ADMIN' ? ADMIN_ID : NURSE_ID;
  return { app, emitted, token: jwt.sign({ id, authVersion: 0 }, SECRET, { expiresIn: '1h' }) };
}

function userDatabase() {
  return {
    user: { findUnique: async ({ where }) => ({ id: where.id, username: where.id === ADMIN_ID ? 'admin' : 'worker', name: 'Test User', role: where.id === ADMIN_ID ? 'ADMIN' : 'HOITAJA', mustChangePin: false, authVersion: 0 }) }
  };
}

test('active shift endpoint returns only the caller active record in the expected response shape', async () => {
  const active = { id: SHIFT_ID, isActive: true, endTime: null, startTime: new Date() };
  let olderLookup = false;
  const db = {
    ...userDatabase(),
    workShift: {
      findFirst: async ({ where, orderBy, select }) => {
        if (where.isActive === true) {
          assert.equal(where.userId, NURSE_ID);
          assert.equal(where.endTime, null);
          assert.deepEqual(orderBy, [{ startTime: 'desc' }, { id: 'desc' }]);
          assert.equal(select.isActive, true);
          assert.equal(select.endTime, true);
          return active;
        }
        olderLookup = true;
        return null;
      },
      findMany: async () => []
    }
  };
  const { app, token } = makeApp(db);
  const response = await request(app).get('/shifts/my').set('Authorization', `Bearer ${token}`);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    activeShift: { ...active, startTime: active.startTime.toISOString() },
    history: [], hasOlderShifts: false, historyCursor: null
  });
  assert.equal(olderLookup, true);
});

test('shift start requires a real valid coordinate pair and persists server timestamp', async () => {
  let txCalls = 0;
  let created;
  const db = {
    ...userDatabase(),
    $transaction: async (callback, options) => {
      txCalls++;
      assert.equal(options.isolationLevel, 'Serializable');
      return callback({ workShift: {
        findFirst: async () => null,
        create: async ({ data }) => (created = { id: 'shift-1', startTime: new Date(), ...data })
      } });
    }
  };
  const { app, token } = makeApp(db);
  const invalid = await request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`).send({ lat: 100, lng: 24 });
  assert.equal(invalid.status, 400);
  assert.equal(txCalls, 0);
  const response = await request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`).send({ lat: 60.17, lng: 24.94, timestamp: Date.now(), simulated: true });
  assert.equal(response.status, 201);
  assert.equal(created.startLat, 60.17);
  assert.equal(created.startLng, 24.94);
  assert.equal(created.userId, NURSE_ID);
  assert.equal(created.isActive, true);
  assert.ok(created.startTime instanceof Date);
});

test('a repeated shift start reuses the active shift instead of creating another', async () => {
  const active = { id: 'existing', userId: NURSE_ID, isActive: true, startTime: new Date() };
  let creates = 0;
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => callback({ workShift: {
      findFirst: async () => active,
      create: async () => { creates++; throw new Error('must not create'); }
    } })
  };
  const locations = [];
  const { app, token } = makeApp(db, 'HOITAJA', async () => null, {
    setNurseLocation: (...args) => locations.push(args), clearNurseLocation() {}, getActiveLocations: () => []
  });
  const response = await request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`).send({ lat: 60.17, lng: 24.94, timestamp: Date.now() });
  assert.equal(response.status, 200);
  assert.equal(response.body.id, 'existing');
  assert.equal(creates, 0);
  assert.equal(locations.length, 0);
});

test('a concurrent serializable start returns the shift committed by the competing request', async () => {
  const active = { id: SHIFT_ID, userId: NURSE_ID, isActive: true, endTime: null, startTime: new Date() };
  const db = {
    ...userDatabase(),
    $transaction: async () => { const error = new Error('serialization conflict'); error.code = 'P2034'; throw error; },
    workShift: { findFirst: async ({ where }) => {
      assert.deepEqual(where, { userId: NURSE_ID, isActive: true, endTime: null });
      return active;
    } }
  };
  const { app, token } = makeApp(db);
  const response = await request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`)
    .send({ lat: 60.17, lng: 24.94, timestamp: Date.now() });
  assert.equal(response.status, 200);
  assert.equal(response.body.id, SHIFT_ID);
  assert.equal(response.body.isActive, true);
});

test('a stale start retry cannot re-stamp its old coordinate as a live location', async () => {
  const active = { id: 'existing', userId: NURSE_ID, isActive: true, startTime: new Date() };
  let txCalls = 0;
  const locations = [];
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => {
      txCalls++;
      return callback({ workShift: { findFirst: async () => active, create: async () => { throw new Error('must not create'); } } });
    }
  };
  const { app, token } = makeApp(db, 'HOITAJA', async () => null, {
    setNurseLocation: (...args) => locations.push(args), clearNurseLocation() {}, getActiveLocations: () => []
  });
  const response = await request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`)
    .send({ lat: 60.17, lng: 24.94, timestamp: Date.now() - 120_001 });
  assert.equal(response.status, 400);
  assert.equal(txCalls, 0);
  assert.equal(locations.length, 0);
});

test('end shift stores end time, permits missing final GPS, and rejects invalid coordinates', async () => {
  let shift = { id: SHIFT_ID, userId: NURSE_ID, isActive: true, startTime: new Date('2026-12-23T08:00:00Z') };
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => callback({ workShift: {
      findFirst: async () => shift?.isActive ? shift : null,
      updateMany: async ({ data }) => { shift = { ...shift, ...data }; return { count: 1 }; },
      findUnique: async () => shift
    } })
  };
  const { app, emitted, token } = makeApp(db);
  const invalid = await request(app).post('/shifts/end').set('Authorization', `Bearer ${token}`).send({ lat: 60, lng: 200 });
  assert.equal(invalid.status, 400);
  const response = await request(app).post('/shifts/end').set('Authorization', `Bearer ${token}`).send({ shiftId: SHIFT_ID });
  assert.equal(response.status, 200);
  assert.equal(response.body.isActive, false);
  assert.equal(response.body.endLat, null);
  assert.ok(response.body.endTime);
  assert.equal(emitted.some((item) => item.room === `user_${NURSE_ID}` && item.event === 'shift_ended'), true);
});

test('ending a shift requires the backend-confirmed active shift id and cannot end a different shift', async () => {
  let updates = 0;
  const active = { id: SHIFT_ID, userId: NURSE_ID, isActive: true, endTime: null };
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => callback({ workShift: {
      findFirst: async ({ where }) => {
        assert.equal(where.userId, NURSE_ID);
        assert.equal(where.isActive, true);
        assert.equal(where.endTime, null);
        return where.id === active.id && active.isActive ? active : null;
      },
      updateMany: async ({ where }) => {
        assert.equal(where.id, SHIFT_ID);
        assert.equal(where.userId, NURSE_ID);
        assert.equal(where.isActive, true);
        assert.equal(where.endTime, null);
        updates++;
        return { count: 1 };
      },
      findUnique: async () => ({ ...active, isActive: false })
    } })
  };
  const { app, token } = makeApp(db);
  const missingId = await request(app).post('/shifts/end').set('Authorization', `Bearer ${token}`).send({});
  assert.equal(missingId.status, 400);
  const staleId = await request(app).post('/shifts/end').set('Authorization', `Bearer ${token}`).send({ shiftId: '44444444-4444-4444-8444-444444444444' });
  assert.equal(staleId.status, 409);
  assert.equal(updates, 0);
});

test('shift start and end still succeed when address provider is unavailable; no lookup for idempotent starts', async () => {
  let shift = null;
  let lookups = 0;
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => callback({ workShift: {
      findFirst: async () => shift?.isActive ? shift : null,
      create: async ({ data }) => (shift = { id: SHIFT_ID, startTime: new Date(), ...data }),
      updateMany: async ({ data }) => { shift = { ...shift, ...data }; return { count: 1 }; },
      findUnique: async () => shift
    } })
  };
  const { app, token } = makeApp(db, 'HOITAJA', async () => { lookups++; throw new Error('provider unavailable'); });
  const start = () => request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`).send({ lat: 60.17, lng: 24.94, timestamp: Date.now() });
  assert.equal((await start()).status, 201);
  assert.equal((await start()).status, 200);
  assert.equal(lookups, 1);
  const end = await request(app).post('/shifts/end').set('Authorization', `Bearer ${token}`).send({ shiftId: SHIFT_ID, lat: 60.18, lng: 24.95 });
  assert.equal(end.status, 200);
  assert.equal(end.body.isActive, false);
  assert.equal(end.body.endLat, 60.18);
  assert.equal(lookups, 2);
});

test('a successful Digitransit result is persisted with the corresponding shift endpoint', async () => {
  let shift = null;
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => callback({ workShift: {
      findFirst: async () => shift?.isActive ? shift : null,
      create: async ({ data }) => (shift = { id: SHIFT_ID, startTime: new Date(), ...data }),
      updateMany: async ({ data }) => { shift = { ...shift, ...data }; return { count: 1 }; },
      findUnique: async () => shift
    } }),
    workShift: { update: async ({ data }) => (shift = { ...shift, ...data }) }
  };
  const retrievedAt = new Date('2026-12-23T10:00:00.000Z');
  const { app, token } = makeApp(db, 'HOITAJA', async () => ({
    address: 'Mannerheimintie 1, Helsinki', source: 'openaddresses', retrievedAt
  }));
  const started = await request(app).post('/shifts/start').set('Authorization', `Bearer ${token}`).send({ lat: 60.17, lng: 24.94, timestamp: Date.now() });
  assert.equal(started.status, 201);
  assert.equal(started.body.startAddress, 'Mannerheimintie 1, Helsinki');
  assert.equal(started.body.startAddressSource, 'openaddresses');
  assert.equal(new Date(started.body.startAddressRetrievedAt).toISOString(), retrievedAt.toISOString());

  const ended = await request(app).post('/shifts/end').set('Authorization', `Bearer ${token}`).send({ shiftId: started.body.id, lat: 60.18, lng: 24.95 });
  assert.equal(ended.status, 200);
  assert.equal(ended.body.endAddress, 'Mannerheimintie 1, Helsinki');
  assert.equal(ended.body.endLat, 60.18);
});

test('only an administrator can force-end an active worker shift and emit the GPS stop event', async () => {
  let shift = { id: 'shift-force', userId: NURSE_ID, isActive: true, startTime: new Date() };
  const db = {
    ...userDatabase(),
    $transaction: async (callback) => callback({ workShift: {
      findFirst: async () => shift?.isActive ? shift : null,
      updateMany: async ({ data }) => { shift = { ...shift, ...data }; return { count: 1 }; },
      findUnique: async () => shift
    } })
  };
  const worker = makeApp(db, 'HOITAJA');
  const denied = await request(worker.app).post(`/shifts/admin/${NURSE_ID}/end`).set('Authorization', `Bearer ${worker.token}`);
  assert.equal(denied.status, 403);

  const admin = makeApp(db, 'ADMIN');
  const ended = await request(admin.app).post(`/shifts/admin/${NURSE_ID}/end`).set('Authorization', `Bearer ${admin.token}`);
  assert.equal(ended.status, 200);
  assert.equal(ended.body.isActive, false);
  assert.equal(ended.body.endLat, null);
  assert.equal(ended.body.forceEndedByAdminId, ADMIN_ID);
  assert.ok(ended.body.forceEndedAt);
  assert.equal(admin.emitted.some((item) => item.room === `user_${NURSE_ID}` && item.event === 'shift_ended'), true);
});

test('Helsinki report boundaries and durations cover spring and autumn clock changes', async () => {
  const { helsinkiMidnight } = createShiftsRouter;
  assert.equal(helsinkiMidnight('2026-03-29').toISOString(), '2026-03-28T22:00:00.000Z');
  assert.equal(helsinkiMidnight('2026-03-30').toISOString(), '2026-03-29T21:00:00.000Z');
  assert.equal(helsinkiMidnight('2026-10-25').toISOString(), '2026-10-24T21:00:00.000Z');
  assert.equal(helsinkiMidnight('2026-10-26').toISOString(), '2026-10-25T22:00:00.000Z');

  for (const [day, start, end, expectedMinutes] of [
    ['2026-03-29', '2026-03-28T22:00:00.000Z', '2026-03-29T21:00:00.000Z', 23 * 60],
    ['2026-10-25', '2026-10-24T21:00:00.000Z', '2026-10-25T22:00:00.000Z', 25 * 60]
  ]) {
    const db = {
      ...userDatabase(),
      workShift: { findMany: async () => [{
        id: `dst-${day}`, userId: NURSE_ID, startTime: new Date(start), endTime: new Date(end), isActive: false,
        user: { id: NURSE_ID, name: 'Aino Hoitaja', username: 'aino' }
      }] }
    };
    const { app, token } = makeApp(db, 'ADMIN');
    const response = await request(app).get(`/shifts/report?from=${day}&to=${day}`).set('Authorization', `Bearer ${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.shifts[0].durationMinutes, expectedMinutes);
    assert.equal(response.body.totalMinutes, expectedMinutes);
  }
});

test('worker history is limited to the caller and supports older pages', async () => {
  const calls = [];
  const db = {
    ...userDatabase(),
    workShift: {
      findFirst: async (args) => { calls.push(args); return args.select ? { id: 'older' } : null; },
      findMany: async (args) => { calls.push(args); return [{ id: 'recent', startTime: new Date() }]; }
    }
  };
  const { app, token } = makeApp(db);
  const first = await request(app).get('/shifts/my').set('Authorization', `Bearer ${token}`);
  assert.equal(first.status, 200);
  assert.equal(first.body.hasOlderShifts, true);
  assert.ok(calls.some((call) => call.where?.userId === NURSE_ID));

  const older = await request(app).get('/shifts/my?olderThan=2026-12-20T08%3A00%3A00.000Z&olderThanId=33333333-3333-4333-8333-333333333333')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(older.status, 200);
  assert.equal(older.body.history[0].id, 'recent');
  const invalid = await request(app).get('/shifts/my?olderThan=bad').set('Authorization', `Bearer ${token}`);
  assert.equal(invalid.status, 400);
});

test('admin report filters by name and date, totals shift duration, and denies workers', async () => {
  let query;
  const db = {
    ...userDatabase(),
    workShift: { findMany: async (args) => { query = args; return [
      { id: 'shift-1', userId: NURSE_ID, startTime: new Date('2026-12-23T08:00:00Z'), endTime: new Date('2026-12-23T16:30:00Z'), isActive: false, user: { id: NURSE_ID, name: 'Aino Hoitaja', username: 'aino' } },
      { id: 'shift-crossing-range', userId: NURSE_ID, startTime: new Date('2026-11-30T21:00:00Z'), endTime: new Date('2026-11-30T23:00:00Z'), isActive: false, user: { id: NURSE_ID, name: 'Aino Hoitaja', username: 'aino' } }
    ]; } }
  };
  const worker = makeApp(db, 'HOITAJA');
  const denied = await request(worker.app).get('/shifts/report').set('Authorization', `Bearer ${worker.token}`);
  assert.equal(denied.status, 403);

  const admin = makeApp(db, 'ADMIN');
  const response = await request(admin.app).get('/shifts/report?from=2026-12-01&to=2026-12-31&name=Aino')
    .set('Authorization', `Bearer ${admin.token}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.totalMinutes, 570);
  assert.equal(response.body.shifts[0].durationMinutes, 510);
  assert.equal(response.body.shifts[1].durationMinutes, 60);
  assert.equal(query.where.user.name.contains, 'Aino');
  assert.equal(query.where.startTime.lt.toISOString(), '2026-12-31T22:00:00.000Z');
  assert.equal(query.where.OR[1].endTime.gt.toISOString(), '2026-11-30T22:00:00.000Z');
});
