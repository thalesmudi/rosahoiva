const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_MESSAGE_LENGTH = 2000;

function canMessage(senderRole, receiverRole) {
  return (senderRole === 'ADMIN' && receiverRole === 'HOITAJA') ||
    (senderRole === 'HOITAJA' && receiverRole === 'ADMIN');
}

function validateChatMessage(receiverId, text) {
  if (typeof receiverId !== 'string' || !USER_ID_PATTERN.test(receiverId)) return null;
  if (typeof text !== 'string') return null;
  const cleanText = text.trim();
  if (!cleanText || cleanText.length > MAX_MESSAGE_LENGTH) return null;
  return cleanText;
}

module.exports = { canMessage, validateChatMessage, MAX_MESSAGE_LENGTH };
