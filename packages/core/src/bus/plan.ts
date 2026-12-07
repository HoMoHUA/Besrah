// Bus options for the door-to-door planner. Static guide + stop positions give the line and the two stops; the municipal
// system gives the live wait at the boarding stop. Never a timetable: when the system reports no estimate the wait is
// unknown and so is the arrival. The ride itself has no measured time, so it uses one disclosed constant speed.
import { readFileSync } from 'node:fs';
import { encodePolyline } from '../trip/polyline.js';
import type { BusEta } from './eta.js';
import type { StopPoint, VariantStop } from './stop-match.js';

export const GUIDE_URL = new URL('../../../../apps/miniapp/assets/bus-guide.json', import.meta.url);
export const MAX_STOP_WALK_M = 700;      // from the door to the boarding stop and from the last stop to the door (straight line)
export const MIN_RIDE_M = 600;
export const BUS_RIDE_KMH = 15;          // kept for older callers; the ride now uses busRideS() below
export const MAX_PROPOSALS = 4;          // lines offered for one trip (the planner shows the best ones as alternatives)

// ── The bus time model (docs/transit/BUS-TIME-MODEL-2026-12.md) ──
// Ride = time in traffic between the two stops + a loss at every stop on the way. Sources:
//   * TCQSM 2nd/3rd ed. (TRB, Part 4): dwell 20–30 s per stop in mixed traffic; acceleration/deceleration 1.2 m/s², i.e.
//     about v/a ≈ 7 s lost per stop at 30 km/h; buses run slower than cars on the same street.
//   * Mashhad bus organisation (Mehr / ILNA): average commercial speed 15 km/h on ordinary lines, 18.2 km/h fleet average.
//   * Waiting: half the headway for frequent service (headway ≤ 10–12 min, passengers arrive at random; Ansari Esfeh 2021);
//     Mashhad reports an average wait of 4.2 min (Bana) to about 9 min (IRNA). Without a live estimate we use 8 min.
export const BUS_DWELL_S = 20;           // passengers on and off, doors (TCQSM typical)
export const BUS_STOP_LOSS_S = 7;        // braking into and pulling out of the stop at 1.2 m/s² from ~30 km/h
export const BUS_TRAFFIC_FACTOR = 1.1;   // a bus in the same traffic is slower than the car the router timed
export const BUS_RUN_KMH = 22;           // running speed between stops when no router time exists (gives ~15–16 km/h overall)
export const BUS_WAIT_ESTIMATE_S = 8 * 60;
export const BUS_HEADWAY_ESTIMATE_S = 15 * 60;   // the bus after a missed one
export const TRANSFER_WALK_MAX_M = 350;  // between two bus stops for a change

/** Approximate ride time between two stops: router car time (traffic) × factor, or the distance at the running speed; plus every stop. */
export function busRideS(rideM: number, stops: number, carS: number | null): number {
  const running = carS !== null && Number.isFinite(carS) && carS > 0 ? carS * BUS_TRAFFIC_FACTOR : rideM / (BUS_RUN_KMH / 3.6);
  return Math.round(running + Math.max(0, stops - 1) * (BUS_DWELL_S + BUS_STOP_LOSS_S));
}

export interface BusVariant { id: number; ref: string; toward: string; points: readonly StopPoint[] }
export interface BusProposal {
  ref: string; toward: string; variantId: number; boardIndex: number;
  board: { lat: number; lon: number; name: string; station: number | null };
  alight: { lat: number; lon: number; name: string };
  stops: number; rideM: number; rideS: number; walkStraightM: number;
  /** The stops between boarding and alighting as an encoded line. */
  path: string;
  /** Minutes the municipal system gives for this line at the boarding stop; null when none was reported. */
  waitS: number | null;
  waitState: 'live' | 'unknown' | 'no_station' | 'unavailable';
}

const lineKey = (v: unknown): string => String(v ?? '').trim().replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/\//g, '.').toLowerCase();
export const sameLine = (a: unknown, b: unknown): boolean => lineKey(a) !== '' && lineKey(a) === lineKey(b);

function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371008.8, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Variant id -> line ref and destination terminal, from the Mini App's reviewed bus guide. */
export function loadGuideVariants(path: URL | string = GUIDE_URL): Map<number, { ref: string; toward: string }> {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { l?: Array<{ r?: unknown; v?: Array<{ i?: unknown; t?: unknown }> }> };
  const out = new Map<number, { ref: string; toward: string }>();
  for (const line of data.l ?? []) {
    if (typeof line.r !== 'string') continue;
    for (const v of line.v ?? []) if (Number.isSafeInteger(v.i) && typeof v.t === 'string') out.set(v.i as number, { ref: line.r, toward: v.t });
  }
  return out;
}

export function joinVariants(guide: ReadonlyMap<number, { ref: string; toward: string }>, points: ReadonlyMap<number, readonly StopPoint[]>): BusVariant[] {
  const out: BusVariant[] = [];
  for (const [id, pts] of points) { const g = guide.get(id); if (g && pts.length >= 3) out.push({ id, ref: g.ref, toward: g.toward, points: pts }); }
  return out;
}

/** The best boarding/alighting pair per line: both stops near the door, in travel order, with a real ride between them. */
export function proposeBus(origin: { lat: number; lon: number }, destination: { lat: number; lon: number }, variants: readonly BusVariant[]): Array<Omit<BusProposal, 'waitS' | 'waitState'>> {
  const direct = haversineM(origin, destination);
  const bestByLine = new Map<string, Omit<BusProposal, 'waitS' | 'waitState'> & { score: number }>();
  for (const v of variants) {
    const dO = v.points.map(p => haversineM(origin, p)), dD = v.points.map(p => haversineM(destination, p));
    let best: { i: number; j: number; walk: number; ride: number } | null = null;
    const cum: number[] = [0];
    for (let k = 1; k < v.points.length; k++) cum.push(cum[k - 1]! + haversineM(v.points[k - 1]!, v.points[k]!));
    for (let i = 0; i < v.points.length; i++) {
      if (dO[i]! > MAX_STOP_WALK_M) continue;
      for (let j = i + 2; j < v.points.length; j++) {
        if (dD[j]! > MAX_STOP_WALK_M) continue;
        const ride = cum[j]! - cum[i]!, walk = dO[i]! + dD[j]!;
        if (ride < MIN_RIDE_M || walk >= direct * 0.9) continue;   // a bus that saves nothing over walking is not an option
        if (!best || walk < best.walk) best = { i, j, walk, ride };
      }
    }
    if (!best) continue;
    const a = v.points[best.i]!, b = v.points[best.j]!;
    const proposal = { ref: v.ref, toward: v.toward, variantId: v.id, boardIndex: best.i,
      board: { lat: a.lat, lon: a.lon, name: a.name, station: a.ref }, alight: { lat: b.lat, lon: b.lon, name: b.name },
      stops: best.j - best.i, rideM: Math.round(best.ride), rideS: busRideS(best.ride, best.j - best.i, null), walkStraightM: Math.round(best.walk),
      path: encodePolyline(v.points.slice(best.i, best.j + 1).map(p => [p.lat, p.lon] as const)), score: best.walk };
    const key = lineKey(v.ref), prev = bestByLine.get(key);
    if (!prev || proposal.score < prev.score) bestByLine.set(key, proposal);
  }
  return [...bestByLine.values()].sort((x, y) => x.score - y.score).slice(0, MAX_PROPOSALS + 1).map(({ score: _score, ...rest }) => rest);
}

const lineBase = (ref: string) => lineKey(ref).split(/[./]/)[0] ?? '';
export interface BusTransfer { first: Omit<BusProposal, 'waitS' | 'waitState'>; second: Omit<BusProposal, 'waitS' | 'waitState'>; transferM: number }
/**
 * One change between two lines: a line near the origin, a line near the destination, and a stop of the first (after
 * boarding) within TRANSFER_WALK_MAX_M of a stop of the second (before alighting). Only when no single line serves the trip
 * well; the best few pairs by total walking, then fewest stops.
 */
export function proposeTransfers(origin: { lat: number; lon: number }, destination: { lat: number; lon: number }, variants: readonly BusVariant[], max = 3): BusTransfer[] {
  const direct = haversineM(origin, destination);
  const near = (p: { lat: number; lon: number }) => variants.map(v => ({ v, d: v.points.map(q => haversineM(p, q)) })).filter(x => x.d.some(d => d <= MAX_STOP_WALK_M));
  const A = near(origin), B = near(destination);
  const out: Array<BusTransfer & { score: number }> = [];
  const cumOf = (v: BusVariant) => { const c = [0]; for (let k = 1; k < v.points.length; k++) c.push(c[k - 1]! + haversineM(v.points[k - 1]!, v.points[k]!)); return c; };
  for (const a of A) {
    const i = a.d.reduce((bi, d, k) => (d < a.d[bi]! ? k : bi), 0);
    if (a.d[i]! > MAX_STOP_WALK_M) continue;
    const ca = cumOf(a.v);
    for (const b of B) {
      // the same line or a branch of it («38» and «38/1») is not a real change
      if (sameLine(a.v.ref, b.v.ref) || lineBase(a.v.ref) === lineBase(b.v.ref)) continue;
      const j = b.d.reduce((bj, d, k) => (d < b.d[bj]! ? k : bj), 0);
      if (b.d[j]! > MAX_STOP_WALK_M) continue;
      let best: { x: number; y: number; m: number } | null = null;
      for (let x = i + 2; x < a.v.points.length; x++) for (let y = 0; y <= j - 2; y++) {
        const m = haversineM(a.v.points[x]!, b.v.points[y]!);
        if (m <= TRANSFER_WALK_MAX_M && (!best || m + (x - i) * 40 < best.m + (best.x - i) * 40)) best = { x, y, m };
      }
      if (!best) continue;
      const cb = cumOf(b.v);
      const rideA = ca[best.x]! - ca[i]!, rideB = cb[j]! - cb[best.y]!;
      if (rideA < MIN_RIDE_M || rideB < MIN_RIDE_M || best.x - i < 3 || j - best.y < 3 || rideA + rideB > direct * 2.2) continue;
      const mk = (v: BusVariant, s: number, e: number, ride: number, walk: number) => {
        const p = v.points[s]!, q = v.points[e]!;
        return { ref: v.ref, toward: v.toward, variantId: v.id, boardIndex: s, board: { lat: p.lat, lon: p.lon, name: p.name, station: p.ref }, alight: { lat: q.lat, lon: q.lon, name: q.name },
          stops: e - s, rideM: Math.round(ride), rideS: busRideS(ride, e - s, null), walkStraightM: Math.round(walk),
          path: encodePolyline(v.points.slice(s, e + 1).map(pt => [pt.lat, pt.lon] as const)) };
      };
      out.push({ first: mk(a.v, i, best.x, rideA, a.d[i]!), second: mk(b.v, best.y, j, rideB, b.d[j]!), transferM: Math.round(best.m),
        score: a.d[i]! + b.d[j]! + best.m * 1.5 + (best.x - i + j - best.y) * 60 });
    }
  }
  const seen = new Set<string>();
  return out.sort((x, y) => x.score - y.score).filter(t => { const k = `${lineKey(t.first.ref)}>${lineKey(t.second.ref)}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max).map(({ score: _s, ...t }) => t);
}

export type BusPlanner = ((origin: { lat: number; lon: number }, destination: { lat: number; lon: number }) => Promise<BusProposal[]>) & {
  /** Two lines with one change, each with its own wait (live when the municipal system reports it). */
  transfers?: (origin: { lat: number; lon: number }, destination: { lat: number; lon: number }) => Promise<Array<{ first: BusProposal; second: BusProposal; transferM: number }>>;
};

/** Adds the live wait at each boarding stop (one municipal call per distinct station, bounded by MAX_PROPOSALS + 1). */
export function createBusPlanner(deps: { variants: () => readonly BusVariant[]; eta: BusEta; /** The checked municipal station of each stop of a variant (stop-match.ts); without it the OSM ref is used as it is. */ stations?: (variantId: number, points: readonly StopPoint[]) => readonly VariantStop[] | null }): BusPlanner {
  const withStation = (p: Omit<BusProposal, 'waitS' | 'waitState'>, variants: readonly BusVariant[]) => {
    if (!deps.stations) return p;
    const v = variants.find(x => x.id === p.variantId);
    const matched = v ? deps.stations(v.id, v.points)?.[p.boardIndex]?.match?.number ?? null : null;
    return { ...p, board: { ...p.board, station: matched } };
  };
  const live = (found: Array<Omit<BusProposal, 'waitS' | 'waitState'>>) => {
    const stations = new Map<number, ReturnType<BusEta['arrivals']>>();
    return Promise.all(found.map(async (p): Promise<BusProposal> => {
      if (p.board.station === null) return { ...p, waitS: null, waitState: 'no_station' as const };
      if (!stations.has(p.board.station)) stations.set(p.board.station, deps.eta.arrivals(p.board.station));
      const answer = await stations.get(p.board.station)!;
      if (answer.status !== 'ok') return { ...p, waitS: null, waitState: 'unavailable' as const };
      const hit = answer.arrivals.find(a => sameLine(a.line, p.ref) && a.state === 'live' && Number.isInteger(a.etaMin));
      return hit ? { ...p, waitS: (hit.etaMin as number) * 60, waitState: 'live' as const } : { ...p, waitS: null, waitState: 'unknown' as const };
    }));
  };
  const planner = (async (origin, destination) => {
    const variants = deps.variants();
    return live(proposeBus(origin, destination, variants).map(p => withStation(p, variants)));
  }) as BusPlanner;
  planner.transfers = async (origin, destination) => {
    const variants = deps.variants();
    const pairs = proposeTransfers(origin, destination, variants);
    const firsts = await live(pairs.map(t => withStation(t.first, variants)));
    const seconds = await live(pairs.map(t => withStation(t.second, variants)));
    return pairs.map((t, k) => ({ first: firsts[k]!, second: seconds[k]!, transferM: t.transferM }));
  };
  return planner;
}
