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
export const BUS_RIDE_KMH = 15;          // assumption, disclosed: average speed along the stops incl. halts and traffic
export const MAX_PROPOSALS = 2;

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
      stops: best.j - best.i, rideM: Math.round(best.ride), rideS: Math.round(best.ride / (BUS_RIDE_KMH / 3.6)), walkStraightM: Math.round(best.walk),
      path: encodePolyline(v.points.slice(best.i, best.j + 1).map(p => [p.lat, p.lon] as const)), score: best.walk };
    const key = lineKey(v.ref), prev = bestByLine.get(key);
    if (!prev || proposal.score < prev.score) bestByLine.set(key, proposal);
  }
  return [...bestByLine.values()].sort((x, y) => x.score - y.score).slice(0, MAX_PROPOSALS + 1).map(({ score: _score, ...rest }) => rest);
}

export type BusPlanner = (origin: { lat: number; lon: number }, destination: { lat: number; lon: number }) => Promise<BusProposal[]>;

/** Adds the live wait at each boarding stop (one municipal call per distinct station, bounded by MAX_PROPOSALS + 1). */
export function createBusPlanner(deps: { variants: () => readonly BusVariant[]; eta: BusEta; /** The checked municipal station of each stop of a variant (stop-match.ts); without it the OSM ref is used as it is. */ stations?: (variantId: number, points: readonly StopPoint[]) => readonly VariantStop[] | null }): BusPlanner {
  return async (origin, destination) => {
    const variants = deps.variants();
    const found = proposeBus(origin, destination, variants).map(p => {
      if (!deps.stations) return p;
      const v = variants.find(x => x.id === p.variantId);
      const matched = v ? deps.stations(v.id, v.points)?.[p.boardIndex]?.match?.number ?? null : null;
      return { ...p, board: { ...p.board, station: matched } };
    });
    const stations = new Map<number, ReturnType<BusEta['arrivals']>>();
    return Promise.all(found.map(async p => {
      if (p.board.station === null) return { ...p, waitS: null, waitState: 'no_station' as const };
      if (!stations.has(p.board.station)) stations.set(p.board.station, deps.eta.arrivals(p.board.station));
      const answer = await stations.get(p.board.station)!;
      if (answer.status !== 'ok') return { ...p, waitS: null, waitState: 'unavailable' as const };
      const live = answer.arrivals.find(a => sameLine(a.line, p.ref) && a.state === 'live' && Number.isInteger(a.etaMin));
      return live ? { ...p, waitS: (live.etaMin as number) * 60, waitState: 'live' as const } : { ...p, waitS: null, waitState: 'unknown' as const };
    }));
  };
}
