const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../prisma');
const {
  authMiddleware: defaultAuth,
  pinChangeAuthMiddleware: defaultPinChangeAuth,
  JWT_SECRET
} = require('../middleware/auth');
const { createLoginRateLimiter } = require('../security/login-rate-limit');
const { isValidPin, normalizePin } = require('../security/pin-policy');

const USERNAME_PATTERN = /^[a-z0-9._-]{1,64}$/;
const BCRYPT_ROUNDS = 12;
const DUMMY_PIN_HASH = bcrypt.hashSync('invalid-pin-placeholder', BCRYPT_ROUNDS);

function createAuthRouter({
  db = prisma,
  secret = JWT_SECRET,
  auth = defaultAuth,
  pinChangeAuth = defaultPinChangeAuth,
  loginLimiter = createLoginRateLimiter(),
  pinChangeLimiter = createLoginRateLimiter({ maxByIp: 20, maxByAccount: 5 })
} = {}) {
  const router = express.Router();

  router.post('/login', async (req, res) => {
    try {
      const { username, pinCode } = req.body || {};
      const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const cleanPin = normalizePin(pinCode);
      if (!USERNAME_PATTERN.test(cleanUsername) || !isValidPin(cleanPin)) {
        return res.status(400).json({ error: 'Käyttäjätunnus ja PIN-koodi vaaditaan' });
      }

      const limit = loginLimiter.check(req.ip, cleanUsername);
      if (limit.limited) {
        res.set('Retry-After', String(limit.retryAfter));
        return res.status(429).json({ error: 'Liian monta kirjautumisyritystä. Yritä myöhemmin uudelleen.' });
      }

      const user = await db.user.findUnique({ where: { username: cleanUsername } });
      const pinMatches = await bcrypt.compare(cleanPin, user?.pinCode || DUMMY_PIN_HASH);
      if (!user || !pinMatches) {
        loginLimiter.recordFailure(req.ip, cleanUsername);
        return res.status(401).json({ error: 'Virheellinen tunnus tai PIN-koodi' });
      }
      loginLimiter.clearAccount(cleanUsername);

      const token = jwt.sign(
        { id: user.id, authVersion: user.authVersion ?? 0 },
        secret,
        { expiresIn: '12h', algorithm: 'HS256' }
      );
      return res.json({
        token,
        user: {
          id: user.id,
          username: user.username,
          name: user.name,
          title: user.title,
          phone: user.phone,
          role: user.role,
          mustChangePin: Boolean(user.mustChangePin)
        }
      });
    } catch (err) {
      console.error('Login request failed:', err.code || err.name || 'unknown');
      return res.status(500).json({ error: 'Kirjautuminen epäonnistui' });
    }
  });

  router.post('/change-pin', pinChangeAuth, async (req, res) => {
    const oldPin = normalizePin(req.body?.oldPin);
    const newPin = normalizePin(req.body?.newPin);
    if (!isValidPin(oldPin) || !isValidPin(newPin)) {
      return res.status(400).json({ error: 'Vanhan ja uuden PIN-koodin tulee olla 4–8 numeroa' });
    }
    if (oldPin === newPin) return res.status(400).json({ error: 'Uuden PIN-koodin tulee olla eri kuin vanha PIN-koodi' });

    const username = req.user.username;
    const limit = pinChangeLimiter.check(req.ip, username);
    if (limit.limited) {
      res.set('Retry-After', String(limit.retryAfter));
      return res.status(429).json({ error: 'Liian monta PIN-vaihtoyritystä. Yritä myöhemmin uudelleen.' });
    }

    try {
      const current = await db.user.findUnique({ where: { id: req.user.id } });
      if (!current || !(await bcrypt.compare(oldPin, current.pinCode))) {
        pinChangeLimiter.recordFailure(req.ip, username);
        return res.status(401).json({ error: 'Vanha PIN-koodi on virheellinen' });
      }

      const nextHash = await bcrypt.hash(newPin, BCRYPT_ROUNDS);
      const result = await db.user.updateMany({
        where: { id: current.id, pinCode: current.pinCode, authVersion: current.authVersion },
        data: { pinCode: nextHash, mustChangePin: false, authVersion: { increment: 1 } }
      });
      if (result.count !== 1) {
        return res.status(409).json({ error: 'PIN-koodia ei voitu vaihtaa. Kirjaudu uudelleen ja yritä uudelleen.' });
      }

      const authVersion = current.authVersion + 1;
      const token = jwt.sign(
        { id: current.id, authVersion },
        secret,
        { expiresIn: '12h', algorithm: 'HS256' }
      );
      pinChangeLimiter.clearAccount(username);
      return res.json({
        token,
        user: {
          id: current.id,
          username: current.username,
          name: current.name,
          title: current.title,
          phone: current.phone,
          role: current.role,
          mustChangePin: false
        }
      });
    } catch (err) {
      console.error('PIN change failed:', err.code || err.name || 'unknown');
      return res.status(500).json({ error: 'PIN-koodin vaihto epäonnistui' });
    }
  });

  router.get('/me', auth, async (req, res, next) => {
    try {
      const user = await db.user.findUnique({
        where: { id: req.user.id },
        select: { id: true, username: true, name: true, title: true, phone: true, role: true, mustChangePin: true }
      });
      if (!user) return res.status(404).json({ error: 'Käyttäjää ei löytynyt' });
      return res.json(user);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = createAuthRouter;
module.exports.BCRYPT_ROUNDS = BCRYPT_ROUNDS;
