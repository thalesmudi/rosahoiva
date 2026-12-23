const jwt = require('jsonwebtoken');
const prisma = require('./prisma');
const { JWT_SECRET } = require('./middleware/auth');
const { canMessage, validateChatMessage } = require('./security/chat-policy');
const { GPS_FIX_MAX_AGE_MS, GPS_FUTURE_CLOCK_SKEW_MS, isFreshGpsTimestamp } = require('./security/gps-policy');

const activeLocations = new Map();
const SOCKET_REVALIDATION_INTERVAL_MS = 30_000;
const LOCATION_TTL_MS = 2 * 60 * 1000;
const LOCATION_EXPIRY_SWEEP_INTERVAL_MS = 1_000;

function pruneExpiredLocations(now = Date.now(), ttlMs = LOCATION_TTL_MS) {
  let removed = false;
  for (const [userId, location] of activeLocations) {
    const updatedAt = new Date(location.updatedAt).getTime();
    if (!Number.isFinite(updatedAt) || now - updatedAt >= ttlMs || updatedAt > now) {
      activeLocations.delete(userId);
      removed = true;
    }
  }
  return removed;
}

async function revalidateSocket(socket, db) {
  const sessionUser = socket?.data?.user || socket?.user;
  const sessionVersion = socket?.data?.authVersion ?? socket?.authVersion;
  if (!sessionUser || socket.disconnected) return null;
  try {
    const current = await db.user.findUnique({
      where: { id: sessionUser.id },
      select: { id: true, username: true, name: true, role: true, mustChangePin: true, authVersion: true }
    });
    if (!current || current.mustChangePin || current.role !== sessionUser.role ||
        current.role !== 'ADMIN' && current.role !== 'HOITAJA' ||
        current.authVersion !== sessionVersion) {
      socket.disconnect(true);
      return null;
    }
    socket.user = current;
    if (socket.data) socket.data.user = current;
    return current;
  } catch {
    // Fail closed when current authorization state cannot be checked.
    socket.disconnect(true);
    return null;
  }
}

async function deliverChatToAuthorizedSockets(io, room, message, db) {
  const sockets = await io.in(room).fetchSockets();
  for (const recipientSocket of sockets) {
    const recipient = await revalidateSocket(recipientSocket, db);
    if (recipient) recipientSocket.emit('chat_message', message);
  }
}

async function processChatMessage({ io, socket, db, payload = {} }) {
  const user = await revalidateSocket(socket, db);
  if (!user) return false;

  const cleanText = validateChatMessage(payload.receiverId, payload.text);
  if (!cleanText) {
    socket.emit('chat_error', { error: 'Virheellinen viesti' });
    return false;
  }
  try {
    const receiver = await db.user.findUnique({
      where: { id: payload.receiverId },
      select: { id: true, role: true, mustChangePin: true }
    });
    if (receiver?.mustChangePin) {
      const recipientSockets = await io.in(`user_${receiver.id}`).fetchSockets();
      for (const recipientSocket of recipientSockets) await revalidateSocket(recipientSocket, db);
    }
    if (!receiver || receiver.mustChangePin || !canMessage(user.role, receiver.role)) {
      socket.emit('chat_error', { error: 'Viestin vastaanottaja ei ole sallittu' });
      return false;
    }

    // Recheck after resolving the recipient and immediately before persisting.
    const currentSender = await revalidateSocket(socket, db);
    if (!currentSender || !canMessage(currentSender.role, receiver.role)) return false;
    const message = await db.chatMessage.create({
      data: { senderId: currentSender.id, receiverId: receiver.id, text: cleanText },
      include: {
        sender: { select: { id: true, name: true, role: true } },
        receiver: { select: { id: true, name: true, role: true } }
      }
    });
    await deliverChatToAuthorizedSockets(io, `user_${receiver.id}`, message, db);
    await deliverChatToAuthorizedSockets(io, `user_${currentSender.id}`, message, db);
    return true;
  } catch {
    socket.emit('chat_error', { error: 'Viestin lähettäminen epäonnistui' });
    return false;
  }
}

function setupSocket(io, {
  db = prisma,
  secret = JWT_SECRET,
  now = () => Date.now(),
  locationTtlMs = LOCATION_TTL_MS,
  expirySweepIntervalMs = LOCATION_EXPIRY_SWEEP_INTERVAL_MS
} = {}) {
  const snapshotLocations = () => {
    pruneExpiredLocations(now(), locationTtlMs);
    return Array.from(activeLocations.values());
  };
  const broadcastLocations = () => {
    io.to('admins').emit('all_nurse_locations', snapshotLocations());
  };
  const getActiveLocations = () => {
    const removed = pruneExpiredLocations(now(), locationTtlMs);
    const locations = Array.from(activeLocations.values());
    if (removed) io.to('admins').emit('all_nurse_locations', locations);
    return locations;
  };
  const expiryTimer = setInterval(() => {
    if (pruneExpiredLocations(now(), locationTtlMs)) broadcastLocations();
  }, expirySweepIntervalMs);
  expiryTimer.unref?.();

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Autentikointi vaaditaan'));
    try {
      const claims = jwt.verify(token, secret, { algorithms: ['HS256'] });
      const user = await db.user.findUnique({
        where: { id: claims.id },
        select: { id: true, username: true, name: true, role: true, mustChangePin: true, authVersion: true }
      });
      if (!user || user.mustChangePin || (claims.authVersion ?? 0) !== user.authVersion ||
          !['ADMIN', 'HOITAJA'].includes(user.role)) {
        return next(new Error(user?.mustChangePin ? 'PIN_CHANGE_REQUIRED' : 'Virheellinen token'));
      }
      socket.user = user;
      socket.authVersion = claims.authVersion ?? 0;
      socket.data = socket.data || {};
      socket.data.user = user;
      socket.data.authVersion = socket.authVersion;
      socket.tokenExpiresAt = claims.exp;
      return next();
    } catch {
      return next(new Error('Virheellinen token'));
    }
  });

  io.on('connection', (socket) => {
    const { id: userId } = socket.user;
    const remaining = socket.tokenExpiresAt * 1000 - Date.now();
    if (remaining <= 0) return socket.disconnect(true);
    const expiryTimer = setTimeout(() => socket.disconnect(true), Math.min(remaining, 0x7fffffff));
    const revalidationTimer = setInterval(() => { void revalidateSocket(socket, db); }, SOCKET_REVALIDATION_INTERVAL_MS);
    expiryTimer.unref?.();
    revalidationTimer.unref?.();
    socket.on('disconnect', () => {
      clearTimeout(expiryTimer);
      clearInterval(revalidationTimer);
      activeLocations.delete(userId);
      broadcastLocations();
    });

    socket.join(`user_${userId}`);
    if (socket.user.role === 'ADMIN') {
      socket.join('admins');
      socket.emit('all_nurse_locations', getActiveLocations());
    }

    socket.on('gps_location_update', async (location = {}) => {
      const currentUser = await revalidateSocket(socket, db);
      if (!currentUser || currentUser.role !== 'HOITAJA') return;
      const { lat, lng, accuracy, timestamp } = location;
      const receivedAt = now();
      if (!isFreshGpsTimestamp(timestamp, receivedAt)) return;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
      const activeShift = await db.workShift.findFirst({ where: { userId: currentUser.id, isActive: true } });
      if (!activeShift || !(await revalidateSocket(socket, db))) return;
      const entry = {
        userId: currentUser.id, name: currentUser.name, lat, lng,
        accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
        shiftStartTime: activeShift.startTime,
        updatedAt: new Date(receivedAt).toISOString()
      };
      activeLocations.set(currentUser.id, entry);
      broadcastLocations();
    });

    socket.on('stop_tracking', async () => {
      const currentUser = await revalidateSocket(socket, db);
      if (!currentUser || currentUser.role !== 'HOITAJA') return;
      activeLocations.delete(currentUser.id);
      broadcastLocations();
    });

    socket.on('send_chat_message', (payload = {}) => processChatMessage({ io, socket, db, payload }));
  });

  return {
    setNurseLocation(userId, entry) {
      activeLocations.set(userId, entry);
      broadcastLocations();
    },
    clearNurseLocation(userId) {
      activeLocations.delete(userId);
      broadcastLocations();
    },
    getActiveLocations,
    expireLocations() {
      const removed = pruneExpiredLocations(now(), locationTtlMs);
      if (removed) broadcastLocations();
      return removed;
    },
    dispose() { clearInterval(expiryTimer); }
  };
}

module.exports = {
  setupSocket,
  processChatMessage,
  revalidateSocket,
  SOCKET_REVALIDATION_INTERVAL_MS,
  LOCATION_TTL_MS,
  GPS_FIX_MAX_AGE_MS,
  GPS_FUTURE_CLOCK_SKEW_MS,
  isFreshGpsTimestamp,
  pruneExpiredLocations
};
