const jwt = require('jsonwebtoken');
const prisma = require('./prisma');
const { JWT_SECRET } = require('./middleware/auth');
const { canMessage, validateChatMessage } = require('./security/chat-policy');

const activeLocations = new Map();
const SOCKET_REVALIDATION_INTERVAL_MS = 30_000;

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

function setupSocket(io, { db = prisma, secret = JWT_SECRET } = {}) {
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
    });

    socket.join(`user_${userId}`);
    if (socket.user.role === 'ADMIN') {
      socket.join('admins');
      socket.emit('all_nurse_locations', Array.from(activeLocations.values()));
    }

    socket.on('gps_location_update', async (location = {}) => {
      const currentUser = await revalidateSocket(socket, db);
      if (!currentUser || currentUser.role !== 'HOITAJA') return;
      const { lat, lng, accuracy, simulated } = location;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
      const activeShift = await db.workShift.findFirst({ where: { userId: currentUser.id, isActive: true } });
      if (!activeShift || !(await revalidateSocket(socket, db))) return;
      const entry = {
        userId: currentUser.id, name: currentUser.name, lat, lng,
        accuracy: Number.isFinite(accuracy) ? accuracy : null,
        simulated: Boolean(simulated),
        shiftStartTime: activeShift.startTime,
        updatedAt: new Date().toISOString()
      };
      activeLocations.set(currentUser.id, entry);
      io.to('admins').emit('all_nurse_locations', Array.from(activeLocations.values()));
    });

    socket.on('stop_tracking', async () => {
      const currentUser = await revalidateSocket(socket, db);
      if (!currentUser || currentUser.role !== 'HOITAJA') return;
      activeLocations.delete(currentUser.id);
      io.to('admins').emit('all_nurse_locations', Array.from(activeLocations.values()));
    });

    socket.on('send_chat_message', (payload = {}) => processChatMessage({ io, socket, db, payload }));
  });

  return {
    setNurseLocation(userId, entry) {
      activeLocations.set(userId, entry);
      io.to('admins').emit('all_nurse_locations', Array.from(activeLocations.values()));
    },
    clearNurseLocation(userId) {
      activeLocations.delete(userId);
      io.to('admins').emit('all_nurse_locations', Array.from(activeLocations.values()));
    },
    getActiveLocations() { return Array.from(activeLocations.values()); }
  };
}

module.exports = { setupSocket, processChatMessage, revalidateSocket, SOCKET_REVALIDATION_INTERVAL_MS };
