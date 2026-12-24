const express = require('express');
const defaultPrisma = require('../prisma');
const { authMiddleware: defaultAuth, adminOnly: defaultAdminOnly } = require('../middleware/auth');
const { createReverseGeocoder } = require('../services/digitransit');
const { isFreshGpsTimestamp } = require('../security/gps-policy');

const HISTORY_PAGE_SIZE = 50;
const MAX_REPORT_DAYS = 366;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseCoordinates(body, { required = false } = {}) {
  const lat = body?.lat;
  const lng = body?.lng;
  if (lat == null && lng == null && !required) return { valid: true, lat: null, lng: null };
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { valid: false };
  }
  return { valid: true, lat, lng };
}

function parseDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

const HELSINKI_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function helsinkiDateOnly(date) {
  const parts = Object.fromEntries(HELSINKI_DATE.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function helsinkiMidnight(value) {
  const date = parseDateOnly(value);
  if (!date) return null;
  const parts = Object.fromEntries(HELSINKI_DATE.formatToParts(date).map(({ type, value: part }) => [type, part]));
  const representedAsUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  const offsetMs = representedAsUtc - date.getTime();
  return new Date(date.getTime() - offsetMs);
}

function nextDateOnly(value) {
  const date = parseDateOnly(value);
  return date ? new Date(date.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10) : null;
}

function createShiftsRouter(io, socketTracker, {
  prisma = defaultPrisma,
  authMiddleware = defaultAuth,
  adminOnly = defaultAdminOnly,
  reverseGeocode = createReverseGeocoder()
} = {}) {
  const router = express.Router();

  router.get('/my', authMiddleware, async (req, res, next) => {
    try {
      const olderThan = req.query.olderThan;
      let where = { userId: req.user.id };
      let activeShift = null;
      let history;
      let hasOlderShifts;
      let historyCursor = null;
      if (olderThan !== undefined) {
        const cursorDate = typeof olderThan === 'string' ? new Date(olderThan) : null;
        const cursorId = typeof req.query.olderThanId === 'string' ? req.query.olderThanId : '';
        if (!cursorDate || Number.isNaN(cursorDate.getTime()) || !UUID_PATTERN.test(cursorId)) {
          return res.status(400).json({ error: 'Virheellinen historiarajaus' });
        }
        where = {
          ...where,
          OR: [
            { startTime: { lt: cursorDate } },
            { startTime: cursorDate, id: { lt: cursorId } }
          ]
        };
        const rows = await prisma.workShift.findMany({
          where,
          select: { id: true, startTime: true, startAddress: true, startAddressSource: true, startAddressRetrievedAt: true, endTime: true, endAddress: true, endAddressSource: true, endAddressRetrievedAt: true, isActive: true },
          orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
          take: HISTORY_PAGE_SIZE + 1
        });
        hasOlderShifts = rows.length > HISTORY_PAGE_SIZE;
        history = rows.slice(0, HISTORY_PAGE_SIZE);
        if (hasOlderShifts && history.length) {
          const oldest = history[history.length - 1];
          historyCursor = { olderThan: oldest.startTime, olderThanId: oldest.id };
        }
      } else {
        const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        [activeShift, history] = await Promise.all([
          prisma.workShift.findFirst({
            where: { userId: req.user.id, isActive: true, endTime: null },
            orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
            select: { id: true, startTime: true, startAddress: true, startAddressSource: true, startAddressRetrievedAt: true, endTime: true, endAddress: true, endAddressSource: true, endAddressRetrievedAt: true, isActive: true }
          }),
          prisma.workShift.findMany({
            where: { userId: req.user.id, startTime: { gte: weekStart } },
            select: { id: true, startTime: true, startAddress: true, startAddressSource: true, startAddressRetrievedAt: true, endTime: true, endAddress: true, endAddressSource: true, endAddressRetrievedAt: true, isActive: true },
            orderBy: [{ startTime: 'desc' }, { id: 'desc' }]
          })
        ]);
        hasOlderShifts = Boolean(await prisma.workShift.findFirst({
          where: { userId: req.user.id, startTime: { lt: weekStart } },
          select: { id: true }
        }));
        if (hasOlderShifts && history.length === 0) {
          historyCursor = { olderThan: weekStart, olderThanId: '00000000-0000-0000-0000-000000000000' };
        }
      }
      return res.json({ activeShift, history, hasOlderShifts, historyCursor });
    } catch (err) { return next(err); }
  });

  router.get('/report', authMiddleware, adminOnly, async (req, res, next) => {
    try {
      const today = helsinkiDateOnly(new Date());
      const defaultStart = helsinkiDateOnly(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
      const from = req.query.from === undefined ? defaultStart : req.query.from;
      const to = req.query.to === undefined ? today : req.query.to;
      const fromDate = parseDateOnly(from);
      const toDate = parseDateOnly(to);
      const search = typeof req.query.name === 'string' ? req.query.name.trim() : '';
      if (!fromDate || !toDate || fromDate > toDate || search.length > 120) {
        return res.status(400).json({ error: 'Virheellinen haku tai aikaväli' });
      }
      const rangeStart = helsinkiMidnight(from);
      const endExclusive = helsinkiMidnight(nextDateOnly(to));
      if ((endExclusive - rangeStart) / (24 * 60 * 60 * 1000) > MAX_REPORT_DAYS + 0.1) {
        return res.status(400).json({ error: 'Raportin aikaväli voi olla enintään vuosi' });
      }
      const where = {
        startTime: { lt: endExclusive },
        OR: [{ endTime: null }, { endTime: { gt: rangeStart } }],
        user: {
          role: 'HOITAJA',
          ...(search ? { name: { contains: search, mode: 'insensitive' } } : {})
        }
      };
      const shifts = await prisma.workShift.findMany({
        where,
        select: {
          id: true, userId: true, startTime: true, startAddress: true, startAddressSource: true, startAddressRetrievedAt: true, endTime: true, endAddress: true, endAddressSource: true, endAddressRetrievedAt: true, isActive: true,
          forceEndedByAdminId: true, forceEndedAt: true,
          user: { select: { id: true, name: true, username: true } }
        },
        orderBy: [{ startTime: 'desc' }, { id: 'desc' }]
      });
      const now = Date.now();
      const report = shifts.map((shift) => {
        const start = new Date(shift.startTime).getTime();
        const end = shift.endTime ? new Date(shift.endTime).getTime() : now;
        const clippedStart = Math.max(start, rangeStart.getTime());
        const clippedEnd = Math.min(end, endExclusive.getTime());
        return { ...shift, durationMinutes: Number.isFinite(clippedStart) && Number.isFinite(clippedEnd) ? Math.max(0, Math.floor((clippedEnd - clippedStart) / 60000)) : 0 };
      });
      return res.json({ from, to, shifts: report, totalMinutes: report.reduce((total, shift) => total + shift.durationMinutes, 0) });
    } catch (err) { return next(err); }
  });

  router.post('/start', authMiddleware, async (req, res, next) => {
    const position = parseCoordinates(req.body, { required: true });
    if (!position.valid) return res.status(400).json({ error: 'Kelvollinen GPS-sijainti tarvitaan työvuoron aloitukseen' });
    const receivedAt = Date.now();
    if (!isFreshGpsTimestamp(req.body?.timestamp, receivedAt)) {
      return res.status(400).json({ error: 'Tuore GPS-sijainti tarvitaan työvuoron aloitukseen' });
    }
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        const existing = await tx.workShift.findFirst({ where: { userId: req.user.id, isActive: true, endTime: null }, orderBy: [{ startTime: 'desc' }, { id: 'desc' }] });
        if (existing) return { shift: existing, created: false };
        const shift = await tx.workShift.create({
          data: { userId: req.user.id, startLat: position.lat, startLng: position.lng, isActive: true }
        });
        return { shift, created: true };
      }, { isolationLevel: 'Serializable' });
      const { shift } = outcome;

      let responseShift = shift;
      if (outcome.created) {
        const address = await reverseGeocode(position.lat, position.lng).catch(() => null);
        if (address?.address) {
          try {
            responseShift = await prisma.workShift.update({
              where: { id: shift.id },
              data: {
                startAddress: address.address,
                startAddressSource: address.source,
                startAddressRetrievedAt: address.retrievedAt
              }
            });
          } catch { /* Address persistence must not change shift-start behavior. */ }
        }
      }

      if (outcome.created && position.lat !== null && position.lng !== null) {
        socketTracker.setNurseLocation(req.user.id, {
          userId: req.user.id, name: req.user.name, lat: position.lat, lng: position.lng,
          accuracy: Number.isFinite(req.body?.accuracy) && req.body.accuracy >= 0 && req.body.accuracy <= 100_000 ? req.body.accuracy : null,
          shiftStartTime: shift.startTime, updatedAt: new Date(receivedAt).toISOString()
        });
      }
      io.to('admins').emit('employee_status_changed', { userId: req.user.id, isActive: true, shift: responseShift });
      return res.status(outcome.created ? 201 : 200).json(responseShift);
    } catch (err) {
      if (err?.code === 'P2034') {
        const concurrentShift = await prisma.workShift.findFirst({
          where: { userId: req.user.id, isActive: true, endTime: null },
          orderBy: [{ startTime: 'desc' }, { id: 'desc' }]
        }).catch(() => null);
        if (concurrentShift) {
          io.to('admins').emit('employee_status_changed', { userId: req.user.id, isActive: true, shift: concurrentShift });
          return res.status(200).json(concurrentShift);
        }
        return res.status(409).json({ error: 'Työvuoron aloitus muuttui samanaikaisesti. Päivitä näkymä ja yritä uudelleen.' });
      }
      return next(err);
    }
  });

  router.post('/end', authMiddleware, async (req, res, next) => {
    const shiftId = typeof req.body?.shiftId === 'string' ? req.body.shiftId : '';
    if (!UUID_PATTERN.test(shiftId)) return res.status(400).json({ error: 'Aktiivisen työvuoron tunnus puuttuu tai on virheellinen' });
    const position = parseCoordinates(req.body);
    if (!position.valid) return res.status(400).json({ error: 'Lopetussijainti ei ole kelvollinen' });
    try {
      let result = await prisma.$transaction(async (tx) => {
        const activeShift = await tx.workShift.findFirst({ where: { id: shiftId, userId: req.user.id, isActive: true, endTime: null } });
        if (!activeShift) return null;
        const update = await tx.workShift.updateMany({
          where: { id: activeShift.id, userId: req.user.id, isActive: true, endTime: null },
          data: { endTime: new Date(), endLat: position.lat, endLng: position.lng, isActive: false }
        });
        if (update.count !== 1) return null;
        return tx.workShift.findUnique({ where: { id: activeShift.id } });
      });
      if (!result) return res.status(409).json({ error: 'Aktiivista työvuoroa ei löytynyt. Päivitä näkymä.' });
      socketTracker.clearNurseLocation(req.user.id);
      if (position.lat !== null && position.lng !== null) {
        const address = await reverseGeocode(position.lat, position.lng).catch(() => null);
        if (address?.address) {
          try {
            result = await prisma.workShift.update({
              where: { id: result.id },
              data: {
                endAddress: address.address,
                endAddressSource: address.source,
                endAddressRetrievedAt: address.retrievedAt
              }
            });
          } catch { /* Address persistence must not change shift-end behavior. */ }
        }
      }
      io.to(`user_${req.user.id}`).emit('shift_ended', { userId: req.user.id, shift: result });
      io.to('admins').emit('employee_status_changed', { userId: req.user.id, isActive: false, shift: result });
      return res.json(result);
    } catch (err) { return next(err); }
  });

  router.post('/admin/:userId/end', authMiddleware, adminOnly, async (req, res, next) => {
    if (!UUID_PATTERN.test(req.params.userId)) return res.status(400).json({ error: 'Virheellinen työntekijätunnus' });
    try {
      const target = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true, role: true } });
      if (!target || target.role !== 'HOITAJA') return res.status(404).json({ error: 'Työntekijää ei löytynyt' });
      const shift = await prisma.$transaction(async (tx) => {
        const activeShift = await tx.workShift.findFirst({ where: { userId: target.id, isActive: true } });
        if (!activeShift) return null;
        const updated = await tx.workShift.updateMany({
          where: { id: activeShift.id, userId: target.id, isActive: true },
          data: {
            endTime: new Date(), endLat: null, endLng: null, isActive: false,
            forceEndedByAdminId: req.user.id, forceEndedAt: new Date()
          }
        });
        if (updated.count !== 1) return null;
        return tx.workShift.findUnique({ where: { id: activeShift.id } });
      });
      if (!shift) return res.status(409).json({ error: 'Työntekijällä ei ole aktiivista työvuoroa' });
      socketTracker.clearNurseLocation(target.id);
      io.to(`user_${target.id}`).emit('shift_ended', { userId: target.id, shift, endedByAdmin: true });
      io.to('admins').emit('employee_status_changed', { userId: target.id, isActive: false, shift });
      return res.json(shift);
    } catch (err) { return next(err); }
  });

  return router;
}

module.exports = createShiftsRouter;
module.exports.parseCoordinates = parseCoordinates;
module.exports.parseDateOnly = parseDateOnly;
module.exports.helsinkiMidnight = helsinkiMidnight;
module.exports.HISTORY_PAGE_SIZE = HISTORY_PAGE_SIZE;
