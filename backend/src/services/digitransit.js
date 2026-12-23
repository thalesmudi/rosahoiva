const DIGITRANSIT_REVERSE_URL = 'https://api.digitransit.fi/geocoding/v1/reverse';
const REQUEST_TIMEOUT_MS = 5000;

function validCoordinates(lat, lon) {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function createReverseGeocoder({
  apiKey = process.env.DIGITRANSIT_API_KEY,
  fetchImpl = globalThis.fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
  now = () => new Date()
} = {}) {
  return async function reverseGeocode(lat, lon) {
    if (!validCoordinates(lat, lon) || !apiKey || typeof fetchImpl !== 'function') return null;

    const url = new URL(DIGITRANSIT_REVERSE_URL);
    url.searchParams.set('point.lat', String(lat));
    url.searchParams.set('point.lon', String(lon));
    url.searchParams.set('size', '1');
    url.searchParams.set('lang', 'fi');
    url.searchParams.set('layers', 'address');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: { 'digitransit-subscription-key': apiKey },
        signal: controller.signal
      });
      if (!response?.ok) return null;
      const body = await response.json();
      const properties = body?.features?.[0]?.properties;
      const address = typeof properties?.label === 'string' ? properties.label.trim() : '';
      if (!address || address.length > 512) return null;
      const retrievedAt = now();
      if (!(retrievedAt instanceof Date) || !Number.isFinite(retrievedAt.getTime())) return null;
      return {
        address,
        source: typeof properties.source === 'string' && properties.source.trim()
          ? properties.source.trim().slice(0, 100)
          : null,
        retrievedAt
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  };
}

module.exports = { createReverseGeocoder, validCoordinates, REQUEST_TIMEOUT_MS };
