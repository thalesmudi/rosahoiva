const express = require('express');
const prisma = require('../prisma');
const { authMiddleware } = require('../middleware/auth');

function createShiftsRouter(io, socketTracker) {
  const router = express.Router();

  // GET /api/shifts/my - Oma aktiivinen vuoro + historia
  router.get('/my', authMiddleware, async (req, res) => {
    const shifts = await prisma.workShift.findMany({
      where: { userId: req.user.id },
      orderBy: { startTime: 'desc' },
      take: 20
    });
    const activeShift = shifts.find((s) => s.isActive) || null;
    res.json({ activeShift, history: shifts });
  });

  // POST /api/shifts/start - "Työ alkaa" tallentaa aikaleiman ja GPS-koordinaatit
  router.post('/start', authMiddleware, async (req, res) => {
    const { lat, lng, simulated } = req.body || {};

    const existing = await prisma.workShift.findFirst({
      where: { userId: req.user.id, isActive: true }
    });
    if (existing) {
      return res.json(existing);
    }

    const parsedLat = typeof lat === 'number' ? lat : null;
    const parsedLng = typeof lng === 'number' ? lng : null;

    const shift = await prisma.workShift.create({
      data: {
        userId: req.user.id,
        startLat: parsedLat,
        startLng: parsedLng,
        isActive: true
      }
    });

    if (parsedLat !== null && parsedLng !== null) {
      socketTracker.setNurseLocation(req.user.id, {
        userId: req.user.id,
        name: req.user.name,
        lat: parsedLat,
        lng: parsedLng,
        simulated: Boolean(simulated),
        shiftStartTime: shift.startTime,
        updatedAt: new Date().toISOString()
      });
    }

    io.to('admins').emit('employee_status_changed', {
      userId: req.user.id,
      isActive: true,
      shift
    });

    return res.status(201).json(shift);
  });

  // POST /api/shifts/end - "Työ loppuu" tallentaa lopetusajan, sijainnin ja katkaisee GPS-seurannan (GDPR)
  router.post('/end', authMiddleware, async (req, res) => {
    const { lat, lng } = req.body || {};
    const activeShift = await prisma.workShift.findFirst({
      where: { userId: req.user.id, isActive: true }
    });

    if (!activeShift) {
      return res.status(400).json({ error: 'Ei aktiivista työvuoroa lopetettavaksi' });
    }

    const shift = await prisma.workShift.update({
      where: { id: activeShift.id },
      data: {
        endTime: new Date(),
        endLat: typeof lat === 'number' ? lat : null,
        endLng: typeof lng === 'number' ? lng : null,
        isActive: false
      }
    });

    // GDPR: poista sijainti välittömästi live-kartalta
    socketTracker.clearNurseLocation(req.user.id);
    io.to('admins').emit('employee_status_changed', {
      userId: req.user.id,
      isActive: false,
      shift
    });

    return res.json(shift);
  });

  return router;
}

module.exports = createShiftsRouter;
