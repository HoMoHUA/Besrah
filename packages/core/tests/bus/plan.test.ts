import { describe, it, expect } from 'vitest';
import { BUS_WAIT_ESTIMATE_S, createBusPlanner, proposeBus, sameLine, type BusVariant } from '../../src/bus/plan.js';
import { planTrip } from '../../src/trip/plan.js';
import { decodePolyline } from '../../src/trip/polyline.js';
import { optionFare } from '../../src/trip/fares.js';
import type { Router } from '../../src/trip/neshan.js';
import type { BusEta, BusEtaResult } from '../../src/bus/eta.js';

// A straight east-west line of 8 stops, 600 m apart, along lat 36.30.
const stop = (i: number, ref: number | null) => ({ lat: 36.3, lon: 59.5 + i * 0.0067, ref, name: `ایستگاه ${i}` });
const line = (ref: string, shift = 0): BusVariant => ({ id: 100 + shift, ref, toward: 'پایانه شرق', points: Array.from({ length: 8 }, (_, i) => stop(i, 4000 + i)) });
const ORIGIN = { lat: 36.3005, lon: 59.5 + 0.0067 * 0.5 }, DEST = { lat: 36.3004, lon: 59.5 + 0.0067 * 6.4 };   // near stop 0/1 and stop 6

describe('proposeBus', () => {
  it('boards near the door, alights near the destination, in travel order, and only where a bus beats walking', () => {
    const [p] = proposeBus(ORIGIN, DEST, [line('38')]);
    expect(p).toMatchObject({ ref: '38', toward: 'پایانه شرق' });
    expect(p!.stops).toBeGreaterThanOrEqual(4); expect(p!.rideM).toBeGreaterThan(2000);
    expect(decodePolyline(p!.path)!.length).toBe(p!.stops + 1);
    // the opposite direction does not take you east
    const reverse: BusVariant = { ...line('39'), points: [...line('39').points].reverse() };
    expect(proposeBus(ORIGIN, DEST, [reverse])).toEqual([]);
    // a destination a few hundred metres away is a walk, not a bus
    expect(proposeBus(ORIGIN, { lat: 36.3004, lon: 59.5 + 0.0067 * 1.2 }, [line('38')])).toEqual([]);
  });
  it('keeps the best variant per line and at most five lines (several lines are offered as alternatives)', () => {
    const many = [line('38', 0), line('38', 1), line('2', 2), line('3', 3), line('4', 4)];
    const out = proposeBus(ORIGIN, DEST, many);
    expect(new Set(out.map(p => p.ref)).size).toBe(out.length); expect(out.length).toBeLessThanOrEqual(5);
  });
  it('compares line numbers the way the municipal system writes them', () => { expect(sameLine('38/1', '38.1')).toBe(true); expect(sameLine('۳۸', '38')).toBe(true); expect(sameLine('38', '38.1')).toBe(false); expect(sameLine('', '')).toBe(false); });
});

describe('createBusPlanner: the wait is the municipal estimate or unknown, never invented', () => {
  const eta = (state: 'live' | 'no_bus' | 'stale', status: BusEtaResult['status'] = 'ok'): BusEta => ({ arrivals: async station => ({ schemaVersion: 1, status, station: Number(station), source: 'mashhad_geoportal' as never, retrievedAt: '', note: '',
    arrivals: [{ line: '38', destination: 'x', etaMin: state === 'live' ? 7 : null, state, bus: null }] }) });
  it('live minutes become seconds; no estimate, a stale bus, an outage and an unmatched stop are all unknown', async () => {
    const run = async (e: BusEta, stations?: () => null) => (await createBusPlanner({ variants: () => [line('38')], eta: e, ...(stations ? { stations } : {}) })(ORIGIN, DEST))[0]!;
    expect(await run(eta('live'))).toMatchObject({ waitS: 420, waitState: 'live' });
    expect(await run(eta('no_bus'))).toMatchObject({ waitS: null, waitState: 'unknown' });
    expect(await run(eta('stale'))).toMatchObject({ waitS: null, waitState: 'unknown' });
    expect(await run(eta('live', 'unavailable'))).toMatchObject({ waitS: null, waitState: 'unavailable' });
    expect(await run(eta('live'), () => null)).toMatchObject({ waitS: null, waitState: 'no_station' });
  });
});

describe('planTrip with a bus', () => {
  const router: Router = { configured: true, async route(_m, a, b) { const d = Math.hypot((a.lat - b.lat) * 111000, (a.lon - b.lon) * 89000); return { mode: 'pedestrian', durationS: Math.round(d / 1.2), distanceM: Math.round(d), traffic: 'none', source: 'neshan', fetchedAt: 0 }; },
    async geocode() { return null; }, stats: () => ({ calls: 0, day: '', cap: 0, lastFailure: null }) };
  const run = (waitS: number | null) => planTrip(ORIGIN, DEST, 1_800_000_000, { stations: [], router, metro: null, nowSec: 1_800_000_000,
    bus: async () => proposeBus(ORIGIN, DEST, [line('38')]).map(p => ({ ...p, waitS, waitState: waitS === null ? 'unknown' as const : 'live' as const })) });
  it('a live wait gives a bus option with a real arrival; the ride is an assumption and the fare is the flat bus fare', async () => {
    const r = await run(600);
    const bus = r.options.find(o => o.kind === 'bus')!;
    expect(bus).toBeTruthy(); expect(bus.arriveEpoch).not.toBeNull();
    const ride = bus.legs.find(l => l.type === 'bus')!;
    expect(ride).toMatchObject({ type: 'bus', line: '38', waitS: 600, basis: 'assumption' });
    expect(bus.arriveEpoch! - 1_800_000_000).toBeGreaterThanOrEqual(600 + (ride as { durationS: number }).durationS);
    expect(optionFare(bus.legs)).toMatchObject({ state: 'known', toman: 3000 });
  });
  it('no reported wait: the bus gets an estimated wait (city average), labelled as an estimate, and an approximate arrival', async () => {
    const r = await run(null);
    const bus = r.options.find(o => o.kind === 'bus')!;
    expect(bus).toBeTruthy(); expect(bus.arriveEpoch).not.toBeNull();
    const ride = bus.legs.find(l => l.type === 'bus')!;
    expect(ride).toMatchObject({ waitS: null, waitAtStopS: BUS_WAIT_ESTIMATE_S, waitBasis: 'estimate' });
    expect(bus.notes.join(' ')).toMatch(/تخمین/);
  });
  it('a bus that passes before you reach the stop: the next one is estimated one headway later', async () => {
    const r = await run(30);
    const ride = r.options.find(o => o.kind === 'bus')!.legs.find(l => l.type === 'bus')!;
    expect(ride).toMatchObject({ waitBasis: 'next_estimate' });
  });
});
