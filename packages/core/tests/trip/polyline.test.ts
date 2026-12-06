import { describe, it, expect } from 'vitest';
import { cleanPath, decodePolyline, encodePolyline } from '../../src/trip/polyline.js';
import { createNeshan } from '../../src/trip/neshan.js';

describe('polyline', () => {
  it('round-trips points at 5 decimals (the Google reference example)', () => {
    const pts: Array<[number, number]> = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
    expect(encodePolyline(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(pts);
  });
  it('accepts a well-formed string and rejects garbage, truncation and impossible coordinates', () => {
    const ok = encodePolyline([[36.29, 59.6], [36.3, 59.61]]);
    expect(cleanPath(ok)).toBe(ok);
    expect(cleanPath('')).toBeNull(); expect(cleanPath(5)).toBeNull(); expect(cleanPath('hello world')).toBeNull();
    expect(cleanPath(ok.slice(0, -1))).toBeNull();                        // cut in the middle of a number
    expect(cleanPath(encodePolyline([[95, 10]]))).toBeNull();              // latitude out of range
    expect(cleanPath('a'.repeat(12001))).toBeNull();
  });
});

describe('Neshan keeps the route line', () => {
  const body = (points: unknown) => ({ routes: [{ overview_polyline: { points }, legs: [{ duration: { value: 600 }, distance: { value: 1200 } }] }] });
  const router = (b: unknown) => createNeshan({ directionKey: 'k'.repeat(20), now: () => 1, fetch: (async () => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch });
  it('passes a valid polyline on and drops a bad one without failing the leg', async () => {
    const line = encodePolyline([[36.3, 59.6], [36.31, 59.61]]);
    expect((await router(body(line)).route('pedestrian', { lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 })).path).toBe(line);
    const bad = await router(body('not a polyline!!')).route('car', { lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 });
    expect(bad.path).toBeUndefined(); expect(bad.durationS).toBe(600);
  });
  it('passes the turn steps with a valid line, and none without one', async () => {
    const line = encodePolyline([[36.3, 59.6], [36.31, 59.61]]);
    const withSteps = (points: string) => ({ routes: [{ overview_polyline: { points }, legs: [{ duration: { value: 600 }, distance: { value: 1200 }, steps: [{ instruction: 'به راست بپیچید', type: 'turn', modifier: 'right', start_location: [59.6, 36.3], distance: { value: 80 } }] }] }] });
    expect((await router(withSteps(line)).route('car', { lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 })).steps).toEqual([{ text: 'به راست بپیچید', kind: 'turn', modifier: 'right', lat: 36.3, lon: 59.6, distanceM: 80 }]);
    expect((await router(withSteps('bad!!')).route('car', { lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 })).steps).toBeUndefined();
  });
});

import { cleanSteps } from '../../src/trip/polyline.js';
describe('cleanSteps: the provider turn instructions, validated', () => {
  it('keeps text, kind, modifier, start point (Neshan sends [lon, lat]) and distance; drops malformed steps', () => {
    const out = cleanSteps([
      { instruction: 'به چپ بپیچید و وارد آیت الله عبادی شوید', type: 'end of road', modifier: 'left', start_location: [59.608169, 36.301351], distance: { value: 49 } },
      { instruction: '<b>x</b>', type: 'teleport', start_location: [59, 36] },
      { instruction: 'ادامه دهید', type: 'continue', modifier: 'weird', start_location: ['a', 1] },
      { instruction: 'در مقصد قرار دارید', type: 'arrive', start_location: [59.529954, 36.318906], distance: { value: 0 } }, null, 'x']);
    expect(out).toEqual([
      { text: 'به چپ بپیچید و وارد آیت الله عبادی شوید', kind: 'end of road', modifier: 'left', lat: 36.301351, lon: 59.608169, distanceM: 49 },
      { text: 'در مقصد قرار دارید', kind: 'arrive', modifier: null, lat: 36.318906, lon: 59.529954, distanceM: 0 }]);
    expect(cleanSteps('nope')).toEqual([]); expect(cleanSteps(Array(500).fill({ instruction: 'a', type: 'turn', start_location: [59, 36] })).length).toBe(120);
  });
});
