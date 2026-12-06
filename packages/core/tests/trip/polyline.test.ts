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
});
