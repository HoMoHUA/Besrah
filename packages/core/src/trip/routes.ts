// POST /app/api/trip and POST /app/api/places. POST on purpose: coordinates and search text then stay out of proxy access logs.
// Nothing here stores or logs a point; the router (Neshan) receives the coordinates needed to measure a route and nothing else.
import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { normName } from '../network.js';
import { tehranDay, tehranToEpoch } from '../time.js';
import { clientKey, createGate, createWindowLimiter } from '../journey-beta/limits.js';
import type { JourneyBetaHandle } from '../journey-beta/index.js';
import { type LatLon, type Router, noRouter } from './neshan.js';
import { decideTrip, TRIP_PRIORITIES, type TripPriority } from '../decision/trip.js';
import { haversineM, planTrip, type MetroPlanner, type StationGeo } from './plan.js';
import { parseCoordinates } from './coords.js';
import type { GeocodeOutcome } from './neshan.js';
import { distM, searchPlaces, sharedPlaces, type PlaceIndex } from '../places/index.js';

/** Why a geocoded address is or is not in `places`. `not_enabled` = the key is not entitled to the service (Neshan 485 / 401 / 403). */
export type GeocoderState = 'ok' | 'no_match' | 'outside_coverage' | 'unavailable' | 'not_enabled' | 'not_configured' | 'skipped';
export type CoordinateState = 'none' | 'ok' | 'invalid' | 'outside_coverage';
export interface Place {
  kind: 'station' | 'address' | 'coordinates' | 'poi'; name: string; lat: number; lon: number;
  precision: 'station' | 'geocoded' | 'coordinates' | 'poi'; source: 'network' | 'neshan_geocoding' | 'neshan_search' | 'osm' | 'user_input';
  lines?: number[]; nearStation?: { name: string; distanceM: number };
  /** A named place: what it is («دانشگاه»), the neighbourhood or address, and how far it is from where the map looks. */
  category?: string; area?: string; distanceM?: number;
}
export type SearchState = 'ok' | 'no_match' | 'not_enabled' | 'unavailable' | 'not_configured';
const MASHHAD_CENTRE = { lat: 36.2970, lon: 59.6062 };
const NOTES = {
  poi: 'مکان‌ها از نقشهٔ بازِ ایران (OpenStreetMap) و جست‌وجوی نشان پیدا شده‌اند؛ پس از انتخاب، نقشه همان نقطه را نشان می‌دهد تا بررسی کنید.',
  address: 'نقطهٔ نشانی پیدا شده تقریبی است؛ پیش از حرکت روی نقشهٔ مقصد بررسی کنید.',
  coordinates: 'این نقطه همان مختصاتی است که وارد کردید؛ بسراه آن را تغییر نمی دهد و نام مکان را حدس نمی زند.',
} as const;
function nearestStation(p: LatLon, stations: readonly StationGeo[]): { name: string; distanceM: number } | null {
  let best: { name: string; distanceM: number } | null = null;
  for (const s of stations) { const m = haversineM(p, s); if (!best || m < best.distanceM) best = { name: s.name, distanceM: Math.round(m) }; }
  return best && best.distanceM <= 6000 ? best : null;
}

export const MASHHAD = { latMin: 35.9, latMax: 36.7, lonMin: 59.0, lonMax: 60.2 };
/** Car, walk and Snapp work anywhere in Iran; metro and bus only in Mashhad. */
export const IRAN = { latMin: 24.0, latMax: 40.5, lonMin: 43.5, lonMax: 64.0 };
import type { BusPlanner } from '../bus/plan.js';
export interface TripRoutesOptions { places?: { get(): Promise<PlaceIndex | null> }; bus?: BusPlanner | null; router?: Router; stations?: readonly StationGeo[]; metro?: JourneyBetaHandle | MetroPlanner | null; now?: () => number; limiterClock?: () => number }

export function loadStationGeo(path: URL | string = new URL('../../../../data/network.json', import.meta.url)): StationGeo[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { stations?: Array<{ id: string; name: string; lat: number; lon: number; lines: number[] }> };
  if (!Array.isArray(raw.stations)) throw new Error('invalid_network');
  return raw.stations.filter(s => typeof s.lat === 'number' && typeof s.lon === 'number' && Array.isArray(s.lines))
    .map(s => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, lines: s.lines.filter((l): l is 1 | 2 => l === 1 || l === 2) })).filter(s => s.lines.length > 0);
}

const inMashhad = (p: LatLon): boolean => p.lat >= MASHHAD.latMin && p.lat <= MASHHAD.latMax && p.lon >= MASHHAD.lonMin && p.lon <= MASHHAD.lonMax;
const inIran = (p: LatLon): boolean => p.lat >= IRAN.latMin && p.lat <= IRAN.latMax && p.lon >= IRAN.lonMin && p.lon <= IRAN.lonMax;
const NOT_MASHHAD_NOTE = 'مترو و اتوبوس فعلاً فقط در مشهد پوشش داده می‌شود؛ برای این سفر خودرو، پیاده و اسنپ نشان داده می‌شود.';
const point = (v: unknown): LatLon | null => {
  if (!v || typeof v !== 'object') return null;
  const { lat, lon } = v as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 };
};
const exactKeys = (v: object, allowed: readonly string[]) => Object.keys(v).every(k => allowed.includes(k));

const NOTE_FIRST = (list: unknown): string[] => [NOT_MASHHAD_NOTE, ...(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])];

export function registerTrip(app: FastifyInstance, opts: TripRoutesOptions = {}) {
  const router = opts.router ?? noRouter, now = opts.now ?? Date.now, clock = opts.limiterClock ?? Date.now;
  let stations: readonly StationGeo[] | null = opts.stations ?? null;
  const geo = (): readonly StationGeo[] => (stations ??= loadStationGeo());
  const metro: MetroPlanner | null = !opts.metro ? null : typeof opts.metro === 'function' ? opts.metro : (l, o, d, r) => (opts.metro as JourneyBetaHandle).planMetro(l, o, d, r) as ReturnType<MetroPlanner>;
  const placesStore = opts.places ?? sharedPlaces();
  const gate = createGate(3), global = createWindowLimiter(90, 60_000, clock, 1), client = createWindowLimiter(20, 60_000, clock);
  const head = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
  const guard = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) { head(reply).code(415).send({ error: 'unsupported_media_type' }); return false; }
    if (!global.allow('all') || !client.allow(clientKey(req))) { head(reply).code(429).header('Retry-After', '10').send({ error: 'rate_limited' }); return false; }
    return true;
  };
  const bad = (reply: FastifyReply, field: string) => head(reply).code(400).send({ error: 'bad_request', field });

  app.post('/app/api/trip', { bodyLimit: 1024 }, async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = req.body;
    if (!body || typeof body !== 'object' || !exactKeys(body, ['from', 'to', 'time', 'maxWalkMin', 'priority'])) return bad(reply, 'body');
    const { from: f, to: t, time, maxWalkMin, priority } = body as Record<string, unknown>;
    if (priority !== undefined && !(TRIP_PRIORITIES as readonly unknown[]).includes(priority)) return bad(reply, 'priority');
    if (maxWalkMin !== undefined && (typeof maxWalkMin !== 'number' || !Number.isInteger(maxWalkMin) || maxWalkMin < 3 || maxWalkMin > 40)) return bad(reply, 'maxWalkMin');
    const origin = point(f), destination = point(t);
    if (!origin) return bad(reply, 'from');
    if (!destination) return bad(reply, 'to');
    if (!inIran(origin) || !inIran(destination)) return head(reply).code(422).send({ error: 'outside_coverage', message: 'مسیریابی فقط برای نقطه‌های داخل ایران است.' });
    // Outside Mashhad there is no metro model: the same planner runs with no stations, so only car and walk are measured.
    const transit = inMashhad(origin) && inMashhad(destination);
    const nowSec = Math.floor(now() / 1000);
    let readyEpoch = nowSec;
    if (time !== undefined) {
      if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return bad(reply, 'time');
      const today = tehranToEpoch(tehranDay(nowSec), `${time}:00`);
      readyEpoch = today >= nowSec - 60 ? today : today + 86400;
      if (readyEpoch > nowSec + 24 * 3600) return bad(reply, 'time');
    }
    if (!gate.tryEnter()) return head(reply).code(429).header('Retry-After', '2').send({ error: 'busy' });
    try {
      const maxWalkS = typeof maxWalkMin === 'number' ? maxWalkMin * 60 : null;
      const planned = await planTrip(origin, destination, Math.max(readyEpoch, nowSec), { stations: transit ? geo() : [], router, metro: transit ? metro : null, bus: transit ? opts.bus ?? null : null, nowSec, ...(maxWalkS ? { maxWalkS } : {}) });
      const result = transit ? planned : { ...planned, coverage: 'car_only' as const, disclaimers: NOTE_FIRST(planned.disclaimers) };
      // The Intelligence Core compares the options the planner produced; the user's stated priority is the only preference it sees.
      const decision = decideTrip(result, { priority: (priority as TripPriority | undefined) ?? null, maxWalkS, nowSec, requestId: `trip-${nowSec}` });
      const options = decision.preferred ? [...result.options].sort((x, y) => Number(y.id === decision.preferred) - Number(x.id === decision.preferred)) : result.options;
      return head(reply).send({ ...result, options, decision });
    } catch { return head(reply).code(503).send({ error: 'trip_unavailable' }); }
    finally { gate.leave(); }
  });

  app.post('/app/api/places', { bodyLimit: 1024 }, async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = req.body;
    if (!body || typeof body !== 'object' || !exactKeys(body, ['q', 'near'])) return bad(reply, 'body');
    const q = (body as { q?: unknown }).q;
    // `near`: where the person is looking on the map (or is). Outside Mashhad, addresses are searched around it.
    const nearRaw = (body as { near?: unknown }).near;
    const near = nearRaw === undefined ? null : point(nearRaw);
    if (nearRaw !== undefined && (!near || !inIran(near))) return bad(reply, 'near');
    const local = !near || inMashhad(near);
    const covered = (p: LatLon) => (local ? inMashhad(p) : inIran(p) && haversineM(p, near!) <= 80_000);
    if (typeof q !== 'string' || q.trim().length < 2 || q.length > 400) return bad(reply, 'q');
    let search: SearchState = 'not_configured', osm: 'ok' | 'no_match' | 'unavailable' = 'no_match';
    const send = (places: Place[], geocoder: GeocoderState, coordinates: CoordinateState) =>
      head(reply).send({ schemaVersion: 1, places, geocoder, coordinates, search, osm,
        note: coordinates === 'ok' ? NOTES.coordinates : places.some(p => p.kind === 'poi') ? NOTES.poi : NOTES.address });

    // 1) A pasted coordinate pair or map link: validated offline, never sent to the geocoder.
    const parsed = parseCoordinates(q);
    if (parsed.kind === 'invalid') return send([], 'skipped', 'invalid');
    if (parsed.kind === 'point') {
      if (!(local ? inMashhad(parsed.point) : inIran(parsed.point))) return send([], 'skipped', 'outside_coverage');
      const nearest = inMashhad(parsed.point) ? nearestStation(parsed.point, geo()) : null;
      return send([{ kind: 'coordinates', name: parsed.swapped ? 'نقطهٔ واردشده (عرض و طول جابه جا بود)' : 'نقطهٔ واردشده', lat: parsed.point.lat, lon: parsed.point.lon, precision: 'coordinates', source: 'user_input',
        ...(nearest ? { nearStation: nearest } : {}) }], 'skipped', 'ok');
    }
    if (q.length > 60) return bad(reply, 'q');

    // 2) Station names, offline. 3) Named places: Neshan's place search when the key is entitled to it, and the OpenStreetMap
    //    index of Iran (scripts/places) always. 4) Only when no named place matched: one geocode, shown as approximate.
    const key = normName(q);
    const places: Place[] = (local ? geo() : []).filter(s => normName(s.name).includes(key)).slice(0, 3)
      .map(s => ({ kind: 'station', name: `ایستگاه ${s.name}`, lat: s.lat, lon: s.lon, precision: 'station', source: 'network', lines: [...s.lines] }));
    const centre = near ?? MASHHAD_CENTRE;
    const radiusM = local ? 60_000 : 80_000;
    const pois: Place[] = [];
    if (router.configured && router.search) {
      if (!gate.tryEnter()) return head(reply).code(429).header('Retry-After', '2').send({ error: 'busy' });
      try {
        const out = await router.search(q.trim(), centre);
        if (out.status === 'ok') {
          search = out.items.length ? 'ok' : 'no_match';
          for (const it of out.items) {
            if (!covered(it)) continue;
            pois.push({ kind: 'poi', name: it.title, lat: Math.round(it.lat * 1e5) / 1e5, lon: Math.round(it.lon * 1e5) / 1e5, precision: 'poi', source: 'neshan_search',
              ...(it.category ? { category: it.category } : {}), ...(it.address ? { area: it.address } : {}), distanceM: Math.round(distM(centre, it)) });
          }
        } else search = out.code === 'unauthorized' ? 'not_enabled' : 'unavailable';
      } finally { gate.leave(); }
    }
    const index = await placesStore.get();
    if (!index) osm = 'unavailable';
    else {
      const found = searchPlaces(index, q, centre, { limit: 8, radiusM });
      osm = found.length ? 'ok' : 'no_match';
      for (const f of found) {
        if (pois.some(p => distM(p, f) < 200 && (normName(p.name).includes(normName(f.name)) || normName(f.name).includes(normName(p.name))))) continue;
        pois.push({ kind: 'poi', name: f.name, lat: Math.round(f.lat * 1e5) / 1e5, lon: Math.round(f.lon * 1e5) / 1e5, precision: 'poi', source: 'osm',
          category: f.category, ...(f.area ? { area: f.area } : {}), ...(f.distanceM !== null ? { distanceM: f.distanceM } : {}) });
      }
    }
    places.push(...pois.slice(0, 8));
    let geocoder: GeocoderState = 'not_configured';
    if (pois.length) geocoder = router.configured ? 'skipped' : 'not_configured';
    else if (router.configured && places.length < 5) {
      if (!gate.tryEnter()) return head(reply).code(429).header('Retry-After', '2').send({ error: 'busy' });
      try {
        const text = !local || /مشهد/.test(q) ? q : `مشهد ${q}`;
        const out: GeocodeOutcome = router.geocodeDetailed ? await router.geocodeDetailed(text)
          : await router.geocode(text).then(p => (p ? { status: 'ok', point: p } as const : { status: 'no_match' } as const));
        if (out.status === 'failed') geocoder = out.code === 'unauthorized' ? 'not_enabled' : 'unavailable';
        else if (out.status === 'no_match') geocoder = 'no_match';
        else if (!covered(out.point)) geocoder = 'outside_coverage';
        else {
          geocoder = 'ok';
          places.push({ kind: 'address', name: q.trim(), lat: Math.round(out.point.lat * 1e5) / 1e5, lon: Math.round(out.point.lon * 1e5) / 1e5, precision: 'geocoded', source: 'neshan_geocoding' });
        }
      } finally { gate.leave(); }
    } else if (router.configured) geocoder = 'skipped';
    return send(places, geocoder, 'none');
  });
}
