const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../prisma');
const { authMiddleware, adminOnly } = require('../middleware/auth');

function createUsersRouter(socketTracker) {
  const router = express.Router();

  // GET /api/users/employees - Admin: reaaliaikainen työntekijälista tilalla ja sijainnilla
  router.get('/employees', authMiddleware, adminOnly, async (req, res) => {
    const now = new Date();
    const employees = await prisma.user.findMany({
      where: { role: 'HOITAJA' },
      select: {
        id: true,
        username: true,
        name: true,
        title: true,
        phone: true,
        role: true,
        workShifts: {
          orderBy: { startTime: 'desc' },
          take: 1
        },
        absences: {
          where: {
            startDate: { lte: now },
            endDate: { gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()) },
            status: { in: ['PENDING', 'APPROVED'] }
          },
          orderBy: { createdAt: 'desc' },
          take: 1
        }
      },
      orderBy: { name: 'asc' }
    });

    const liveMap = new Map(
      socketTracker.getActiveLocations().map((loc) => [loc.userId, loc])
    );

    const result = employees.map((emp) => {
      const latestShift = emp.workShifts[0] || null;
      const isWorking = Boolean(latestShift && latestShift.isActive);
      const activeAbsence = emp.absences[0] || null;

      let status = 'VAPAALLA';
      if (isWorking) status = 'TYÖVUOROSSA';
      else if (activeAbsence) status = 'POISSA';

      const liveLocation = isWorking
        ? liveMap.get(emp.id) ||
          (latestShift.startLat != null && latestShift.startLng != null
            ? {
                userId: emp.id,
                name: emp.name,
                lat: latestShift.startLat,
                lng: latestShift.startLng,
                simulated: false,
                shiftStartTime: latestShift.startTime,
                updatedAt: latestShift.startTime
              }
            : null)
        : null;

      return {
        id: emp.id,
        username: emp.username,
        name: emp.name,
        title: emp.title,
        phone: emp.phone,
        role: emp.role,
        status,
        activeShift: isWorking ? latestShift : null,
        lastShift: latestShift,
        activeAbsence,
        liveLocation
      };
    });

    res.json(result);
  });

  // POST /api/users - Admin voi lisätä uuden hoitajan tai ylläpitäjän
  router.post('/', authMiddleware, adminOnly, async (req, res) => {
    const { username, pinCode, name, title, phone, role } = req.body || {};
    if (typeof username !== 'string' || typeof pinCode !== 'string' || typeof name !== 'string') {
      return res.status(400).json({ error: 'Tunnus, PIN-koodi ja nimi vaaditaan' });
    }

    const cleanUsername = username.trim().toLowerCase();
    const cleanPin = pinCode.trim();
    const cleanName = name.trim();
    if (!/^[a-z0-9._-]{1,64}$/.test(cleanUsername) || !/^\d{4,8}$/.test(cleanPin) || !cleanName || cleanName.length > 120) {
      return res.status(400).json({ error: 'Virheellinen tunnus, PIN-koodi tai nimi' });
    }
    const existing = await prisma.user.findUnique({ where: { username: cleanUsername } });
    if (existing) {
      return res.status(409).json({ error: 'Käyttäjätunnus on jo käytössä' });
    }

    const user = await prisma.user.create({
      data: {
        username: cleanUsername,
        pinCode: bcrypt.hashSync(cleanPin, 12),
        name: cleanName,
        title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Lähihoitaja',
        phone: typeof phone === 'string' && phone.trim() ? phone.trim().slice(0, 40) : null,
        role: role === 'ADMIN' ? 'ADMIN' : 'HOITAJA'
      },
      select: { id: true, username: true, name: true, title: true, phone: true, role: true }
    });

    return res.status(201).json(user);
  });

  return router;
}

module.exports = createUsersRouter;
