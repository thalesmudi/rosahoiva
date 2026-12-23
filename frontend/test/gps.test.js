import test from 'node:test';
import assert from 'node:assert/strict';
import { createGpsTracker, geolocationErrorMessage, getCurrentPosition } from '../src/lib/gps.js';

const fakePosition = {
  coords: { latitude: 60.17, longitude: 24.94, accuracy: 18.4 },
  timestamp: 1_798_000_000_000
};

test('one-shot GPS resolves current device coordinates and accuracy', async () => {
  let options;
  const geolocation = { getCurrentPosition(success, _error, suppliedOptions) { options = suppliedOptions; success(fakePosition); } };
  const position = await getCurrentPosition(geolocation);
  assert.deepEqual(position, { lat: 60.17, lng: 24.94, accuracy: 18, timestamp: fakePosition.timestamp });
  assert.equal(options.enableHighAccuracy, true);
  assert.equal(options.maximumAge, 0);
});

test('GPS permission denial and unavailable hardware return clear errors without fabricated coordinates', async () => {
  const denied = { getCurrentPosition(_success, error) { error({ code: 1 }); } };
  await assert.rejects(getCurrentPosition(denied), (error) => {
    assert.equal(error.code, 1);
    assert.match(geolocationErrorMessage(error), /Sijaintilupa evättiin/);
    return true;
  });
  const unavailable = { getCurrentPosition(_success, error) { error({ code: 2 }); } };
  await assert.rejects(getCurrentPosition(unavailable), (error) => {
    assert.match(geolocationErrorMessage(error), /GPS ja sijaintiasetukset/);
    return true;
  });
  await assert.rejects(getCurrentPosition(null), (error) => error.code === 'UNSUPPORTED');
});

test('watch rejects invalid coordinates and reports timeout instead of reusing stale location', () => {
  let success;
  let failure;
  const cleared = [];
  const values = [];
  const errors = [];
  const geolocation = {
    watchPosition(onSuccess, onError) { success = onSuccess; failure = onError; return 7; },
    clearWatch(id) { cleared.push(id); }
  };
  const tracker = createGpsTracker(geolocation, (position) => values.push(position), (error) => errors.push(error));
  assert.equal(tracker.start(), true);
  success(fakePosition);
  assert.equal(values.length, 1);
  success({ coords: { latitude: 100, longitude: 25, accuracy: 5 }, timestamp: Date.now() });
  assert.equal(tracker.active, false);
  assert.deepEqual(cleared, [7]);
  assert.equal(errors[0].code, 'INVALID_POSITION');
  failure({ code: 3 });
  assert.match(geolocationErrorMessage({ code: 3 }), /aikakatkaistiin/);
  assert.equal(values.length, 1);
});

test('one active GPS watch is allowed and stop clears it once', () => {
  let starts = 0;
  const cleared = [];
  const tracker = createGpsTracker({
    watchPosition() { return ++starts; },
    clearWatch(id) { cleared.push(id); }
  });
  assert.equal(tracker.start(), true);
  assert.equal(tracker.start(), false);
  assert.equal(starts, 1);
  assert.equal(tracker.stop(), true);
  assert.equal(tracker.stop(), false);
  assert.deepEqual(cleared, [1]);
});
