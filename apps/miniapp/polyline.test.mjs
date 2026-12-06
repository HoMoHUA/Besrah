import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePolyline } from './ui/polyline.js';

test('decodes the encoded route lines the planner sends, and gives nothing for malformed ones', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [{ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }, { lat: 43.252, lon: -126.453 }]);
  for (const bad of [undefined, null, '', 'x', '_p~iF~ps|U_ulLnnq', 'a'.repeat(13000), 5]) assert.deepEqual(decodePolyline(bad), []);
});
