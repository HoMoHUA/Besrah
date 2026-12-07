import { describe, it, expect } from 'vitest';
import { BUS_DWELL_S, BUS_STOP_LOSS_S, busRideS, proposeTransfers, type BusVariant } from '../../src/bus/plan.js';
import { busWait, peakFactor, pickAlternatives, shortWalkS } from '../../src/trip/plan.js';

describe('bus time model', () => {
  it('ride: router car time × 1.1 when known, else distance at the running speed; plus a loss at every intermediate stop', () => {
    expect(busRideS(5000, 6, 600)).toBe(Math.round(600 * 1.1 + 5 * (BUS_DWELL_S + BUS_STOP_LOSS_S)));
    const s = busRideS(5000, 10, null);
    // 5 km over 10 stops comes to about 15 km/h overall, the Mashhad average for ordinary lines
    expect(5000 / s * 3.6).toBeGreaterThan(13); expect(5000 / s * 3.6).toBeLessThan(18);
  });
  it('wait: live when the bus is still coming, the next bus when it passes first, the city average when unreported', () => {
    expect(busWait(600, 200)).toEqual({ atStopS: 400, basis: 'live' });
    expect(busWait(100, 300).basis).toBe('next_estimate'); expect(busWait(100, 300).atStopS).toBeGreaterThan(60);
    expect(busWait(null, 300)).toEqual({ atStopS: 480, basis: 'estimate' });
  });
  it('rush hours slow the bus (Tehran time), Fridays do not', () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    expect(peakFactor(at('2026-12-06T07:45:00+03:30'))).toBe(1.25);   // Sunday morning
    expect(peakFactor(at('2026-12-06T11:00:00+03:30'))).toBe(1);
    expect(peakFactor(at('2026-12-04T18:00:00+03:30'))).toBe(1);      // Friday
    expect(shortWalkS(100)).toBe(104);
  });
});

describe('one change between two bus lines', () => {
  // Line A runs east along lat 36.30; line B runs north from near A's 5th stop.
  const A: BusVariant = { id: 1, ref: '10', toward: 'شرق', points: Array.from({ length: 8 }, (_, i) => ({ lat: 36.3, lon: 59.5 + i * 0.0067, ref: 100 + i, name: `الف ${i}` })) };
  const B: BusVariant = { id: 2, ref: '20', toward: 'شمال', points: Array.from({ length: 8 }, (_, i) => ({ lat: 36.3008 + i * 0.0055, lon: 59.5 + 5 * 0.0067 + 0.001, ref: 200 + i, name: `ب ${i}` })) };
  const origin = { lat: 36.3004, lon: 59.5003 }, dest = { lat: 36.3008 + 6 * 0.0055, lon: 59.5 + 5 * 0.0067 + 0.0015 };
  it('finds the change stop within walking distance, rides forward on both lines, and ignores a line paired with itself', () => {
    const [t] = proposeTransfers(origin, dest, [A, B]);
    expect(t).toBeTruthy();
    expect(t!.first.ref).toBe('10'); expect(t!.second.ref).toBe('20');
    expect(t!.transferM).toBeLessThanOrEqual(350);
    expect(t!.first.stops).toBeGreaterThan(0); expect(t!.second.stops).toBeGreaterThan(0);
    expect(proposeTransfers(origin, dest, [A])).toEqual([]);
  });
});

describe('alternatives', () => {
  const opt = (id: string, kind: 'bus' | 'metro' | 'car') => ({ id, kind, title: id, leaveAt: null, leaveEpoch: null, arriveAt: null, arriveEpoch: null, totalS: null, legs: [], ifMissed: null, notes: [] });
  it('lists other trips besides the two cards, one per line or station pair, without car or walk, at most four', () => {
    const pool = [1, 2, 3, 4, 5, 6].map(i => ({ option: opt(`b${i}`, 'bus'), arrive: i, pairKey: `bus:${i}` }));
    pool.push({ option: opt('b1x', 'bus'), arrive: 1.5, pairKey: 'bus:1' }, { option: opt('car', 'car'), arrive: 0, pairKey: 'car' });
    const out = pickAlternatives(pool, [opt('b1', 'bus')], []);
    expect(out.map(o => o.id)).toEqual(['b2', 'b3', 'b4', 'b5']);
  });
});

import { busNight, stopName } from '../../src/trip/plan.js';
describe('bus service hours and stop names', () => {
  it('late night counts only a live report; «ایستگاه» is never written twice', () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    expect(busNight(at('2026-12-06T01:48:00+03:30'))).toBe(true);
    expect(busNight(at('2026-12-06T23:40:00+03:30'))).toBe(true);
    expect(busNight(at('2026-12-06T06:00:00+03:30'))).toBe(false);
    expect(stopName('ایستگاه دانشگاه فردوسی')).toBe('ایستگاه دانشگاه فردوسی'); expect(stopName('حرم مطهر')).toBe('ایستگاه حرم مطهر');
  });
});

import { planTrip } from '../../src/trip/plan.js';
import type { Router } from '../../src/trip/neshan.js';
describe('combined trips with a metro line change', () => {
  // Line 1 runs west→east to the interchange X, line 2 continues from X north; walk sides are short.
  const S = [{ id: 'A', name: 'الف', lat: 36.30, lon: 59.50, lines: [1] as Array<1 | 2> }, { id: 'X', name: 'تقاطع', lat: 36.30, lon: 59.56, lines: [1, 2] as Array<1 | 2> },
    { id: 'B', name: 'ب', lat: 36.35, lon: 59.56, lines: [2] as Array<1 | 2> }];
  const router: Router = { configured: true, async route(_m, a, b) { const d = Math.hypot((a.lat - b.lat) * 111000, (a.lon - b.lon) * 89000); return { mode: 'pedestrian', durationS: Math.round(d / 1.2), distanceM: Math.round(d), traffic: 'none', source: 'neshan', fetchedAt: 0 }; },
    async geocode() { return null; }, stats: () => ({ calls: 0, day: '', cap: 0, lastFailure: null }) };
  const T = 1_800_000_000;
  const metro = async (line: 1 | 2, o: string, d: string, ready: number) => ({ status: 'ok', message: '', calendarWarning: false,
    options: [{ departEpoch: ready + 120, arriveEpoch: ready + 120 + 600, service: null, toward: `${line}:${o}>${d}`, confidence: 'model', eventId: `${line}${o}${d}`, derivedExtension: false }] });
  it('offers metro line 1, a change at the interchange (3 min, one fare), then line 2', async () => {
    const r = await planTrip({ lat: 36.3004, lon: 59.5003 }, { lat: 36.3504, lon: 59.5603 }, T, { stations: S, router, metro, bus: Object.assign(async () => [], {}), nowSec: T });
    const all = [...r.options, ...(r.alternatives ?? [])];
    const change = all.find(o => o.title.includes('تعویض خط'))!;
    expect(change).toBeTruthy();
    expect(change.legs.filter(l => l.type === 'metro').map(l => (l as { line: number }).line)).toEqual([1, 2]);
    expect(change.fare).toMatchObject({ state: 'known', rides: 1 });
  });
});
