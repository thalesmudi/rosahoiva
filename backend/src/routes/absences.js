const express = require('express');
const prisma = require('../prisma');
const { authMiddleware, adminOnly } = require('../middleware/auth');
const { webpush } = require('../vapid');

function createAbsencesRouter(io) {
  const router = express.Router();

  // GET /api/absences - Hoitaja näkee omansa, Admin näkee kaikki
  router.get('/', authMiddleware, async (req, res) => {
    const where = req.user.role === 'ADMIN' ? {} : { userId: req.user.id };
    const absences = await prisma.absence.findMany({
      where,
      include: {
        user: { select: { id: true, name: true, username: true, title: true } }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(absences);
  });

  // POST /api/absences - Luo poissaoloilmoitus ja lähetä Web Push Adminille
  router.post('/', authMiddleware, async (req, res) => {
    try {
      const { reason, details, startDate, endDate } = req.body || {};
      if (!reason || !startDate || !endDate) {
        return res.status(400).json({ error: 'Syy, alkamispäivä ja päättymispäivä vaaditaan' });
      }

      const start = new Date(startDate);
      const end = new Date(endDate);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
        return res.status(400).json({ error: 'Virheellinen aikaväli' });
      }

      const absence = await prisma.absence.create({
        data: {
          userId: req.user.id,
          reason: String(reason).trim(),
          details: details ? String(details).trim() : null,
          startDate: start,
          endDate: end
        },
        include: {
          user: { select: { id: true, name: true, username: true, title: true } }
        }
      });

      // Reaaliaikainen ilmoitus Admin-näkymään
      io.to('admins').emit('new_absence', absence);

      // Web Push (VAPID) kaikille Admin-tilauksille
      const adminSubs = await prisma.pushSubscription.findMany({
        where: { user: { role: 'ADMIN' } }
      });

      const dateRange = `${start.toLocaleDateString('fi-FI')} – ${end.toLocaleDateString('fi-FI')}`;
      const payload = JSON.stringify({
        title: `Poissaoloilmoitus: ${req.user.name}`,
        body: `${reason} (${dateRange})${details ? ' — ' + details : ''}`,
        url: '/?tab=absences'
      });

      await Promise.allSettled(
        adminSubs.map(async (sub) => {
          try {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              payload
            );
          } catch (err) {
            if (err.statusCode === 410 || err.statusCode === 404) {
              await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
            } else {
              console.error('Web Push delivery failed:', err.statusCode || 'unknown');
            }
          }
        })
      );

      return res.status(201).json(absence);
    } catch (err) {
      console.error('Absence request failed:', err.code || err.name || 'unknown');
      return res.status(500).json({ error: 'Poissaoloilmoituksen tallennus epäonnistui' });
    }
  });

  // PATCH /api/absences/:id/status - Admin hyväksyy tai hylkää
  router.patch('/:id/status', authMiddleware, adminOnly, async (req, res) => {
    const { status } = req.body || {};
    if (!['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      return res.status(400).json({ error: 'Virheellinen tila' });
    }

    const updated = await prisma.absence.update({
      where: { id: req.params.id },
      data: { status },
      include: {
        user: { select: { id: true, name: true, username: true, title: true } }
      }
    });

    io.to(`user_${updated.userId}`).emit('absence_status_updated', updated);
    io.to('admins').emit('absence_status_updated', updated);
    return res.json(updated);
  });

  return router;
}

module.exports = createAbsencesRouter;
