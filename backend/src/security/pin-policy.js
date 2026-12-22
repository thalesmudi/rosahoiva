function normalizePin(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isValidPin(value) {
  return /^\d{4,8}$/.test(normalizePin(value));
}

module.exports = { normalizePin, isValidPin };
