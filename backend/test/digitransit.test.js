const test = require('node:test');
const assert = require('node:assert/strict');
const { createReverseGeocoder } = require('../src/services/digitransit');

const coordinates = [60.17, 24.94];
const retrievedAt = new Date('2026-12-23T10:00:00.000Z');

test('reverse lookup sends Finnish address query with backend subscription header', async () => {
  let request;
  const geocode = createReverseGeocoder({
    apiKey: 'test-key', now: () => retrievedAt,
    fetchImpl: async (url, options) => {
      request = { url: new URL(url), options };
      return { ok: true, json: async () => ({ features: [{ properties: { label: 'Mannerheimintie 1, Helsinki', source: 'openaddresses' } }] }) };
    }
  });
  assert.deepEqual(await geocode(...coordinates), {
    address: 'Mannerheimintie 1, Helsinki', source: 'openaddresses', retrievedAt
  });
  assert.equal(request.url.origin + request.url.pathname, 'https://api.digitransit.fi/geocoding/v1/reverse');
  assert.equal(request.url.searchParams.get('point.lat'), '60.17');
  assert.equal(request.url.searchParams.get('point.lon'), '24.94');
  assert.equal(request.url.searchParams.get('size'), '1');
  assert.equal(request.url.searchParams.get('lang'), 'fi');
  assert.equal(request.url.searchParams.get('layers'), 'address');
  assert.equal(request.options.headers['digitransit-subscription-key'], 'test-key');
});

test('empty result and missing optional response fields are handled safely', async () => {
  const empty = createReverseGeocoder({ apiKey: 'test-key', fetchImpl: async () => ({ ok: true, json: async () => ({ features: [] }) }) });
  assert.equal(await empty(...coordinates), null);
  const minimal = createReverseGeocoder({
    apiKey: 'test-key', now: () => retrievedAt,
    fetchImpl: async () => ({ ok: true, json: async () => ({ features: [{ properties: { label: 'Keskuskatu 2' } }] }) })
  });
  assert.deepEqual(await minimal(...coordinates), { address: 'Keskuskatu 2', source: null, retrievedAt });
});

test('missing key and invalid coordinates do not issue a request', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ features: [] }) }; };
  assert.equal(await createReverseGeocoder({ apiKey: '', fetchImpl })(...coordinates), null);
  const geocode = createReverseGeocoder({ apiKey: 'test-key', fetchImpl });
  assert.equal(await geocode(91, 24), null);
  assert.equal(await geocode(60, -181), null);
  assert.equal(calls, 0);
});

test('HTTP errors, invalid JSON, and network failures return no address', async () => {
  assert.equal(await createReverseGeocoder({ apiKey: 'test-key', fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })(...coordinates), null);
  assert.equal(await createReverseGeocoder({ apiKey: 'test-key', fetchImpl: async () => ({ ok: true, json: async () => { throw new Error('invalid json'); } }) })(...coordinates), null);
  assert.equal(await createReverseGeocoder({ apiKey: 'test-key', fetchImpl: async () => { throw new Error('network'); } })(...coordinates), null);
});

test('provider timeout aborts the request and returns no address', async () => {
  const geocode = createReverseGeocoder({
    apiKey: 'test-key', timeoutMs: 5,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })
  });
  assert.equal(await geocode(...coordinates), null);
});
