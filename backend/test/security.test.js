process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');

const { createLoginRateLimiter } = require('../src/security/login-rate-limit');
const { parseClientOrigins, parseTrustProxyHops, createOriginCallback } = require('../src/security/cors');
const { canMessage, validateChatMessage } = require('../src/security/chat-policy');
const createAuthRouter = require('../src/routes/auth');
const createChatRouter = require('../src/routes/chat');
const createInstructionsRouter = require('../src/routes/instructions');
const { resolveStoredFile, validUploadedContent } = require('../src/routes/instructions');
const { processChatMessage } = require('../src/socket');
const { createAuthMiddleware } = require('../src/middleware/auth');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const CARE_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_CARE_ID = '33333333-3333-4333-8333-333333333333';

test('HTTP referrer policy permits accurate cross-origin OSM tile requests', () => {
  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(serverSource, /referrerPolicy:\s*\{\s*policy:\s*'strict-origin-when-cross-origin'/);
});

function identityAuth(req, res, next) {
  if (!req.headers.authorization) return res.status(401).json({ error: 'auth required' });
  req.user = req.headers.authorization === 'Bearer admin'
    ? { id: ADMIN_ID, role: 'ADMIN', name: 'Admin' }
    : { id: CARE_ID, role: 'HOITAJA', name: 'Care worker' };
  return next();
}

test('login limiter applies temporary IP and account limits and resets after the window', () => {
  let now = 1000;
  const limiter = createLoginRateLimiter({ windowMs: 1000, maxByIp: 2, maxByAccount: 2, now: () => now });
  limiter.recordFailure('ip-one', 'worker');
  assert.equal(limiter.check('ip-one', 'worker').limited, false);
  limiter.recordFailure('ip-one', 'worker');
  assert.equal(limiter.check('ip-one', 'worker').limited, true);
  assert.equal(limiter.check('ip-two', 'worker').limited, true);
  now += 1001;
  assert.equal(limiter.check('ip-one', 'worker').limited, false);
});

test('login limiter bounds memory growth when requests use many account names', () => {
  const limiter = createLoginRateLimiter({ maxBuckets: 4 });
  assert.equal(limiter.check('ip-one', 'first').limited, false);
  assert.equal(limiter.check('ip-two', 'second').limited, false);
  assert.equal(limiter.check('ip-three', 'third').limited, true);
});

test('login endpoint returns 429 after repeated failures without revealing account existence', async () => {
  const app = express();
  app.use(express.json());
  app.use('/auth', createAuthRouter({
    db: { user: { findUnique: async () => null } },
    secret: process.env.JWT_SECRET,
    loginLimiter: createLoginRateLimiter({ maxByAccount: 2, maxByIp: 20 })
  }));
  const pinCode = String(1000 + Math.floor(Math.random() * 9000));
  const first = await request(app).post('/auth/login').send({ username: 'unknown1', pinCode });
  const second = await request(app).post('/auth/login').send({ username: 'unknown1', pinCode });
  const limited = await request(app).post('/auth/login').send({ username: 'unknown1', pinCode });
  const otherName = await request(app).post('/auth/login').send({ username: 'unknown2', pinCode });
  assert.equal(first.status, 401);
  assert.equal(second.status, 401);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.equal(otherName.status, 401);
  assert.equal(first.body.error, otherName.body.error);
});

test('JWT authentication uses the current database user and rejects expired tokens', async () => {
  const db = { user: { findUnique: async () => ({ id: ADMIN_ID, username: 'admin', name: 'Admin', role: 'HOITAJA', mustChangePin: false, authVersion: 0 }) } };
  const middleware = createAuthMiddleware({ db, secret: process.env.JWT_SECRET });
  const valid = jwt.sign({ id: ADMIN_ID }, process.env.JWT_SECRET, { expiresIn: '1h' });
  let user;
  await new Promise((resolve, reject) => middleware(
    { headers: { authorization: `Bearer ${valid}` } },
    { status: () => ({ json: (body) => reject(new Error(body.error)) }) },
    () => { user = true; resolve(); }
  ));
  assert.equal(user, true);
  const expired = jwt.sign({ id: ADMIN_ID }, process.env.JWT_SECRET, { expiresIn: -1 });
  const res = { statusCode: null, status(code) { this.statusCode = code; return this; }, json() { return this; } };
  await middleware({ headers: { authorization: `Bearer ${expired}` } }, res, () => assert.fail('expired JWT must not pass'));
  assert.equal(res.statusCode, 401);
});

test('chat role policy allows only admin-to-care-worker conversations', () => {
  assert.equal(canMessage('ADMIN', 'HOITAJA'), true);
  assert.equal(canMessage('HOITAJA', 'ADMIN'), true);
  assert.equal(canMessage('HOITAJA', 'HOITAJA'), false);
  assert.equal(validateChatMessage(CARE_ID, ' hello '), 'hello');
  assert.equal(validateChatMessage('not-an-id', 'hello'), null);
  assert.equal(validateChatMessage(CARE_ID, ' '), null);
  assert.equal(validateChatMessage(CARE_ID, 'x'.repeat(2001)), null);
});

test('socket chat rejects unauthorized recipient and never accepts a client sender ID', async () => {
  let writes = 0;
  const errorEvents = [];
  const emitted = [];
  const db = {
    user: { findUnique: async ({ where }) => ({ id: where.id, role: where.id === ADMIN_ID ? 'ADMIN' : 'HOITAJA', mustChangePin: false, authVersion: 0 }) },
    chatMessage: { create: async ({ data }) => { writes++; return { id: 'm1', ...data }; } }
  };
  const io = { to: (room) => ({ emit: (name, body) => emitted.push({ room, name, body }) }) };
  io.in = () => ({ fetchSockets: async () => [] });
  const socket = { user: { id: CARE_ID, role: 'HOITAJA' }, authVersion: 0, emit: (name, body) => errorEvents.push({ name, body }) };
  const denied = await processChatMessage({ io, socket, db, payload: { receiverId: OTHER_CARE_ID, senderId: OTHER_CARE_ID, text: 'hello' } });
  assert.equal(denied, false);
  assert.equal(writes, 0);
  assert.equal(errorEvents[0].name, 'chat_error');

  socket.user = { id: ADMIN_ID, role: 'ADMIN' };
  const allowed = await processChatMessage({ io, socket, db, payload: { receiverId: CARE_ID, senderId: OTHER_CARE_ID, text: 'hello' } });
  assert.equal(allowed, true);
  assert.equal(writes, 1);
  assert.equal(emitted.length, 0);
});

test('REST chat history prevents users from reading a disallowed peer conversation', async () => {
  const app = express();
  let messageQueryCount = 0;
  const db = {
    user: { findUnique: async ({ where }) => ({ id: where.id, role: where.id === ADMIN_ID ? 'ADMIN' : 'HOITAJA' }) },
    chatMessage: {
      updateMany: async () => { messageQueryCount++; },
      findMany: async () => { messageQueryCount++; return []; }
    }
  };
  app.use('/chat', createChatRouter({ prisma: db, authMiddleware: identityAuth }));
  const denied = await request(app).get(`/chat/${OTHER_CARE_ID}`).set('Authorization', 'Bearer care');
  const allowed = await request(app).get(`/chat/${ADMIN_ID}`).set('Authorization', 'Bearer care');
  assert.equal(denied.status, 404);
  assert.equal(allowed.status, 200);
  assert.equal(messageQueryCount, 2);
});

test('instruction files require authentication and authorized download succeeds', async (t) => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rosahoiva-upload-test-'));
  t.after(() => fs.rmSync(uploadDir, { recursive: true, force: true }));
  const filename = 'private-guide.pdf';
  fs.writeFileSync(path.join(uploadDir, filename), '%PDF-1.4 test document');
  const instruction = { id: 'guide-1', title: 'Guide', fileUrl: filename, fileName: 'Guide.pdf', fileType: 'application/pdf' };
  const app = express();
  app.use('/instructions', createInstructionsRouter({
    io: { emit() {}, to: () => ({ emit() {} }) },
    prisma: { instruction: { findUnique: async () => instruction } },
    authMiddleware: identityAuth,
    adminOnly: (_req, _res, next) => next(),
    uploadDir
  }));
  const denied = await request(app).get('/instructions/guide-1/file');
  const allowed = await request(app).get('/instructions/guide-1/file').set('Authorization', 'Bearer care');
  assert.equal(denied.status, 401);
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers['content-disposition'], /Guide\.pdf/);
  assert.match(allowed.body.toString(), /PDF-1.4/);
});

test('instruction upload validates file type, size, and returns no filesystem path', async (t) => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rosahoiva-upload-test-'));
  t.after(() => fs.rmSync(uploadDir, { recursive: true, force: true }));
  let saved;
  const app = express();
  app.use('/instructions', createInstructionsRouter({
    io: { emit() {}, to: () => ({ emit() {} }) },
    prisma: { instruction: { create: async ({ data }) => (saved = { ...data, id: data.id, receipts: [] }) } },
    authMiddleware: identityAuth,
    adminOnly: (req, res, next) => req.user.role === 'ADMIN' ? next() : res.sendStatus(403),
    uploadDir
  }));
  const invalidType = await request(app).post('/instructions').set('Authorization', 'Bearer admin')
    .field('title', 'Guide').attach('file', Buffer.from('not pdf'), { filename: 'bad.pdf', contentType: 'text/plain' });
  assert.equal(invalidType.status, 400);

  const invalidPdfContent = await request(app).post('/instructions').set('Authorization', 'Bearer admin')
    .field('title', 'Guide').attach('file', Buffer.from('not a pdf'), { filename: 'fake.pdf', contentType: 'application/pdf' });
  assert.equal(invalidPdfContent.status, 400);

  const oversized = await request(app).post('/instructions').set('Authorization', 'Bearer admin')
    .field('title', 'Guide').attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), { filename: 'large.txt', contentType: 'text/plain' });
  assert.equal(oversized.status, 413);

  const accepted = await request(app).post('/instructions').set('Authorization', 'Bearer admin')
    .field('title', 'Guide').attach('file', Buffer.from('safe content'), { filename: '../../guide.txt', contentType: 'text/plain' });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.fileUrl, `/api/instructions/${accepted.body.id}/file`);
  assert.equal(accepted.body.fileName, 'guide.txt');
  assert.equal(JSON.stringify(accepted.body).includes(uploadDir), false);
  assert.ok(saved.fileUrl.endsWith('.txt'));
  assert.equal(validUploadedContent(path.join(uploadDir, saved.fileUrl), 'guide.txt'), true);
  assert.equal(resolveStoredFile('../../outside.txt', uploadDir), null);
  assert.equal(resolveStoredFile('/uploads/legacy.txt', uploadDir), path.join(uploadDir, 'legacy.txt'));
});

test('CORS configuration is exact and proxy trust must be explicit in production', () => {
  assert.deepEqual(parseClientOrigins({ nodeEnv: 'development', configuredOrigins: '' }), ['http://localhost:5173']);
  assert.deepEqual(parseClientOrigins({ nodeEnv: 'production', configuredOrigins: 'https://app.example,https://admin.example' }), ['https://app.example', 'https://admin.example']);
  assert.throws(() => parseClientOrigins({ nodeEnv: 'production', configuredOrigins: '' }));
  assert.throws(() => parseClientOrigins({ nodeEnv: 'production', configuredOrigins: 'https://app.example/path' }));
  assert.equal(parseTrustProxyHops({ nodeEnv: 'production', configuredHops: '1' }), 1);
  assert.throws(() => parseTrustProxyHops({ nodeEnv: 'production' }));
  assert.throws(() => parseTrustProxyHops({ nodeEnv: 'production', configuredHops: '999' }));
  const callback = createOriginCallback(['https://app.example']);
  let allowed;
  callback('https://app.example', (_error, value) => { allowed = value; });
  assert.equal(allowed, true);
  callback('https://attacker.example', (_error, value) => { allowed = value; });
  assert.equal(allowed, false);
  callback(undefined, (_error, value) => { allowed = value; });
  assert.equal(allowed, true);
});
