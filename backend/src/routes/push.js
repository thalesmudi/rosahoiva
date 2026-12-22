const express = require('express');
const defaultPrisma = require('../prisma');
const { authMiddleware: defaultAuth } = require('../middleware/auth');

function createPushRouter(vapidPublicKey, { prisma = defaultPrisma, authMiddleware = defaultAuth } = {}) {
  const router = express.Router();

  // GET /api/push/vapid-public-key - Palauta VAPID-julkinen avain selaimelle
  router.get('/vapid-public-key', authMiddleware, (req, res) => {
    res.json({ publicKey: vapidPublicKey });
  });

  // POST /api/push/subscribe - Tallenna Web Push -tilaus tietokantaan
  router.post('/subscribe', authMiddleware, async (req, res) => {
    const { endpoint, keys } = req.body || {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return res.status(400).json({ error: 'Virheellinen Push-tilaus' });
    }

    const sub = await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: {
        userId: req.user.id,
        p256dh: keys.p256dh,
        auth: keys.auth
      },
      create: {
        userId: req.user.id,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth
      }
    });

    return res.status(201).json({ subscribed: true, id: sub.id });
  });

  // POST /api/push/unsubscribe - Poista Push-tilaus
  router.post('/unsubscribe', authMiddleware, async (req, res) => {
    const { endpoint } = req.body || {};
    if (endpoint) {
      await prisma.pushSubscription.deleteMany({
        where: { endpoint, userId: req.user.id }
      });
    }
    res.json({ unsubscribed: true });
  });

  return router;
}

module.exports = createPushRouter;
