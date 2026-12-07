// Door-to-door trip planner between two real points. Pure given its dependencies (router, metro planner, station geometry).
// Rules: a leg is `routed` (a router measured it), `model` (the metro timetable model) or `assumption` (a fixed, disclosed constant).
// A leg nobody measured stays `unknown`; straight-line distance is never presented as a duration or an ETA.
import { optionFare, type Fare } from './fares.js';
import { epochToTehranHms, tehranDay } from '../time.js';
import { encodePolyline, type RouteStep } from './polyline.js';
import { BUS_HEADWAY_ESTIMATE_S, BUS_WAIT_ESTIMATE_S, MAX_PROPOSALS, type BusPlanner, type BusProposal } from '../bus/plan.js';
import { RouterError, type LatLon, type RouteLeg, type Router } from './neshan.js';

export const ACCESS_S = 180;   // station entrance to platform, assumption
export const EGRESS_S = 120;   // platform to station exit, assumption
export const MAX_STATION_WALK_M = 6000;
export const NEAREST_PER_SIDE = 3;
export const MAX_PAIRS = 4;
export const WALK_DIRECT_MAX_M = 3500;

export interface StationGeo { id: string; name: string; lat: number; lon: number; lines: readonly (1 | 2)[] }
export interface MetroOption { departEpoch: number; arriveEpoch: number; service: 'A' | 'B' | null; toward: string; confidence: string; eventId: string | null; derivedExtension: boolean }
export interface MetroAnswer { status: string; message: string; options: readonly MetroOption[]; calendarWarning: boolean }
export type MetroPlanner = (line: 1 | 2, originId: string, destinationId: string, readyEpoch: number) => Promise<MetroAnswer>;

export type Leg =
  | { type: 'walk'; from: string; to: string; durationS: number | null; distanceM: number | null; /** `estimate`: a short change between stops, straight line × 1.3 at 4.5 km/h, not routed. */ basis: 'routed' | 'unknown' | 'estimate'; straightLineM: number; path?: string; steps?: RouteStep[] }
  | { type: 'station_access' | 'station_egress'; durationS: number; basis: 'assumption' }
  | { type: 'metro'; line: 1 | 2; service: 'A' | 'B' | null; toward: string; from: string; to: string; departAt: string; arriveAt: string; durationS: number; basis: 'model'; confidence: string; eventId: string | null; /** Boarding and alighting stations, as an encoded line (not the track). */ path?: string }
  | { type: 'bus'; line: string; toward: string; from: string; to: string; stops: number; /** Additive (2026-12-07): the municipal number of the boarding stop (its live arrivals), when known. */ station?: number | null; /** Live wait at the boarding stop from the municipal system, or null when it reported none. */ waitS: number | null; durationS: number; basis: 'assumption'; path?: string;
      /** Additive (2026-12-06): the wait once you are at the stop, and where it comes from: the live report, the bus after a missed one
       *  (live + typical headway), or the city-average estimate when nothing is reported. */ waitAtStopS?: number; waitBasis?: 'live' | 'next_estimate' | 'estimate' }
  | { type: 'car'; durationS: number; distanceM: number; basis: 'routed'; traffic: 'provider_traffic'; path?: string; steps?: RouteStep[] };

export interface TripOption {
  id: string; kind: 'metro' | 'bus' | 'car' | 'walk'; title: string;
  leaveAt: string | null; leaveEpoch: number | null; arriveAt: string | null; arriveEpoch: number | null; totalS: number | null;
  legs: Leg[];
  /** Why this option is on screen: the earliest arrival, or a whole-trip alternative (another mode, another boarding station). */
  choice?: 'earliest' | 'other_mode' | 'other_station';
  ifMissed: { departAt: string; arriveAt: string | null } | null; notes: string[];
  /** Metro option without a routed walk: only the platform times are known, never the arrival. */
  platformDepartures?: Array<{ departAt: string; arriveAtStation: string }>;
  /** Additive (2026-11-19): what the trip costs, or why that is unknown. See `fares.ts`. */
  fare?: Fare;
  /** Additive (2026-12-06): which modes the trip combines, e.g. ['bus', 'metro']. */
  modes?: Array<'walk' | 'bus' | 'metro' | 'car'>;
}
export interface TripResult {
  schemaVersion: 1; status: 'ok' | 'partial' | 'unavailable'; reason: string; readyAt: string; readyEpoch: number;
  origin: LatLon; destination: LatLon; options: TripOption[];
  /** Additive (2026-12-06): more whole-trip choices (other bus lines, bus + metro, one change between buses), best first; shown folded. */
  alternatives?: TripOption[];
  assumptions: { stationAccessS: number; stationEgressS: number; note: string };
  routing: { provider: 'neshan' | null; walk: 'routed' | 'unavailable'; car: 'routed' | 'unavailable'; trafficLabel: string };
  disclaimers: string[];
}

export const hhmm = (epoch: number): string => epochToTehranHms(epoch).slice(0, 5);
export function haversineM(a: LatLon, b: LatLon): number {
  const R = 6371008.8, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const DISCLAIMERS = [
  'زمان مترو از مدل برنامهٔ قطار می آید، نه موقعیت زنده؛ پیاده روی و خودرو را سرویس مسیریابی اندازه گرفته است.',
  'ورود از در ایستگاه تا سکو و خروج از آن، دو زمان فرضی و ثابت اند و در جزئیات با برچسب «فرض» آمده اند.',
  'هزینه، موجودی خودرو و زمان رسیدن اتوبوس یا تاکسی در این نتیجه نیست.',
];

interface Pair { o: StationGeo; d: StationGeo; line: 1 | 2; straight: number }
interface Candidate { option: TripOption; arrive: number; pairKey: string }

export interface TripDeps { stations: readonly StationGeo[]; router: Router; metro: MetroPlanner | null; /** Bus lines near both ends with the live wait at the boarding stop; null when buses are not offered. */ bus?: BusPlanner | null; nowSec: number; /** The user's own limit for each walking leg to/from a station, in seconds (a stated preference, never inferred). */ maxWalkS?: number }

function shortlist(origin: LatLon, destination: LatLon, stations: readonly StationGeo[]): Pair[] {
  const near = (p: LatLon) => stations.map(s => ({ s, m: haversineM(p, s) })).filter(x => x.m <= MAX_STATION_WALK_M).sort((a, b) => a.m - b.m).slice(0, NEAREST_PER_SIDE);
  const O = near(origin), D = near(destination), pairs: Pair[] = [];
  for (const o of O) for (const d of D) {
    if (o.s.id === d.s.id) continue;
    for (const line of o.s.lines) if (d.s.lines.includes(line)) pairs.push({ o: o.s, d: d.s, line, straight: o.m + d.m });
  }
  return pairs.sort((a, b) => a.straight - b.straight).slice(0, MAX_PAIRS);
}

/** The provider's line and turn instructions for a leg, when it sent them. */
const geom = (r: RouteLeg | null | undefined) => ({ ...(r?.path ? { path: r.path } : {}), ...(r?.path && r.steps?.length ? { steps: r.steps } : {}) });

async function leg(router: Router, mode: 'pedestrian' | 'car', a: LatLon, b: LatLon): Promise<RouteLeg | null> {
  try { return await router.route(mode, a, b); } catch (error) { if (error instanceof RouterError || error instanceof Error) return null; return null; }
}

export async function planTrip(origin: LatLon, destination: LatLon, readyEpoch: number, deps: TripDeps): Promise<TripResult> {
  const { router, stations } = deps;
  const direct = haversineM(origin, destination);
  const pairs = deps.metro && direct > 900 ? shortlist(origin, destination, stations) : [];

  // Walk legs are measured once per distinct station (cached by the router as well).
  const walkTo = new Map<string, Promise<RouteLeg | null>>(), walkFrom = new Map<string, Promise<RouteLeg | null>>();
  for (const p of pairs) {
    if (!walkTo.has(p.o.id)) walkTo.set(p.o.id, router.configured ? leg(router, 'pedestrian', origin, p.o) : Promise.resolve(null));
    if (!walkFrom.has(p.d.id)) walkFrom.set(p.d.id, router.configured ? leg(router, 'pedestrian', p.d, destination) : Promise.resolve(null));
  }
  // A live bus report describes the next few minutes; for a trip planned for later it does not apply and the wait is estimated.
  const liveValid = readyEpoch - deps.nowSec <= 600;
  const forNow = (list: BusProposal[]) => (liveValid ? list : list.map(b => ({ ...b, waitS: null })));
  const busP: Promise<BusProposal[]> = deps.bus && direct > 900 ? deps.bus(origin, destination).then(forNow).catch(() => []) : Promise.resolve([]);
  const carP = router.configured && direct > 700 ? leg(router, 'car', origin, destination) : Promise.resolve(null);
  const walkDirectP = router.configured && direct <= WALK_DIRECT_MAX_M ? leg(router, 'pedestrian', origin, destination) : Promise.resolve(null);

  const candidates: Candidate[] = [];
  const unrouted: TripOption[] = [];
  let metroProblem: string | null = null, excludedByWalk = 0;
  await Promise.all(pairs.map(async p => {
    const wa = await walkTo.get(p.o.id)!, wb = await walkFrom.get(p.d.id)!;
    const walkA = wa?.durationS ?? null, walkB = wb?.durationS ?? null;
    if (deps.maxWalkS && ((walkA ?? 0) > deps.maxWalkS || (walkB ?? 0) > deps.maxWalkS)) { excludedByWalk++; return; }
    const ready = walkA === null ? readyEpoch : readyEpoch + walkA + ACCESS_S;
    let answer: MetroAnswer;
    try { answer = await deps.metro!(p.line, p.o.id, p.d.id, ready); } catch { metroProblem = 'metro_unavailable'; return; }
    if (!answer.options.length) { metroProblem ??= answer.status; return; }
    const first = (x: LatLon, s: StationGeo, to: boolean, w: RouteLeg | null): Leg => to
      ? { type: 'walk', from: 'مبدأ', to: `ایستگاه ${s.name}`, durationS: w?.durationS ?? null, distanceM: w?.distanceM ?? null, basis: w ? 'routed' : 'unknown', straightLineM: Math.round(haversineM(x, s)), ...geom(w) }
      : { type: 'walk', from: `ایستگاه ${s.name}`, to: 'مقصد', durationS: w?.durationS ?? null, distanceM: w?.distanceM ?? null, basis: w ? 'routed' : 'unknown', straightLineM: Math.round(haversineM(s, x)), ...geom(w) };
    if (walkA === null || walkB === null) {
      // No measured walk: show only what the timetable model knows, with no arrival time.
      unrouted.push({ id: `m:${p.o.id}:${p.d.id}:${p.line}`, kind: 'metro', title: `مترو از ${p.o.name} به ${p.d.name}`, leaveAt: null, leaveEpoch: null, arriveAt: null, arriveEpoch: null, totalS: null,
        legs: [first(origin, p.o, true, wa), { type: 'metro', line: p.line, service: answer.options[0]!.service, toward: answer.options[0]!.toward, from: p.o.name, to: p.d.name, departAt: hhmm(answer.options[0]!.departEpoch), arriveAt: hhmm(answer.options[0]!.arriveEpoch), durationS: Math.round(answer.options[0]!.arriveEpoch - answer.options[0]!.departEpoch), basis: 'model', path: encodePolyline([[p.o.lat, p.o.lon], [p.d.lat, p.d.lon]]), confidence: answer.options[0]!.confidence, eventId: answer.options[0]!.eventId }, first(destination, p.d, false, wb)],
        ifMissed: null, notes: ['زمان پیاده روی تا ایستگاه اندازه گیری نشده است؛ زمان رسیدن به مقصد نامعلوم است.'],
        platformDepartures: answer.options.slice(0, 3).map(o => ({ departAt: hhmm(o.departEpoch), arriveAtStation: hhmm(o.arriveEpoch) })) });
      return;
    }
    const sorted = [...answer.options].sort((a, b) => a.arriveEpoch - b.arriveEpoch || a.departEpoch - b.departEpoch);
    const best = sorted[0]!;
    const leaveEpoch = Math.max(readyEpoch, best.departEpoch - ACCESS_S - walkA);
    const arrive = best.arriveEpoch + EGRESS_S + walkB;
    const later = [...answer.options].filter(o => o.departEpoch > best.departEpoch).sort((a, b) => a.departEpoch - b.departEpoch)[0];
    const notes: string[] = [];
    if (answer.calendarWarning) notes.push('برنامهٔ این روز در مدل تخمینی است و تعطیلی رسمی بررسی نشده.');
    if (best.derivedExtension) notes.push('بخشی از زمان این قطار از برآورد مدل می آید.');
    candidates.push({ pairKey: `${p.o.id}>${p.d.id}`, arrive, option: {
      id: `m:${p.o.id}:${p.d.id}:${p.line}:${best.eventId ?? best.departEpoch}`, kind: 'metro', title: `مترو از ${p.o.name} به ${p.d.name}`,
      leaveAt: hhmm(leaveEpoch), leaveEpoch, arriveAt: hhmm(arrive), arriveEpoch: arrive, totalS: arrive - leaveEpoch,
      legs: [first(origin, p.o, true, wa), { type: 'station_access', durationS: ACCESS_S, basis: 'assumption' },
        { type: 'metro', line: p.line, service: best.service, toward: best.toward, from: p.o.name, to: p.d.name, departAt: hhmm(best.departEpoch), arriveAt: hhmm(best.arriveEpoch), durationS: Math.round(best.arriveEpoch - best.departEpoch), basis: 'model', path: encodePolyline([[p.o.lat, p.o.lon], [p.d.lat, p.d.lon]]), confidence: best.confidence, eventId: best.eventId },
        { type: 'station_egress', durationS: EGRESS_S, basis: 'assumption' }, first(destination, p.d, false, wb)],
      ifMissed: later ? { departAt: hhmm(later.departEpoch), arriveAt: hhmm(later.arriveEpoch + EGRESS_S + walkB) } : null, notes } });
  }));

  // Bus options: walk to the stop, the wait (live from the municipal system, else estimated), the ride (time model in
  // bus/plan.ts), walk to the door. Each line is its own candidate, so several lines can be offered for the same trip.
  const busUnknown: TripOption[] = [];
  const peak = peakFactor(readyEpoch), night = busNight(readyEpoch);
  let nightSkipped = 0;
  const walkLeg = (from: string, to: string, w: RouteLeg | null, straight: number): Leg => ({ type: 'walk', from, to, durationS: w?.durationS ?? null, distanceM: w?.distanceM ?? null, basis: w ? 'routed' : 'unknown', straightLineM: Math.round(straight), ...geom(w) });
  await Promise.all((await busP).slice(0, MAX_PROPOSALS + 1).map(async b => {
    const wa = router.configured ? await leg(router, 'pedestrian', origin, b.board) : null, wb = router.configured ? await leg(router, 'pedestrian', b.alight, destination) : null;
    const walkA = wa?.durationS ?? null, walkB = wb?.durationS ?? null;
    if (deps.maxWalkS && ((walkA ?? 0) > deps.maxWalkS || (walkB ?? 0) > deps.maxWalkS)) return;
    const rideS = Math.round(b.rideS * peak);
    const known = walkA !== null && walkB !== null;
    const wait = busWait(b.waitS, walkA ?? 0);
    if (night && wait.basis !== 'live') { nightSkipped++; return; }
    const legs: Leg[] = [walkLeg('مبدأ', stopName(b.board.name), wa, haversineM(origin, b.board)), busLeg(b, rideS, wait), walkLeg(stopName(b.alight.name), 'مقصد', wb, haversineM(b.alight, destination))];
    const notes = busNotes(wait.basis, peak);
    const base = { id: `b:${b.variantId}:${b.boardIndex}`, kind: 'bus' as const, title: `اتوبوس خط ${b.ref}`, ifMissed: null, notes, legs, modes: ['walk', 'bus'] as TripOption['modes'] };
    if (known) {
      const leaveEpoch = readyEpoch + (wait.basis === 'live' ? Math.max(0, b.waitS! - walkA!) : 0);
      const arrive = readyEpoch + walkA! + wait.atStopS + rideS + walkB!;
      candidates.push({ pairKey: `bus:${b.ref}`, arrive: arrive + (wait.basis === 'live' ? 0 : ESTIMATE_PENALTY_S), option: { ...base, leaveAt: hhmm(leaveEpoch), leaveEpoch, arriveAt: hhmm(arrive), arriveEpoch: arrive, totalS: arrive - leaveEpoch } });
    } else {
      notes.push('مسیر پیاده تا ایستگاه اندازه گیری نشد؛ زمان رسیدن به مقصد نامعلوم است.');
      busUnknown.push({ ...base, leaveAt: null, leaveEpoch: null, arriveAt: null, arriveEpoch: null, totalS: null });
    }
  }));

  // Combined trips. (1) Two buses with one change, when the planner offers them. (2) Bus to a metro station and the metro on,
  // when the walk to the station is long. (3) Metro, then a bus from the exit station to the door, when that walk is long.
  // Walks between two stops are short estimates; the walks at both ends are routed.
  const combos: Candidate[] = [];
  if (deps.bus && direct > 1500 && !night) {
    const transfers = (deps.bus.transfers ? await deps.bus.transfers(origin, destination).catch(() => []) : []).map(t => (liveValid ? t : { ...t, first: { ...t.first, waitS: null }, second: { ...t.second, waitS: null } }));
    await Promise.all(transfers.slice(0, 3).map(async t => {
      const wa = router.configured ? await leg(router, 'pedestrian', origin, t.first.board) : null, wb = router.configured ? await leg(router, 'pedestrian', t.second.alight, destination) : null;
      if (!wa || !wb || (deps.maxWalkS && (wa.durationS > deps.maxWalkS || wb.durationS > deps.maxWalkS))) return;
      const r1 = Math.round(t.first.rideS * peak), r2 = Math.round(t.second.rideS * peak);
      const w1 = busWait(t.first.waitS, wa.durationS);
      const change = shortWalkS(t.transferM);
      const atSecond = wa.durationS + w1.atStopS + r1 + change;
      const w2 = busWait(t.second.waitS, atSecond);
      const leaveEpoch = readyEpoch + (w1.basis === 'live' ? Math.max(0, t.first.waitS! - wa.durationS) : 0);
      const arrive = readyEpoch + atSecond + w2.atStopS + r2 + wb.durationS;
      combos.push({ pairKey: `bus2:${t.first.ref}>${t.second.ref}`, arrive: arrive + ESTIMATE_PENALTY_S, option: {
        id: `bb:${t.first.variantId}:${t.first.boardIndex}:${t.second.variantId}:${t.second.boardIndex}`, kind: 'bus', title: `اتوبوس ${t.first.ref} و سپس ${t.second.ref}`,
        leaveAt: hhmm(leaveEpoch), leaveEpoch, arriveAt: hhmm(arrive), arriveEpoch: arrive, totalS: arrive - leaveEpoch, ifMissed: null, modes: ['walk', 'bus'],
        legs: [walkLeg('مبدأ', stopName(t.first.board.name), wa, haversineM(origin, t.first.board)), busLeg(t.first, r1, w1),
          ...(t.transferM >= 30 ? [{ type: 'walk' as const, from: stopName(t.first.alight.name), to: stopName(t.second.board.name), durationS: change, distanceM: Math.round(t.transferM * 1.3), basis: 'estimate' as const, straightLineM: t.transferM }] : []),
          busLeg(t.second, r2, w2), walkLeg(stopName(t.second.alight.name), 'مقصد', wb, haversineM(t.second.alight, destination))],
        notes: [...busNotes(w1.basis === 'live' && w2.basis === 'live' ? 'live' : 'estimate', peak), t.transferM >= 30 ? 'یک بار تعویض اتوبوس؛ پیاده روی بین دو ایستگاه تخمینی است.' : `تعویض اتوبوس در همان ایستگاه (${t.first.alight.name}).`] } });
    }));
    if (deps.metro) {
      // Stations a bus can reach (up to 5 km) on both sides, sharing a line; at least one side too far to walk comfortably.
      const reach = (p: LatLon) => stations.map(st => ({ st, m: haversineM(p, st) })).filter(x => x.m <= 5000).sort((a, b) => a.m - b.m).slice(0, 4);
      // A change of metro line happens at a station that serves both (Shariati); the planner above covers one line only.
      const wide: Array<Pair & { via?: StationGeo; line2?: 1 | 2 }> = [];
      for (const o of reach(origin)) for (const d of reach(destination)) {
        if (o.st.id === d.st.id) continue;
        const walkable = o.m <= WALK_SIDE_M && d.m <= WALK_SIDE_M;
        for (const line of o.st.lines) {
          if (d.st.lines.includes(line)) { if (!walkable) wide.push({ o: o.st, d: d.st, line, straight: o.m + d.m }); continue; }
          for (const line2 of d.st.lines) {
            const via = stations.find(x => x.lines.includes(line) && x.lines.includes(line2) && x.id !== o.st.id && x.id !== d.st.id);
            if (via) wide.push({ o: o.st, d: d.st, line, line2, via, straight: o.m + d.m + 400 });
          }
        }
      }
      const chosenPairs = wide.sort((a, b) => a.straight - b.straight).slice(0, 3);
      await Promise.all(chosenPairs.map(async p => {
        const viaBusA = haversineM(origin, p.o) > WALK_SIDE_M, viaBusB = haversineM(p.d, destination) > WALK_SIDE_M;
        const legsA: Leg[] = [], legsB: Leg[] = [], titleParts: string[] = [], modes: NonNullable<TripOption['modes']> = ['walk'];
        let tA = 0, leaveDelay = 0, anyEstimate = false;
        // Side A: to the station.
        if (viaBusA) {
          const b = forNow(await deps.bus!(origin, p.o).catch(() => [] as BusProposal[])).find(x => haversineM(x.alight, p.o) <= 500);
          if (!b) return;
          const wa = router.configured ? await leg(router, 'pedestrian', origin, b.board) : null;
          if (!wa) return;
          const r = Math.round(b.rideS * peak), w = busWait(b.waitS, wa.durationS), egress = shortWalkS(haversineM(b.alight, p.o));
          if (w.basis !== 'live') anyEstimate = true;
          if (w.basis === 'live') leaveDelay = Math.max(0, b.waitS! - wa.durationS);
          tA = wa.durationS + w.atStopS + r + egress;
          legsA.push(walkLeg('مبدأ', stopName(b.board.name), wa, haversineM(origin, b.board)), busLeg(b, r, w),
            { type: 'walk', from: stopName(b.alight.name), to: `ایستگاه مترو ${p.o.name}`, durationS: egress, distanceM: Math.round(haversineM(b.alight, p.o) * 1.3), basis: 'estimate', straightLineM: Math.round(haversineM(b.alight, p.o)) });
          titleParts.push(`اتوبوس ${b.ref}`); modes.push('bus');
        } else {
          const wa = await (walkTo.get(p.o.id) ?? (router.configured ? leg(router, 'pedestrian', origin, p.o) : Promise.resolve(null)));
          if (!wa) return;
          tA = wa.durationS;
          legsA.push(walkLeg('مبدأ', `ایستگاه مترو ${p.o.name}`, wa, haversineM(origin, p.o)));
        }
        const atPlatform = readyEpoch + leaveDelay + tA + ACCESS_S;
        const ride = async (line: 1 | 2, a: StationGeo, b: StationGeo, at: number) => {
          try { return [...(await deps.metro!(line, a.id, b.id, at)).options].filter(o => o.departEpoch >= at).sort((x, y) => x.arriveEpoch - y.arriveEpoch)[0] ?? null; } catch { return null; }
        };
        const metroLeg = (line: 1 | 2, a: StationGeo, b: StationGeo, x: MetroOption): Leg => ({ type: 'metro', line, service: x.service, toward: x.toward, from: a.name, to: b.name, departAt: hhmm(x.departEpoch), arriveAt: hhmm(x.arriveEpoch), durationS: Math.round(x.arriveEpoch - x.departEpoch), basis: 'model', path: encodePolyline([[a.lat, a.lon], [b.lat, b.lon]]), confidence: x.confidence, eventId: x.eventId });
        const m1 = await ride(p.line, p.o, p.via ?? p.d, atPlatform);
        if (!m1) return;
        const m2 = p.via ? await ride(p.line2!, p.via, p.d, m1.arriveEpoch + LINE_CHANGE_S) : null;
        if (p.via && !m2) return;
        const m = { ...(m2 ?? m1), departEpoch: m1.departEpoch, eventId: m1.eventId };
        const metroLegs: Leg[] = p.via && m2
          ? [metroLeg(p.line, p.o, p.via, m1), { type: 'walk', from: `سکوی خط ${p.line} ${p.via.name}`, to: `سکوی خط ${p.line2} ${p.via.name}`, durationS: LINE_CHANGE_S, distanceM: null, basis: 'estimate', straightLineM: 0 }, metroLeg(p.line2!, p.via, p.d, m2)]
          : [metroLeg(p.line, p.o, p.d, m1)];
        titleParts.push(p.via ? `مترو ${p.o.name} تا ${p.d.name} (تعویض خط در ${p.via.name})` : `مترو ${p.o.name} تا ${p.d.name}`); modes.push('metro');
        // Side B: from the station to the door. A live bus report is for now, not for when the train arrives: estimated.
        let tB = 0;
        if (viaBusB) {
          const b = (await deps.bus!(p.d, destination).catch(() => [] as BusProposal[])).find(x => haversineM(x.board, p.d) <= 500);
          if (!b) return;
          const wb = router.configured ? await leg(router, 'pedestrian', b.alight, destination) : null;
          if (!wb) return;
          const access = shortWalkS(haversineM(p.d, b.board)), w = busWait(null, 0), r = Math.round(b.rideS * peak);
          anyEstimate = true;
          tB = access + w.atStopS + r + wb.durationS;
          legsB.push({ type: 'walk', from: `ایستگاه مترو ${p.d.name}`, to: stopName(b.board.name), durationS: access, distanceM: Math.round(haversineM(p.d, b.board) * 1.3), basis: 'estimate', straightLineM: Math.round(haversineM(p.d, b.board)) },
            busLeg(b, r, w), walkLeg(stopName(b.alight.name), 'مقصد', wb, haversineM(b.alight, destination)));
          titleParts.push(`اتوبوس ${b.ref}`); if (!modes.includes('bus')) modes.push('bus');
        } else {
          const wb = await (walkFrom.get(p.d.id) ?? (router.configured ? leg(router, 'pedestrian', p.d, destination) : Promise.resolve(null)));
          if (!wb) return;
          tB = wb.durationS;
          legsB.push(walkLeg(`ایستگاه مترو ${p.d.name}`, 'مقصد', wb, haversineM(p.d, destination)));
        }
        const leaveEpoch = viaBusA ? readyEpoch + leaveDelay : Math.max(readyEpoch, m.departEpoch - ACCESS_S - tA);
        const arrive = m.arriveEpoch + EGRESS_S + tB;
        if (deps.maxWalkS && [...legsA, ...legsB].some(l => l.type === 'walk' && (l.durationS ?? 0) > deps.maxWalkS!)) return;
        combos.push({ pairKey: `combo:${p.o.id}>${p.via?.id ?? ''}>${p.d.id}:${viaBusA}:${viaBusB}`, arrive: arrive + (anyEstimate ? ESTIMATE_PENALTY_S : 0), option: {
          id: `c:${p.o.id}:${p.d.id}:${m.eventId ?? m.departEpoch}:${viaBusA ? 'b' : 'w'}${viaBusB ? 'b' : 'w'}`, kind: 'metro', title: titleParts.join('، سپس '),
          leaveAt: hhmm(leaveEpoch), leaveEpoch, arriveAt: hhmm(arrive), arriveEpoch: arrive, totalS: arrive - leaveEpoch, ifMissed: null, modes,
          legs: [...legsA, { type: 'station_access', durationS: ACCESS_S, basis: 'assumption' }, ...metroLegs,
            { type: 'station_egress', durationS: EGRESS_S, basis: 'assumption' }, ...legsB],
          notes: [...busNotes(anyEstimate ? 'estimate' : 'live', peak), 'زمان مترو از مدل برنامهٔ قطار است؛ اگر اتوبوس دیر برسد، قطار بعدی را در نظر بگیرید.'] } });
      }));
    }
  }

  const car = await carP, walkDirect = await walkDirectP;
  const others: Candidate[] = [];
  if (car) others.push({ pairKey: 'car', arrive: readyEpoch + car.durationS, option: { id: 'car', kind: 'car', title: 'با خودرو', leaveAt: hhmm(readyEpoch), leaveEpoch: readyEpoch, arriveAt: hhmm(readyEpoch + car.durationS), arriveEpoch: readyEpoch + car.durationS, totalS: car.durationS,
    legs: [{ type: 'car', durationS: car.durationS, distanceM: car.distanceM, basis: 'routed', traffic: 'provider_traffic', ...geom(car) }], ifMissed: null,
    notes: ['زمان را مسیریاب با داده ترافیک خود اعلام کرده است؛ زنده بودن آن تضمین نمی شود. پارک و هزینه در آن نیست.'] } });
  if (walkDirect && walkDirect.durationS <= 40 * 60) others.push({ pairKey: 'walk', arrive: readyEpoch + walkDirect.durationS, option: { id: 'walk', kind: 'walk', title: 'پیاده', leaveAt: hhmm(readyEpoch), leaveEpoch: readyEpoch, arriveAt: hhmm(readyEpoch + walkDirect.durationS), arriveEpoch: readyEpoch + walkDirect.durationS, totalS: walkDirect.durationS,
    legs: [{ type: 'walk', from: 'مبدأ', to: 'مقصد', durationS: walkDirect.durationS, distanceM: walkDirect.distanceM, basis: 'routed', straightLineM: Math.round(direct), ...geom(walkDirect) }], ifMissed: null, notes: [] } });

  const pool = [...candidates, ...combos, ...others];
  const options = pickDistinct(pool);
  const metroOptions = options.filter(o => o.kind === 'metro').length;
  let chosen = options;
  let status: TripResult['status'] = 'ok', reason = 'ok';
  if (!chosen.length && unrouted.length) {
    const rank = new Map(pairs.map((p, i) => [`m:${p.o.id}:${p.d.id}:${p.line}`, i]));
    chosen = distinctUnrouted([...unrouted].sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99))); status = 'partial'; reason = router.configured ? 'walk_legs_unavailable' : 'router_not_configured';
  } else if (!chosen.length && excludedByWalk) {
    status = 'unavailable'; reason = 'walk_limit_excluded_all';
  } else if (!chosen.length) {
    status = 'unavailable'; reason = metroProblem ?? (pairs.length ? 'no_candidate' : 'no_supported_option');
  } else if (pairs.length && !metroOptions && excludedByWalk && !metroProblem) { status = 'partial'; reason = 'walk_limit_excluded_metro'; }
  else if (pairs.length && !metroOptions && metroProblem) { status = 'partial'; reason = 'metro_unavailable_for_this_trip'; }
  if (chosen.length < 2 && busUnknown.length && !chosen.some(o => o.kind === 'bus')) {
    chosen = [...chosen, { ...busUnknown[0]!, choice: 'other_mode' }];
    if (status === 'unavailable') { status = 'partial'; reason = 'bus_arrival_unknown'; }
  }
  if (!router.configured && status === 'ok') status = 'partial';
  if (nightSkipped && !chosen.some(o => o.kind === 'bus')) chosen = chosen.map((o, i) => (i === 0 ? { ...o, notes: [...o.notes, 'اتوبوس‌های شهری معمولاً از حدود ۲۳:۳۰ تا ۵:۳۰ کار نمی‌کنند و سامانهٔ شهرداری اتوبوسی گزارش نکرد؛ برای همین گزینهٔ اتوبوس نیامده است.'] } : o));

  const alternatives = pickAlternatives(pool, chosen, busUnknown);
  return { schemaVersion: 1, status, reason, readyAt: `${tehranDay(readyEpoch)} ${hhmm(readyEpoch)}`, readyEpoch, origin, destination, options: chosen.map(o => ({ ...o, fare: optionFare(o.legs) })),
    ...(alternatives.length ? { alternatives: alternatives.map(o => ({ ...o, fare: optionFare(o.legs) })) } : {}),
    assumptions: { stationAccessS: ACCESS_S, stationEgressS: EGRESS_S, note: 'ورود به سکو و خروج از ایستگاه فرض ثابت اند، اندازه گیری نشده اند.' },
    routing: { provider: router.configured ? 'neshan' : null, walk: router.configured ? 'routed' : 'unavailable', car: car ? 'routed' : 'unavailable', trafficLabel: 'ترافیک را مسیریاب برای خودرو لحاظ می کند؛ برای مترو و پیاده بی اثر است.' },
    disclaimers: DISCLAIMERS };
}

// An estimated wait is less certain than a live one or a timetable: when arrivals are close, the surer option ranks first.
const ESTIMATE_PENALTY_S = 120;
/** Up to this straight distance a station is walked to; farther, a bus is looked for (combined trips). */
const WALK_SIDE_M = 1100;
/** Changing metro lines inside an interchange station (stairs between platforms): an assumption, not measured. */
const LINE_CHANGE_S = 180;
/** Traffic slows buses at rush hours (Tehran time 07–09, 13–14, 17–20; Friday none): the ride is multiplied by this. */
export function peakFactor(epoch: number): number {
  const [h, m] = epochToTehranHms(epoch).split(':').map(Number) as [number, number];
  const day = new Date((epoch + 12_600) * 1000).getUTCDay();   // Tehran weekday (5 = Friday)
  if (day === 5) return 1;
  const t = h + m / 60;
  return (t >= 7 && t < 9) || (t >= 13 && t < 14) || (t >= 17 && t < 20) ? 1.25 : 1;
}
/** City buses do not run late at night (about 23:30–05:30 Tehran time); then only a live report counts. */
export function busNight(epoch: number): boolean {
  const [h, m] = epochToTehranHms(epoch).split(':').map(Number) as [number, number];
  const t = h + m / 60;
  return t >= 23.5 || t < 5.5;
}
/** A stop's name for a leg, without saying «ایستگاه» twice when the name already starts with it. */
export const stopName = (name: string): string => (/^\s*ایستگاه/.test(name) ? name.trim() : `ایستگاه ${name}`);
/** A short walk between two stops: straight line × 1.3 for the street pattern, at 4.5 km/h. */
export const shortWalkS = (straightM: number): number => Math.round(straightM * 1.3 / 1.25);
/** The wait once at the stop. `liveS` is the live report counted from now, `reachS` when you get to the stop. */
export function busWait(liveS: number | null, reachS: number): { atStopS: number; basis: 'live' | 'next_estimate' | 'estimate' } {
  if (liveS === null) return { atStopS: BUS_WAIT_ESTIMATE_S, basis: 'estimate' };
  if (liveS >= reachS) return { atStopS: liveS - reachS, basis: 'live' };
  return { atStopS: Math.max(60, liveS + BUS_HEADWAY_ESTIMATE_S - reachS), basis: 'next_estimate' };
}
function busLeg(b: Omit<BusProposal, 'waitState'>, rideS: number, w: ReturnType<typeof busWait>): Leg {
  return { type: 'bus', line: b.ref, toward: b.toward, from: b.board.name, to: b.alight.name, stops: b.stops, station: b.board.station ?? null, waitS: b.waitS, durationS: rideS, basis: 'assumption', waitAtStopS: w.atStopS, waitBasis: w.basis, ...(b.path ? { path: b.path } : {}) };
}
function busNotes(basis: 'live' | 'next_estimate' | 'estimate', peak: number): string[] {
  const notes = ['زمان سواری اتوبوس تخمینی است: مسافت خط با سرعت حرکت شهری به اضافهٔ حدود ۲۷ ثانیه توقف در هر ایستگاه.'];
  if (peak > 1) notes.push('ساعت شلوغی است؛ زمان سواری ۲۵٪ بیشتر در نظر گرفته شده است.');
  if (basis === 'estimate') notes.push('سامانهٔ شهرداری زمان رسیدن این اتوبوس را گزارش نکرد؛ انتظار با میانگین شهری (حدود ۸ دقیقه) تخمین زده شده است.');
  if (basis === 'next_estimate') notes.push('اتوبوس گزارش‌شده پیش از رسیدن شما می‌گذرد؛ زمان اتوبوس بعدی تخمینی است.');
  return notes;
}
/** Up to four more choices besides the two cards: other bus lines first, then combined trips, then other metro stations. */
export function pickAlternatives(pool: readonly Candidate[], chosen: readonly TripOption[], unknown: readonly TripOption[]): TripOption[] {
  const taken = new Set(chosen.map(o => o.id)), seenKey = new Set(pool.filter(c => taken.has(c.option.id)).map(c => c.pairKey));
  const out: TripOption[] = [];
  for (const c of [...pool].sort((a, b) => a.arrive - b.arrive)) {
    if (taken.has(c.option.id) || seenKey.has(c.pairKey) || c.option.kind === 'car' || c.option.kind === 'walk') continue;
    seenKey.add(c.pairKey); out.push(c.option);
  }
  for (const o of unknown) if (!taken.has(o.id) && !out.some(x => x.title === o.title)) out.push(o);
  return out.slice(0, 4);
}

/** At most two options, different as whole trips: the earliest arrival, then the best of a different mode, else a different boarding station. */
export function pickDistinct(all: Candidate[]): TripOption[] {
  const sorted = [...all].sort((a, b) => a.arrive - b.arrive || a.option.id.localeCompare(b.option.id));
  const first = sorted[0];
  if (!first) return [];
  const second = sorted.find(c => c !== first && c.option.kind !== first.option.kind)
    ?? sorted.find(c => c !== first && c.option.kind === 'metro' && boarding(c) !== boarding(first) && c.arrive - first.arrive <= 20 * 60);
  const label = (o: TripOption, choice: NonNullable<TripOption['choice']>): TripOption => ({ ...o, choice });
  return [label(first.option, 'earliest'), ...(second ? [label(second.option, second.option.kind !== first.option.kind ? 'other_mode' : 'other_station')] : [])];
}
/** Without measured walks the cards differ only by stations: keep a second card only if it boards elsewhere, so the same
 *  train from the same platform is never shown twice. `unrouted` arrives in shortlist order (shortest straight-line first). */
export function distinctUnrouted(unrouted: readonly TripOption[]): TripOption[] {
  const board = (o: TripOption) => { const m = o.legs.find(l => l.type === 'metro'); return m && m.type === 'metro' ? `${m.line}:${m.from}` : o.id; };
  const out: TripOption[] = [];
  for (const o of unrouted) if (!out.some(x => board(x) === board(o))) out.push(o);
  return out.slice(0, 2);
}
const boarding = (c: Candidate): string => c.pairKey.split('>')[0] ?? '';
