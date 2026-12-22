const express = require('express');
const defaultPrisma = require('../prisma');
const { authMiddleware: defaultAuth } = require('../middleware/auth');
const { canMessage } = require('../security/chat-policy');

function createChatRouter({ prisma = defaultPrisma, authMiddleware = defaultAuth } = {}) {
  const router = express.Router();
  router.get('/contacts', authMiddleware, async (req, res, next) => {
    try {
      const targetRole = req.user.role === 'ADMIN' ? 'HOITAJA' : 'ADMIN';
      const contacts = await prisma.user.findMany({
        where: { role: targetRole },
        select: { id: true, username: true, name: true, title: true, role: true },
        orderBy: { name: 'asc' }
      });
      const enriched = await Promise.all(contacts.map(async (contact) => {
        const [lastMessage, unreadCount] = await Promise.all([
          prisma.chatMessage.findFirst({
            where: { OR: [
              { senderId: req.user.id, receiverId: contact.id },
              { senderId: contact.id, receiverId: req.user.id }
            ] },
            orderBy: { createdAt: 'desc' }
          }),
          prisma.chatMessage.count({
            where: { senderId: contact.id, receiverId: req.user.id, read: false }
          })
        ]);
        return { ...contact, lastMessage, unreadCount };
      }));
      return res.json(enriched);
    } catch (err) { return next(err); }
  });

  router.get('/:peerId', authMiddleware, async (req, res, next) => {
    try {
      const peer = await prisma.user.findUnique({
        where: { id: req.params.peerId }, select: { id: true, role: true }
      });
      if (!peer || !canMessage(req.user.role, peer.role)) {
        return res.status(404).json({ error: 'Keskustelua ei lÃ¶ytynyt' });
      }
      await prisma.chatMessage.updateMany({
        where: { senderId: peer.id, receiverId: req.user.id, read: false },
        data: { read: true }
      });
      const messages = await prisma.chatMessage.findMany({
        where: { OR: [
          { senderId: req.user.id, receiverId: peer.id },
          { senderId: peer.id, receiverId: req.user.id }
        ] },
        include: {
          sender: { select: { id: true, name: true, role: true } },
          receiver: { select: { id: true, name: true, role: true } }
        },
        orderBy: { createdAt: 'asc' }
      });
      return res.json(messages);
    } catch (err) { return next(err); }
  });
  return router;
}

module.exports = createChatRouter;
