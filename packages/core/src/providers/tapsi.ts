// Tapsi ride prices for Besrah (requests, status and cancelling are in tapsi-ride.ts).
// Tapsi's passenger web app (app.tapsi.cab, `x-agent` WEBAPP 9.3.0) answers `POST api/v3.1/ride/preview` with the price of every
// service for a trip. That call needs a signed-in session: two tokens (`accessToken`, 7 days; `refreshToken`, 180 days). Tapsi
// rotates both at every refresh, so a refreshed pair is saved at once. Two ways to ask:
//  - user:   a session sent with the request is used for that one call (refreshed if expired, the new pair handed back)
//            and never stored or logged.
//  - shared: no session sent. The one service session the owner put in a 0600 file on the server answers, cached per ~110 m
//            cell pair for a short time, behind a global rate cap.
// Points are flat `{latitude, longitude}`; wrapping them as `{location:{…}}` makes Tapsi answer "not active in your area".
import type { FastifyInstance } from 'fastify';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { clientKey, createWindowLimiter } from '../journey-beta/limits.js';
import { validPoint } from './snapp.js';

export const TAPSI_SOURCE = 'tapsi_live';
const API = 'https://api.tapsi.cab/api';
const TOKEN = 'https://arapi.tapsi.cab/api/v2.1/user/sso/token';
const AGENT = 'v2.2|passenger|WEBAPP|9.3.0||5.0';
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const COOKIE_VALUE = /^[A-Za-z0-9._~+/=-]{20,4096}$/;

export interface TapsiSession { accessToken: string; refreshToken: string }
export type TapsiErrorKind = 'unauthorized' | 'limited' | 'out_of_area' | 'upstream';
export class TapsiError extends Error {
  constructor(public readonly kind: TapsiErrorKind, message?: string) { super(message ?? kind); }
}
export interface TapsiService {
  key: string;
  name: string;
  /** car | moto | delivery, from Tapsi's own tabs */
  group: 'car' | 'moto' | 'delivery';
  enabled: boolean;
  /** the base price in tomans (the first price Tapsi lists) */
  priceToman: number | null;
  /** the highest price on Tapsi's «پیشنهاد قیمت» slider, when there is one */
  priceHighToman: number | null;
  /** Tapsi's own line: «پایان سفر: ۱۵:۵۹» or «تا ۱۰ دقیقه صبر کنید» */
  subtitle: string | null;
  /** every price on Tapsi's slider, lowest step first (one entry when there is no slider) */
  steps?: number;
  stepPrices?: number[];
  /** the step Tapsi selects by default (defaultPriceStep) */
  defaultStep?: number;
}
export interface TapsiPrice { ttlS: number; services: TapsiService[] }
export interface TapsiNearby {
  /** free Tapsi cars and motorbikes around the point, nearest first (no driver ids) */
  cars: Array<{ lat: number; lon: number; bearing: number | null; vehicle: 'car' | 'moto' }>;
  count: number;
  nearestM: number | null;
}
export interface TapsiClient {
  preview(session: TapsiSession, from: Point, to: Point): Promise<TapsiPrice>;
  refresh(session: TapsiSession): Promise<TapsiSession>;
  /** `POST v2/location/drivers`: the cars Tapsi's own map shows around the pickup */
  drivers?(session: TapsiSession, at: Point): Promise<TapsiNearby>;
  /** `POST v2/location/origin|destination`: the street address Tapsi shows under its pin (reverse geocoding) */
  address?(session: TapsiSession, at: Point, kind: 'origin' | 'destination'): Promise<string | null>;
}
type Point = { lat: number; lon: number };

const NAMES: Record<string, string> = {
  STANDARD: 'تپسی عادی', WAIT_AND_SHARE: 'باهمسفر', WAIT_AND_SAVE: 'عجله ندارم', PLUS: 'تپسی پلاس', TAPSI_MOTO: 'تپسی موتور', DELIVERY: 'ارسال بسته',
  INTER_CITY: 'تپسی بین‌شهری', VIP_INTER_CITY: 'تپسی بین‌شهری (شرایط دلخواه)',
};
const GROUPS: Record<string, TapsiService['group']> = { CAR: 'car', MOTO_TAXI: 'moto', DELIVERY: 'delivery' };

const metres = (a: Point, b: Point) => {
  const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.round(Math.hypot(x, y) * 6_371_000);
};
/** Tapsi's `location/drivers` answer -> free cars and motorbikes near the point (at most 40, nearest first); null if malformed. */
export function parseDrivers(body: unknown, at: Point): TapsiNearby | null {
  const list = (body as { data?: { nearDrivers?: unknown } } | null)?.data?.nearDrivers;
  if (!Array.isArray(list)) return null;
  const cars: Array<TapsiNearby['cars'][number] & { m: number }> = [];
  for (const d of list.slice(0, 80) as any[]) {
    const lat = Number(d?.location?.latitude), lon = Number(d?.location?.longitude), b = Number(d?.location?.bearing);
    if (d?.available === false || !Number.isFinite(lat) || !Number.isFinite(lon) || lat < 24 || lat > 40.5 || lon < 43.5 || lon > 64) continue;
    const vehicle = d?.vehicleType === 'MOTORCYCLE' ? 'moto' : d?.vehicleType === 'CAR' ? 'car' : null;
    if (!vehicle) continue;
    cars.push({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, bearing: Number.isFinite(b) && b >= 0 && b <= 360 ? Math.round(b) : null, vehicle, m: metres(at, { lat, lon }) });
  }
  cars.sort((a, b) => a.m - b.m);
  const top = cars.slice(0, 40);
  return { cars: top.map(({ m, ...c }) => c), count: top.length, nearestM: top.length ? top[0].m : null };
}

/** Tapsi's reverse-geocoding answer -> the short address («ابتدای پیروزی، بلوار سرافرازان، …»), or null. */
export function parseAddress(body: unknown): string | null {
  const p = (body as { data?: { place?: { shortAddress?: unknown; address?: unknown } } } | null)?.data?.place;
  const raw = typeof p?.shortAddress === 'string' && p.shortAddress.trim() ? p.shortAddress : typeof p?.address === 'string' ? p.address : '';
  const text = raw.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);
  return text || null;
}

/** Tapsi's preview answer -> the services Besrah shows; null when the answer has no services. */
export function parsePreview(body: unknown): TapsiPrice | null {
  const data = (body as { data?: { ttl?: unknown; tabs?: unknown } } | null)?.data;
  if (!data || !Array.isArray(data.tabs)) return null;
  const services: TapsiService[] = [];
  for (const tab of data.tabs as Array<{ key?: unknown; title?: unknown; items?: unknown }>) {
    const group = GROUPS[String(tab?.key)] ?? 'car';
    if (!Array.isArray(tab?.items)) continue;
    for (const item of tab.items as Array<{ service?: Record<string, unknown> }>) {
      const s = item?.service;
      if (!s || typeof s.key !== 'string' || s.key.length > 60) continue;
      const prices = (Array.isArray(s.prices) ? s.prices : [])
        .filter((p): p is { type: string; passengerShare: number } => !!p && (p as { type?: unknown }).type === 'CERTAIN' && Number.isInteger((p as { passengerShare?: unknown }).passengerShare) && (p as { passengerShare: number }).passengerShare > 0)
        .map(p => p.passengerShare);
      const enabled = s.isAvailable === true && prices.length > 0;
      const first = prices[0] ?? null, high = prices.length > 1 ? Math.max(...prices) : null;
      services.push({
        key: s.key,
        name: NAMES[s.key] ?? (typeof tab.title === 'string' && tab.title.length < 40 ? tab.title : 'تپسی'),
        group,
        enabled,
        priceToman: enabled ? first : null,
        priceHighToman: enabled && high !== null && high > (first ?? 0) ? high : null,
        subtitle: typeof s.subtitle === 'string' && s.subtitle.length < 80 ? s.subtitle : null,
        steps: enabled ? prices.length : 0,
        stepPrices: enabled ? prices : [],
        defaultStep: Number.isInteger(s.defaultPriceStep) && (s.defaultPriceStep as number) >= 0 && (s.defaultPriceStep as number) < prices.length ? s.defaultPriceStep as number : 0,
      });
    }
  }
  if (!services.length) return null;
  const ttl = Number((data as { ttl?: unknown }).ttl);
  return { ttlS: Number.isFinite(ttl) && ttl > 0 ? Math.min(ttl, 300) : 60, services };
}

export const validTapsiSession = (s: unknown): s is TapsiSession => {
  const x = s as TapsiSession | null;
  return !!x && typeof x.accessToken === 'string' && typeof x.refreshToken === 'string' && COOKIE_VALUE.test(x.accessToken) && COOKIE_VALUE.test(x.refreshToken);
};

function setCookieValue(headers: Headers, name: string): string | null {
  const lines = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const line of lines) {
    const m = new RegExp(`^${name}=([^;]*)`).exec(line);
    if (m) return m[1];
  }
  return null;
}

export function createTapsiClient({ fetch: fetchFn = globalThis.fetch, timeoutMs = 15_000 }: { fetch?: typeof globalThis.fetch; timeoutMs?: number } = {}): TapsiClient {
  const common = { 'x-agent': AGENT, origin: 'https://app.tapsi.cab', referer: 'https://app.tapsi.cab/', 'user-agent': UA, accept: 'application/json' };
  const call = async (url: string, init: RequestInit): Promise<Response> => {
    try { return await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' }); }
    catch { throw new TapsiError('upstream'); }
  };
  return {
    async preview(session, from, to) {
      const res = await call(`${API}/v3.1/ride/preview`, {
        method: 'POST',
        headers: { ...common, 'content-type': 'application/json', 'x-authorization': session.accessToken },
        body: JSON.stringify({
          origin: { latitude: from.lat, longitude: from.lon }, destinations: [{ latitude: to.lat, longitude: to.lon }],
          rider: null, needTrunk: false, silentMode: false, waitingTime: 0, gateway: 'CAB', initiatedVia: 'WEB',
          metadata: { flowType: 'ORIGIN_FIRST', previewType: null },
        }),
      });
      if (res.status === 401 || res.status === 403) throw new TapsiError('unauthorized');
      if (res.status === 429) throw new TapsiError('limited');
      if (res.status === 400) throw new TapsiError('out_of_area');
      if (!res.ok) throw new TapsiError('upstream');
      const parsed = parsePreview(await res.json().catch(() => null));
      if (!parsed) throw new TapsiError('upstream');
      return parsed;
    },
    async drivers(session, at) {
      const res = await call(`${API}/v2/location/drivers`, {
        method: 'POST',
        headers: { ...common, 'content-type': 'application/json', 'x-authorization': session.accessToken },
        body: JSON.stringify({ location: { latitude: at.lat, longitude: at.lon } }),
      });
      if (res.status === 401 || res.status === 403) throw new TapsiError('unauthorized');
      if (res.status === 429) throw new TapsiError('limited');
      if (!res.ok) throw new TapsiError('upstream');
      const parsed = parseDrivers(await res.json().catch(() => null), at);
      if (!parsed) throw new TapsiError('upstream');
      return parsed;
    },
    async address(session, at, kind) {
      const res = await call(`${API}/v2/location/${kind}`, {
        method: 'POST',
        headers: { ...common, 'content-type': 'application/json', 'x-authorization': session.accessToken },
        body: JSON.stringify({ location: { latitude: at.lat, longitude: at.lon } }),
      });
      if (res.status === 401 || res.status === 403) throw new TapsiError('unauthorized');
      if (res.status === 429) throw new TapsiError('limited');
      if (!res.ok) throw new TapsiError('upstream');
      return parseAddress(await res.json().catch(() => null));
    },
    async refresh(session) {
      const res = await call(TOKEN, {
        method: 'POST',
        headers: { ...common, 'content-type': 'application/x-www-form-urlencoded', cookie: `accessToken=${session.accessToken}; refreshToken=${session.refreshToken}` },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: '__EMPTY__', client_id: 'tapsi.cab.passenger', scope: 'PASSENGER', device_info: JSON.stringify({ platform: 'WEBAPP', product: 'PASSENGER' }) }).toString(),
      });
      if (res.status === 400 || res.status === 401 || res.status === 403) throw new TapsiError('unauthorized');
      if (res.status === 429) throw new TapsiError('limited');
      if (!res.ok) throw new TapsiError('upstream');
      const fresh = { accessToken: setCookieValue(res.headers, 'accessToken'), refreshToken: setCookieValue(res.headers, 'refreshToken') };
      if (!validTapsiSession(fresh)) throw new TapsiError('upstream');
      return fresh;
    },
  };
}

/** The owner's service session, kept in a 0600 file under the service's state directory (never in the repository). */
export function createTapsiSessionStore(path: string | undefined, now: () => number = Date.now) {
  let cached: TapsiSession | null = null, checkedAt = -Infinity;
  return {
    /** The saved pair. A missing or unreadable file is looked at again after 30 s, so a file put in place later is found without a restart. */
    get(): TapsiSession | null {
      if (cached || !path || now() - checkedAt < 30_000) return cached;
      checkedAt = now();
      try { const s = JSON.parse(readFileSync(path, 'utf8')); cached = validTapsiSession(s) ? { accessToken: s.accessToken, refreshToken: s.refreshToken } : null; } catch { cached = null; }
      return cached;
    },
    set(s: TapsiSession) {
      cached = s;
      if (!path) return;
      try { writeFileSync(`${path}.tmp`, JSON.stringify(s), { mode: 0o600 }); renameSync(`${path}.tmp`, path); } catch { /* kept in memory until the next save works */ }
    },
  };
}
export type TapsiSessionStore = ReturnType<typeof createTapsiSessionStore>;

/** Price with a session; an expired session is refreshed once and the new pair returned so the caller can keep it. */
export async function previewWithRefresh(client: TapsiClient, s: TapsiSession, from: Point, to: Point): Promise<{ result: TapsiPrice; session: TapsiSession | null }> {
  try { return { result: await client.preview(s, from, to), session: null }; }
  catch (e) {
    if (!(e instanceof TapsiError) || e.kind !== 'unauthorized') throw e;
    const fresh = await client.refresh(s);
    return { result: await client.preview(fresh, from, to), session: fresh };
  }
}

const cell = (p: Point) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;

export function registerTapsi(app: FastifyInstance, opts: { client?: TapsiClient | null; service?: TapsiSessionStore; limiterClock?: () => number; now?: () => number } = {}) {
  const client = opts.client !== undefined ? opts.client : createTapsiClient();
  const service = opts.service ?? createTapsiSessionStore(process.env.BESRAH_TAPSI_SERVICE_FILE?.trim() || undefined);
  const clock = opts.limiterClock ?? Date.now, now = opts.now ?? Date.now;
  const priceLimit = createWindowLimiter(20, 60_000, clock), sharedGlobal = createWindowLimiter(30, 60_000, clock);
  const cache = new Map<string, { at: number; ttlMs: number; result: TapsiPrice }>();
  let refreshing: Promise<TapsiSession> | null = null;   // Tapsi rotates both tokens: only one refresh at a time

  const answer = (result: TapsiPrice, kind: 'user' | 'shared', session: TapsiSession | null, at: number) =>
    ({ schemaVersion: 1, source: TAPSI_SOURCE, sessionKind: kind, retrievedAt: new Date(at).toISOString(), ttlS: result.ttlS, services: result.services, ...(session ? { session } : {}) });
  const fail = (reply: import('fastify').FastifyReply, e: unknown, shared: boolean) => {
    const kind = e instanceof TapsiError ? e.kind : 'upstream';
    if (kind === 'unauthorized') return shared ? reply.code(503).send({ error: 'shared_session_expired' }) : reply.code(401).send({ error: 'unauthorized' });
    if (kind === 'limited') return reply.code(429).header('Retry-After', '20').send({ error: 'rate_limited' });
    if (kind === 'out_of_area') return reply.code(422).send({ error: 'out_of_area' });
    return reply.code(503).send({ error: 'upstream' });
  };

  // The shared session: when a call is refused after another call already refreshed the pair, the new pair is simply used.
  async function sharedCall<T>(c: TapsiClient, run: (s: TapsiSession) => Promise<T>): Promise<T> {
    const used = service.get();
    if (!used) throw new TapsiError('unauthorized');
    try { return await run(used); }
    catch (e) {
      if (!(e instanceof TapsiError) || e.kind !== 'unauthorized') throw e;
      const current = service.get();
      if (current && current.accessToken !== used.accessToken) return run(current);
      refreshing ??= c.refresh(used).then(fresh => { service.set(fresh); return fresh; }).finally(() => { refreshing = null; });
      return run(await refreshing);
    }
  }
  const sharedPreview = (c: TapsiClient, from: Point, to: Point) => sharedCall(c, s => c.preview(s, from, to));

  app.post('/app/api/tapsi/price', { bodyLimit: 4096 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    if (!priceLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    const b = req.body as { from?: unknown; to?: unknown; session?: unknown } | null;
    if (!validPoint(b?.from) || !validPoint(b?.to)) return reply.code(400).send({ error: 'bad_points' });
    const from = b!.from as Point, to = b!.to as Point;
    if (b?.session !== undefined) {
      if (!validTapsiSession(b.session)) return reply.code(400).send({ error: 'bad_session' });
      try { const r = await previewWithRefresh(client, b.session, from, to); return answer(r.result, 'user', r.session, now()); }
      catch (e) { return fail(reply, e, false); }
    }
    const key = `${cell(from)}>${cell(to)}`, hit = cache.get(key);
    if (hit && now() - hit.at < hit.ttlMs) return answer(hit.result, 'shared', null, hit.at);
    if (!service.get()) return reply.code(503).send({ error: 'no_shared_session' });
    if (!sharedGlobal.allow('all')) return reply.code(429).header('Retry-After', '20').send({ error: 'rate_limited' });
    try {
      const result = await sharedPreview(client, from, to);
      cache.set(key, { at: now(), ttlMs: Math.min(result.ttlS, 45) * 1000, result });
      if (cache.size > 2000) cache.delete(cache.keys().next().value!);
      return answer(result, 'shared', null, now());
    } catch (e) { return fail(reply, e, true); }
  });

  // Tapsi cars around the pickup, as on Tapsi's own map. The person's session when sent, else the shared one; the shared
  // answer is kept ~20 s per ~110 m cell so many people looking at the same corner cost Tapsi one call.
  const nearLimit = createWindowLimiter(30, 60_000, clock), nearCache = new Map<string, { at: number; result: TapsiNearby }>();
  app.post('/app/api/tapsi/nearby', { bodyLimit: 4096 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    if (!client?.drivers) return reply.code(503).send({ error: 'not_configured' });
    if (!nearLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    const b = req.body as { at?: unknown; session?: unknown } | null;
    if (!validPoint(b?.at)) return reply.code(400).send({ error: 'bad_point' });
    const at = b!.at as Point;
    const drivers = client.drivers.bind(client);
    if (b?.session !== undefined) {
      if (!validTapsiSession(b.session)) return reply.code(400).send({ error: 'bad_session' });
      const s = b.session;
      try { return { schemaVersion: 1, nearby: await drivers(s, at) }; }
      catch (e) {
        if (!(e instanceof TapsiError) || e.kind !== 'unauthorized') return fail(reply, e, false);
        try { const fresh = await client.refresh(s); return { schemaVersion: 1, nearby: await drivers(fresh, at), session: fresh }; }
        catch (e2) { return fail(reply, e2, false); }
      }
    }
    const key = cell(at), hit = nearCache.get(key);
    if (hit && now() - hit.at < 20_000) return { schemaVersion: 1, nearby: hit.result };
    if (!service.get()) return reply.code(503).send({ error: 'no_shared_session' });
    if (!sharedGlobal.allow('all')) return reply.code(429).header('Retry-After', '20').send({ error: 'rate_limited' });
    try {
      const result = await sharedCall(client, s => drivers(s, at));
      nearCache.set(key, { at: now(), result });
      if (nearCache.size > 2000) nearCache.delete(nearCache.keys().next().value!);
      return { schemaVersion: 1, nearby: result };
    } catch (e) { return fail(reply, e, true); }
  });

  // The street under the map pin («کجا هستید؟» shows it instead of coordinates). Always the shared session: an address is
  // not personal. Kept a day per ~11 m cell; a burst of map moves is capped per person and overall.
  const addrLimit = createWindowLimiter(60, 60_000, clock), addrGlobal = createWindowLimiter(240, 60_000, clock);
  const addrCache = new Map<string, { at: number; text: string | null }>();
  app.post('/app/api/tapsi/address', { bodyLimit: 1024 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    if (!client?.address) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { at?: unknown; kind?: unknown } | null;
    if (!validPoint(b?.at)) return reply.code(400).send({ error: 'bad_point' });
    const at = b!.at as Point, kind = b?.kind === 'destination' ? 'destination' : 'origin';
    const key = `${kind}:${at.lat.toFixed(4)},${at.lon.toFixed(4)}`, hit = addrCache.get(key);
    if (hit && now() - hit.at < 86_400_000) return { schemaVersion: 1, address: hit.text };
    if (!addrLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
    if (!service.get()) return reply.code(503).send({ error: 'no_shared_session' });
    if (!addrGlobal.allow('all')) return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
    const address = client.address.bind(client);
    try {
      const text = await sharedCall(client, s => address(s, at, kind));
      addrCache.set(key, { at: now(), text });
      if (addrCache.size > 20_000) addrCache.delete(addrCache.keys().next().value!);
      return { schemaVersion: 1, address: text };
    } catch (e) { return fail(reply, e, true); }
  });
}
