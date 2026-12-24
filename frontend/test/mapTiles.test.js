import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('admin map uses the official HTTPS OSM tile URL, attribution, and a valid tile referrer policy', async () => {
  const source = await readFile(new URL('../src/components/AdminPortal.jsx', import.meta.url), 'utf8');
  assert.match(source, /https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png/);
  assert.match(source, /OpenStreetMap contributors/);
  assert.match(source, /referrerPolicy:\s*'strict-origin-when-cross-origin'/);
});
