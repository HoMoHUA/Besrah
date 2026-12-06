import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePolyline } from './ui/polyline.js';

test('decodes the encoded route lines the planner sends, and gives nothing for malformed ones', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [{ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }, { lat: 43.252, lon: -126.453 }]);
  for (const bad of [undefined, null, '', 'x', '_p~iF~ps|U_ulLnnq', 'a'.repeat(13000), 5]) assert.deepEqual(decodePolyline(bad), []);
});

import { snapToRoute, followState } from './ui/polyline.js';
// A straight east-west route of about 2.2 km along lat 36.30.
const route = Array.from({ length: 5 }, (_, i) => ({ lat: 36.3, lon: 59.5 + i * 0.006 }));
test('snapToRoute: progress, remaining distance and off-line distance', () => {
  const s = snapToRoute(route, { lat: 36.3004, lon: 59.509 });
  assert.ok(s.offM > 40 && s.offM < 50); assert.ok(s.alongM > 800 && s.alongM < 850); assert.ok(Math.abs(s.alongM + s.remainingM - s.totalM) < 1);
  assert.equal(snapToRoute(route, { lat: NaN, lon: 1 }), null); assert.equal(snapToRoute([route[0]], route[1]), null);
});
test('followState: arrival, three far fixes for off-route, one noisy fix is not a detour', () => {
  const on = { lat: 36.3001, lon: 59.506 }, far = { lat: 36.306, lon: 59.506 };
  assert.equal(followState(route, [on]).status, 'on_route');
  assert.equal(followState(route, [on, on, far]).status, 'on_route');
  assert.equal(followState(route, [far, far, far]).status, 'off_route');
  assert.equal(followState(route, [on, { lat: 36.3, lon: 59.5239 }]).status, 'arrived');
  assert.equal(followState(route, []).status, 'waiting');
});
