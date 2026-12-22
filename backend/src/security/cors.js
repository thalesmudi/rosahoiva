function parseClientOrigins({ nodeEnv = process.env.NODE_ENV, configuredOrigins = process.env.CLIENT_ORIGIN } = {}) {
  const origins = String(configuredOrigins || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.length) {
    for (const origin of origins) {
      const parsed = new URL(origin);
      if (parsed.origin !== origin || !['https:', 'http:'].includes(parsed.protocol)) {
        throw new Error('CLIENT_ORIGIN must contain exact HTTP(S) origins without paths');
      }
    }
    return origins;
  }

  if (nodeEnv === 'production') {
    throw new Error('CLIENT_ORIGIN must be configured in production');
  }
  return ['http://localhost:5173'];
}

function parseTrustProxyHops({ nodeEnv = process.env.NODE_ENV, configuredHops = process.env.TRUST_PROXY_HOPS } = {}) {
  if (configuredHops === undefined) {
    if (nodeEnv === 'production') throw new Error('TRUST_PROXY_HOPS must be explicitly configured in production');
    return 0;
  }
  const hops = Number(configuredHops);
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 5');
  return hops;
}

function createOriginCallback(origins) {
  return (origin, callback) => callback(null, !origin || origins.includes(origin));
}

module.exports = { parseClientOrigins, parseTrustProxyHops, createOriginCallback };
