import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedActiveShift, isCurrentSession } from '../src/lib/activeShift.js';

test('only a backend-confirmed active shift with an id and no end time enables end-shift state', () => {
  const active = { id: 'shift-1', isActive: true, endTime: null };
  assert.equal(confirmedActiveShift(active), active);
  assert.equal(confirmedActiveShift(null), null);
  assert.equal(confirmedActiveShift({ id: 'shift-1', isActive: false, endTime: null }), null);
  assert.equal(confirmedActiveShift({ id: 'shift-1', endTime: null }), null);
  assert.equal(confirmedActiveShift({ id: 'shift-1', isActive: true, endTime: '2026-12-24T10:00:00.000Z' }), null);
});

test('active shift confirmation does not accept a missing or invalid ID', () => {
  assert.equal(confirmedActiveShift({ id: '', isActive: true, endTime: null }), null);
  assert.equal(confirmedActiveShift({ id: 12, isActive: true, endTime: null }), null);
});

test('responses from a previous login session cannot update the current worker view', () => {
  const original = { token: 'token-a', userId: 'worker-a' };
  assert.equal(isCurrentSession(original, original), true);
  assert.equal(isCurrentSession(original, { token: 'token-b', userId: 'worker-b' }), false);
  assert.equal(isCurrentSession(original, { token: 'token-a', userId: 'worker-b' }), false);
});
