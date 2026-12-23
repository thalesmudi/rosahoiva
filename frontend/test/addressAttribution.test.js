import test from 'node:test';
import assert from 'node:assert/strict';
import { getSourceAttribution } from '../src/lib/addressAttribution.js';

test('only explicit OSM source labels receive OSM attribution', () => {
  assert.deepEqual(getSourceAttribution('osm'), { kind: 'osm', label: 'OpenStreetMap' });
  assert.deepEqual(getSourceAttribution('OpenStreetMap'), { kind: 'osm', label: 'OpenStreetMap' });
  assert.deepEqual(getSourceAttribution('oa'), { kind: 'other', label: 'Lähde: oa' });
  assert.deepEqual(getSourceAttribution('nlsfi'), { kind: 'other', label: 'Lähde: nlsfi' });
  assert.deepEqual(getSourceAttribution(null), { kind: 'unknown', label: 'Lähdetieto ei saatavilla' });
});
