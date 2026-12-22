process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getInitialAdminPin, provisionInitialAdmin, BCRYPT_ROUNDS } = require('../prisma/provision-admin');
const { createAuthMiddleware } = require('../src/middleware/auth');
const createAuthRouter = require('../src/routes/auth');
const createPushRouter = require('../src/routes/push');
const { setupSocket } = require('../src/socket');

function randomTestPin() {
  return String(100000 + Math.floor(Math.random() * 900000));
}

test('initial admin provisioning validates first and creates one forced-change admin', async () => {
  const initialPin = randomTestPin();
  let txCalls = 0;
  let createArgs;
  const db = {
    $transaction: async (callback, options) => {
      txCalls++;
      assert.equal(options.isolationLevel, 'Serializable');
      return callback({
        user: {
          findFirst: async () => null,
          findUnique: async () => null,
          create: async (args) => { createArgs = args; return { id: 'admin-id' }; }
        }
      });
    }
  };
  const result = await provisionInitialAdmin({ db, pin: initialPin, hashPin: async (pin, rounds) => `bcrypt:${rounds}:${pin}` });
  assert.deepEqual(result, { created: true, username: 'admin' });
  assert.equal(txCalls, 1);
  assert.equal(createArgs.data.username, 'admin');
  assert.equal(createArgs.data.role, 'ADMIN');
  assert.equal(createArgs.data.mustChangePin, true);
  assert.equal(createArgs.data.authVersion, 0);
  assert.equal(createArgs.data.pinCode, `bcrypt:${BCRYPT_ROUNDS}:${initialPin}`);
});

test('missing or invalid initial administrator PIN fails before database operations', async () => {
  let txCalls = 0;
  const db = { $transaction: async () => { txCalls++; } };
  assert.throws(() => getInitialAdminPin(''));
  assert.throws(() => getInitialAdminPin('12x4'));
  await assert.rejects(provisionInitialAdmin({ db, pin: '12x4' }));
  await assert.rejects(provisionInitialAdmin({ db, pin: '' }));
  assert.equal(txCalls, 0);
});

test('existing administrator or reserved username is never changed', async () => {
  const pin = randomTestPin();
  let creates = 0;
  let updates = 0;
  const existingAdminDb = {
    $transaction: (callback) => callback({
      user: {
        findFirst: async () => ({ id: 'existing-admin' }),
        findUnique: async () => null,
        create: async () => { creates++; },
        update: async () => { updates++; }
      }
    })
  };
  const adminResult = await provisionInitialAdmin({ db: existingAdminDb, pin });
  assert.equal(adminResult.created, false);

  const reservedUsernameDb = {
    $transaction: (callback) => callback({
      user: {
        findFirst: async () => null,
        findUnique: async () => ({ id: 'existing-user' }),
        create: async () => { creates++; },
        update: async () => { updates++; }
      }
    })
  };
  const usernameResult = await provisionInitialAdmin({ db: reservedUsernameDb, pin });
  assert.equal(usernameResult.created, false);
  assert.equal(creates, 0);
  assert.equal(updates, 0);
});

function makeMemoryUser(initialPin, { mustChangePin = true, role = 'ADMIN' } = {}) {
  const state = {
    id: 'provisioned-admin-id',
    username: 'admin',
    name: 'RosaHoiva Administrator',
    title: 'Administrator',
    phone: null,
    role,
    pinCode: bcrypt.hashSync(initialPin, BCRYPT_ROUNDS),
    mustChangePin,
    authVersion: 0
  };
  const db = {
    user: {
      findUnique: async ({ where }) => {
        if (where.id === state.id || where.username === state.username) return { ...state };
        return null;
      },
      updateMany: async ({ where, data }) => {
        if (where.id !== state.id || where.pinCode !== state.pinCode || where.authVersion !== state.authVersion) {
          return { count: 0 };
        }
        state.pinCode = data.pinCode;
        state.mustChangePin = data.mustChangePin;
        state.authVersion += data.authVersion.increment;
        return { count: 1 };
      }
    }
  };
  return { db, state };
}

test('temporary PIN login is gated; successful PIN change invalidates old token and PIN', async () => {
  const initialPin = randomTestPin();
  let newPin = randomTestPin();
  while (newPin === initialPin) newPin = randomTestPin();
  const { db, state } = makeMemoryUser(initialPin);
  const secret = process.env.JWT_SECRET;
  const auth = createAuthMiddleware({ db, secret });
  const pinChangeAuth = createAuthMiddleware({ db, secret, allowMustChangePin: true });
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthRouter({ db, secret, auth, pinChangeAuth }));
  app.use('/api/push', createPushRouter('public-vapid-key', { prisma: db, authMiddleware: auth }));
  app.get('/api/shifts', auth, (_req, res) => res.json({ ok: true }));
  app.get('/api/absences', auth, (_req, res) => res.json({ ok: true }));

  const login = await request(app).post('/api/auth/login').send({ username: 'admin', pinCode: initialPin });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePin, true);
  const oldToken = login.body.token;
  assert.equal(jwt.verify(oldToken, secret).authVersion, 0);

  const blockedShift = await request(app).get('/api/shifts').set('Authorization', `Bearer ${oldToken}`);
  const blockedAbsence = await request(app).get('/api/absences').set('Authorization', `Bearer ${oldToken}`);
  assert.equal(blockedShift.status, 403);
  assert.equal(blockedShift.body.code, 'PIN_CHANGE_REQUIRED');
  assert.equal(blockedAbsence.status, 403);
  const blockedPushKey = await request(app).get('/api/push/vapid-public-key').set('Authorization', `Bearer ${oldToken}`);
  assert.equal(blockedPushKey.status, 403);

  const badOldPin = await request(app).post('/api/auth/change-pin')
    .set('Authorization', `Bearer ${oldToken}`).send({ oldPin: randomTestPin(), newPin });
  assert.equal(badOldPin.status, 401);
  assert.equal(state.mustChangePin, true);

  const changed = await request(app).post('/api/auth/change-pin')
    .set('Authorization', `Bearer ${oldToken}`).send({ oldPin: initialPin, newPin });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.user.mustChangePin, false);
  assert.equal(jwt.verify(changed.body.token, secret).authVersion, 1);
  assert.equal(state.mustChangePin, false);
  assert.equal(state.authVersion, 1);

  const oldTokenAfterChange = await request(app).get('/api/shifts').set('Authorization', `Bearer ${oldToken}`);
  assert.equal(oldTokenAfterChange.status, 401);
  const oldPinLogin = await request(app).post('/api/auth/login').send({ username: 'admin', pinCode: initialPin });
  const newPinLogin = await request(app).post('/api/auth/login').send({ username: 'admin', pinCode: newPin });
  assert.equal(oldPinLogin.status, 401);
  assert.equal(newPinLogin.status, 200);
  assert.equal(newPinLogin.body.user.mustChangePin, false);
});

test('existing users with default flags retain normal access and are not forced to change PIN', async () => {
  const existingPin = randomTestPin();
  const { db } = makeMemoryUser(existingPin, { mustChangePin: false, role: 'HOITAJA' });
  const secret = process.env.JWT_SECRET;
  const app = express();
  app.use(express.json());
  const auth = createAuthMiddleware({ db, secret });
  app.use('/api/auth', createAuthRouter({ db, secret, auth }));
  app.get('/api/shifts', auth, (_req, res) => res.json({ ok: true }));
  const login = await request(app).post('/api/auth/login').send({ username: 'admin', pinCode: existingPin });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePin, false);
  const shifts = await request(app).get('/api/shifts').set('Authorization', `Bearer ${login.body.token}`);
  assert.equal(shifts.status, 200);
});

test('Socket.IO rejects a valid token while the account must change its PIN', async () => {
  const pin = randomTestPin();
  const { db } = makeMemoryUser(pin, { mustChangePin: true });
  const secret = process.env.JWT_SECRET;
  const token = jwt.sign({ id: 'provisioned-admin-id', authVersion: 0 }, secret, { expiresIn: '1h' });
  let middleware;
  const io = { use(fn) { middleware = fn; }, on() {} };
  setupSocket(io, { db, secret });
  let socketError;
  await new Promise((resolve) => middleware({ handshake: { auth: { token } } }, (err) => { socketError = err; resolve(); }));
  assert.equal(socketError?.message, 'PIN_CHANGE_REQUIRED');
});

function makeConnectedSocketHarness(db, userId, role = 'HOITAJA') {
  const sockets = [];
  const io = {
    use(fn) { this.middleware = fn; },
    on(name, fn) { if (name === 'connection') this.connection = fn; },
    to() { return { emit() {} }; },
    in(room) {
      return { fetchSockets: async () => sockets.filter((socket) => socket.rooms.has(room) && !socket.disconnected) };
    }
  };
  const secret = process.env.JWT_SECRET;
  setupSocket(io, { db, secret });

  async function connect(tokenUserId = userId) {
    const token = jwt.sign({ id: tokenUserId, authVersion: db.users.get(tokenUserId)?.authVersion ?? 0 }, secret, { expiresIn: '1h' });
    const handlers = new Map();
    const socket = {
      handshake: { auth: { token } },
      handlers,
      rooms: new Set(),
      emitted: [],
      disconnected: false,
      authVersion: undefined,
      join(room) { this.rooms.add(room); },
      on(event, handler) { handlers.set(event, handler); },
      emit(event, payload) { this.emitted.push({ event, payload }); },
      disconnect() { this.disconnected = true; },
      async trigger(event, payload) { return handlers.get(event)?.(payload); }
    };
    const error = await new Promise((resolve) => io.middleware(socket, resolve));
    if (error) return { error, socket };
    io.connection(socket);
    sockets.push(socket);
    return { socket };
  }
  return { connect, sockets };
}

function makeSocketDb() {
  const users = new Map();
  const messages = [];
  return {
    users,
    messages,
    user: {
      findUnique: async ({ where }) => users.has(where.id) ? { ...users.get(where.id) } : null
    },
    chatMessage: {
      create: async ({ data }) => {
        const message = { id: `m${messages.length + 1}`, ...data };
        messages.push(message);
        return message;
      }
    }
  };
}

test('established authenticated user can send an authorized message using socket identity', async () => {
  const receiverId = '22222222-2222-4222-8222-222222222222';
  const db = makeSocketDb();
  db.users.set('sender', { id: 'sender', username: 'worker', name: 'Worker', role: 'HOITAJA', mustChangePin: false, authVersion: 0 });
  db.users.set(receiverId, { id: receiverId, username: 'admin', name: 'Admin', role: 'ADMIN', mustChangePin: false, authVersion: 0 });
  const harness = makeConnectedSocketHarness(db, 'sender');
  const { socket } = await harness.connect();
  const { socket: recipient } = await harness.connect(receiverId);
  const sent = await socket.trigger('send_chat_message', { receiverId, senderId: receiverId, text: 'Hello' });
  assert.equal(sent, true);
  assert.equal(db.messages.length, 1);
  assert.equal(db.messages[0].senderId, 'sender');
  assert.equal(db.messages[0].receiverId, receiverId);
  assert.equal(recipient.emitted.some((item) => item.event === 'chat_message'), true);
});

test('pending-PIN user cannot send messages on an established socket', async () => {
  const db = makeSocketDb();
  db.users.set('sender', { id: 'sender', username: 'worker', name: 'Worker', role: 'HOITAJA', mustChangePin: false, authVersion: 0 });
  const harness = makeConnectedSocketHarness(db, 'sender');
  const { socket } = await harness.connect();
  db.users.get('sender').mustChangePin = true;
  const sent = await socket.trigger('send_chat_message', { receiverId: '22222222-2222-4222-8222-222222222222', text: 'Hello' });
  assert.equal(sent, false);
  assert.equal(socket.disconnected, true);
  assert.equal(db.messages.length, 0);
});

test('pending-PIN user is disconnected before receiving a chat message', async () => {
  const receiverId = '22222222-2222-4222-8222-222222222222';
  const db = makeSocketDb();
  db.users.set('sender', { id: 'sender', username: 'worker', name: 'Worker', role: 'HOITAJA', mustChangePin: false, authVersion: 0 });
  db.users.set(receiverId, { id: receiverId, username: 'admin', name: 'Admin', role: 'ADMIN', mustChangePin: false, authVersion: 0 });
  const harness = makeConnectedSocketHarness(db, 'sender');
  const { socket: sender } = await harness.connect();
  const { socket: receiver } = await harness.connect(receiverId);
  db.users.get(receiverId).mustChangePin = true;

  const sent = await sender.trigger('send_chat_message', { receiverId, text: 'Hello' });
  assert.equal(sent, false);
  assert.equal(receiver.disconnected, true);
  assert.equal(db.messages.length, 0);
  assert.equal(receiver.emitted.some((item) => item.event === 'chat_message'), false);
});

test('socket connected before PIN change is disconnected and cannot send with old authVersion', async () => {
  const db = makeSocketDb();
  db.users.set('sender', { id: 'sender', username: 'worker', name: 'Worker', role: 'HOITAJA', mustChangePin: false, authVersion: 0 });
  const harness = makeConnectedSocketHarness(db, 'sender');
  const { socket } = await harness.connect();
  db.users.get('sender').authVersion = 1;
  const sent = await socket.trigger('send_chat_message', { receiverId: '22222222-2222-4222-8222-222222222222', text: 'Hello' });
  assert.equal(sent, false);
  assert.equal(socket.disconnected, true);
  assert.equal(db.messages.length, 0);
});

test('deleted or role-changed users cannot continue using established sockets', async () => {
  for (const change of ['delete', 'role']) {
    const db = makeSocketDb();
    db.users.set('sender', { id: 'sender', username: 'worker', name: 'Worker', role: 'HOITAJA', mustChangePin: false, authVersion: 0 });
    const harness = makeConnectedSocketHarness(db, 'sender');
    const { socket } = await harness.connect();
    if (change === 'delete') db.users.delete('sender');
    else db.users.get('sender').role = 'ADMIN';
    const sent = await socket.trigger('send_chat_message', { receiverId: '22222222-2222-4222-8222-222222222222', text: 'Hello' });
    assert.equal(sent, false);
    assert.equal(socket.disconnected, true);
    assert.equal(db.messages.length, 0);
  }
});
