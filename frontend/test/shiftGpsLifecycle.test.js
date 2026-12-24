import test from 'node:test';
import assert from 'node:assert/strict';
import { createShiftGpsLifecycle } from '../src/lib/shiftGpsLifecycle.js';

function makeEvents() {
  const handlers = new Map();
  return {
    on(name, fn) { handlers.set(name, fn); },
    off(name) { handlers.delete(name); },
    addEventListener(name, fn) { handlers.set(name, fn); },
    removeEventListener(name) { handlers.delete(name); },
    trigger(name, value) { return handlers.get(name)?.(value); },
    has(name) { return handlers.has(name); }
  };
}

async function settle() { await new Promise((resolve) => setTimeout(resolve, 0)); }

test('network loss stops GPS; reconnect rechecks backend shift and does not restart after it ended', async () => {
  const socket = { ...makeEvents(), connected: true };
  const windowRef = makeEvents();
  const documentRef = { visibilityState: 'visible', ...makeEvents() };
  let activeShift = { id: 'shift-1' };
  let starts = 0;
  let stops = 0;
  let observedShift;
  const lifecycle = createShiftGpsLifecycle({
    socket, windowRef, documentRef,
    getActiveShift: async () => activeShift,
    onActiveShift: (shift) => { observedShift = shift; },
    startTracking: () => { starts++; },
    stopTracking: () => { stops++; }
  });
  await settle();
  assert.equal(starts, 1);

  windowRef.trigger('offline');
  assert.equal(stops, 1);
  activeShift = null;
  socket.connected = true;
  socket.trigger('connect');
  await settle();
  assert.equal(observedShift, null);
  assert.equal(starts, 1);

  lifecycle.dispose();
});

test('backgrounding stops GPS and returning to a visible tab rechecks and resumes an active shift', async () => {
  const socket = { ...makeEvents(), connected: true };
  const windowRef = makeEvents();
  const documentRef = { visibilityState: 'visible', ...makeEvents() };
  let starts = 0;
  let stops = 0;
  const lifecycle = createShiftGpsLifecycle({
    socket, windowRef, documentRef,
    getActiveShift: async () => ({ id: 'shift-2' }),
    onActiveShift() {},
    startTracking: () => { starts++; },
    stopTracking: () => { stops++; }
  });
  await settle();
  documentRef.visibilityState = 'hidden';
  documentRef.trigger('visibilitychange');
  assert.equal(stops, 1);
  documentRef.visibilityState = 'visible';
  documentRef.trigger('visibilitychange');
  await settle();
  assert.equal(starts, 2);

  windowRef.trigger('pagehide');
  assert.equal(stops, 2);
  lifecycle.dispose();
});

test('failed shift-end recovery uses backend state before deciding whether GPS can start', async () => {
  const socket = { ...makeEvents(), connected: true };
  let starts = 0;
  let activeShift = null;
  const lifecycle = createShiftGpsLifecycle({
    socket, documentRef: { visibilityState: 'visible', ...makeEvents() }, windowRef: makeEvents(),
    getActiveShift: async () => activeShift,
    onActiveShift() {},
    startTracking: () => { starts++; },
    stopTracking() {}
  });
  await lifecycle.sync();
  assert.equal(starts, 0);
  activeShift = { id: 'still-active' };
  await lifecycle.sync();
  assert.equal(starts, 1);
  activeShift = null;
  socket.trigger('shift_ended');
  await settle();
  assert.equal(starts, 1);
  lifecycle.dispose();
});

test('initial history response seeds shift state once and simultaneous resume signals share one request', async () => {
  const socket = { ...makeEvents(), connected: true };
  const windowRef = makeEvents();
  const documentRef = { visibilityState: 'visible', ...makeEvents() };
  let requests = 0;
  let resolveRequest;
  let starts = 0;
  const lifecycle = createShiftGpsLifecycle({
    socket, windowRef, documentRef, autoSync: false,
    getActiveShift: () => {
      requests++;
      return new Promise((resolve) => { resolveRequest = resolve; });
    },
    onActiveShift() {},
    startTracking: () => { starts++; },
    stopTracking() {}
  });
  assert.equal(lifecycle.applyInitial({ id: 'initial-shift' }), true);
  assert.equal(starts, 1);
  assert.equal(requests, 0);

  socket.trigger('connect');
  windowRef.trigger('focus');
  assert.equal(requests, 1);
  resolveRequest({ id: 'resumed-shift' });
  await settle();
  assert.equal(starts, 2);
  lifecycle.dispose();
});

test('a late initial response cannot overwrite a completed backend refresh after reconnect', async () => {
  const socket = { ...makeEvents(), connected: true };
  let resolveRefresh;
  let observedShift = { id: 'previous-shift', isActive: true };
  const lifecycle = createShiftGpsLifecycle({
    socket, windowRef: makeEvents(), documentRef: { visibilityState: 'visible', ...makeEvents() }, autoSync: false,
    getActiveShift: () => new Promise((resolve) => { resolveRefresh = resolve; }),
    onActiveShift: (shift) => { observedShift = shift; },
    startTracking() {}, stopTracking() {}
  });
  socket.trigger('connect');
  resolveRefresh(null);
  await settle();
  assert.equal(observedShift, null);
  assert.equal(lifecycle.applyInitial({ id: 'stale-shift', isActive: true }), false);
  assert.equal(observedShift, null);
  lifecycle.dispose();
});
