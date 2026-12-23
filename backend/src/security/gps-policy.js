const GPS_FIX_MAX_AGE_MS = 2 * 60 * 1000;
const GPS_FUTURE_CLOCK_SKEW_MS = 30 * 1000;

function isFreshGpsTimestamp(timestamp, receivedAt = Date.now()) {
  if (!Number.isFinite(timestamp) || timestamp <= 0 || !Number.isFinite(receivedAt)) return false;
  const age = receivedAt - timestamp;
  return age <= GPS_FIX_MAX_AGE_MS && age >= -GPS_FUTURE_CLOCK_SKEW_MS;
}

module.exports = { GPS_FIX_MAX_AGE_MS, GPS_FUTURE_CLOCK_SKEW_MS, isFreshGpsTimestamp };
