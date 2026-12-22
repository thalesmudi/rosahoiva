const jwt = require('jsonwebtoken');
const prisma = require('../prisma');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || !JWT_SECRET.trim()) throw new Error('JWT_SECRET must be set in the backend environment');
if (JWT_SECRET.trim().length < 32) throw new Error('JWT_SECRET must contain at least 32 characters');

function createAuthMiddleware({ db = prisma, secret = JWT_SECRET, allowMustChangePin = false } = {}) {
  return async function authMiddleware(req, res, next) {
    const header = req.headers.authorization;
    const token = header && header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Kirjautuminen vaaditaan' });
    try {
      const claims = jwt.verify(token, secret, { algorithms: ['HS256'] });
      const user = await db.user.findUnique({
        where: { id: claims.id },
        select: { id: true, username: true, name: true, role: true, mustChangePin: true, authVersion: true }
      });
      if (!user || (claims.authVersion ?? 0) !== user.authVersion) {
        return res.status(401).json({ error: 'Istunto on vanhentunut tai virheellinen' });
      }
      req.user = user;
      if (user.mustChangePin && !allowMustChangePin) {
        return res.status(403).json({ error: 'Vaihda PIN-koodi ennen sovelluksen käyttöä', code: 'PIN_CHANGE_REQUIRED' });
      }
      return next();
    } catch (err) {
      if (err?.name !== 'JsonWebTokenError' && err?.name !== 'TokenExpiredError' && err?.name !== 'NotBeforeError') return next(err);
      return res.status(401).json({ error: 'Istunto on vanhentunut tai virheellinen' });
    }
  };
}

function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Vain ylläpitäjälle (ADMIN)' });
  return next();
}

module.exports = {
  authMiddleware: createAuthMiddleware(),
  pinChangeAuthMiddleware: createAuthMiddleware({ allowMustChangePin: true }),
  createAuthMiddleware,
  adminOnly,
  JWT_SECRET
};
