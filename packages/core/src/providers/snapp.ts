// Snapp ride prices for Besrah (F4). A confirmed ride request requires the person's own linked session.
// Two ways to ask for a price:
//  - user:   the person logged in to their own Snapp inside Besrah (SMS code). Their session lives on THEIR device and is
//            sent with each price request; the server uses it for that one call (refreshing it if expired and handing the
//            new one back) and never stores or logs it, nor the phone number or the code.
//  - shared: no linked session. One service session the owner set up on the server answers, cached per ~110 m cell
//            pair for the provider's own TTL, behind a global rate cap.
// Endpoints and payloads mirror Snapp's passenger web app (app.snapp.taxi, read 2026-11-20). Client credentials come
// from the environment (BESRAH_SNAPP_*), never from the repository.
import type { FastifyInstance } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { clientKey, createWindowLimiter } from '../journey-beta/limits.js';
import { createRoadIndex, loadRoads, pickupCandidates, type RoadIndex } from '../geo/pickup.js';
import { SNAPP_LOCATIONS, SNAPP_MAP_SEARCH, parseDriverInfo, parseDriverLocation, parseNearby, parseRating, parseDebt, parseVouchers, parsePoints, parseHistory, parseSuperSearch, type SnappAccountSummary, type SnappPastRide, type SnappSuperItem, type DriverLocation, type NearbyCars, parseHeadsup, parseMapSearch, parseSavedPlaces, type CancelHeadsup, type DriverInfo, type SnappMapPlace, type SnappSavedPlace } from './snapp-account.js';

export const SNAPP_SOURCE = 'snapp_live';
const API = 'https://app.snapp.taxi/api';
const OAUTH = 'https://oauth-passenger.snapp.site';
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
// Snapp works country-wide; points are only checked to be inside Iran.
const IRAN = { latMin: 24.0, latMax: 40.5, lonMin: 43.5, lonMax: 64.0 };
// Snapp's attestation answers (read from the web app): 2001-2003 = a captcha is required (numeric / alphabetic /
// alphanumeric); 2101-2103 = the captcha answer was wrong.
const CAPTCHA_REQUIRED: Record<number, 'numeric' | 'alphabetic' | 'alphanumeric'> = { 2001: 'numeric', 2002: 'alphabetic', 2003: 'alphanumeric', 2201: 'numeric', 2202: 'alphabetic', 2203: 'alphanumeric' };
const CAPTCHA_WRONG = new Set([2101, 2102, 2103]);
const CAPTCHA_TYPES: readonly string[] = ['numeric', 'alphabetic', 'alphanumeric'];

export interface SnappConfig { clientId: string; clientSecret: string; captchaClient: string; /** Snapp's map search key (optional: without it there is no Snapp map search) */ mapKey?: string }
export interface SnappSession { access: string; refresh: string; deviceId: string }
export interface Point { lat: number; lon: number }
/** Snapp's price slider («فلکسی»): each step is a price the passenger may offer; the chosen step goes with the request. */
export interface SnappFlexi { steps: Array<{ step: number; priceToman: number }>; defaultStep: number }
export interface SnappService { id: number; name: string; description: string; priceToman: number | null; etaMin: number | null; enabled: boolean; flexi?: SnappFlexi;
  /** Snapp marks this service as surged (its `properties` hold "surged") */ surged: boolean;
  /** the shared ride's price when a co-rider is found (price.final_lower) */ priceLowerToman?: number;
  /** the clock time the driver would reach the pickup, as Snapp computes it («09:24») */ arriveAt?: string }
/** Intercity (31) also needs a passenger count and a bidding choice, which Besrah does not ask for. */
export const requestableService = (id: unknown): id is number => Number.isInteger(id) && (id as number) > 0 && (id as number) < 1000 && id !== 31;
export const validFlexiStep = (v: unknown): v is number => Number.isInteger(v) && Math.abs(v as number) <= 1000;

/** The slider as Snapp's own app reads it: only when upfront flexi is on and it has at least two steps. */
export function parseFlexi(f: any): SnappFlexi | null {
  if (!f || f.is_upfront_enabled !== true || !Array.isArray(f.prices)) return null;
  // As Snapp's app: every price Snapp sends (no range limit on steps), low to high, the default step clamped to the ends.
  const steps: SnappFlexi['steps'] = [];
  for (const p of (f.prices as any[]).slice(0, 100)) {
    if (validFlexiStep(p?.step) && typeof p.final === 'number' && p.final > 0 && !steps.some(q => q.step === p.step)) {
      steps.push({ step: p.step, priceToman: Math.round(p.final / 10) });
    }
  }
  if (steps.length < 2) return null;
  steps.sort((a, b) => a.step - b.step);
  return { steps, defaultStep: defaultFlexiStep(steps, f.config?.default_step) };
}
function defaultFlexiStep(steps: { step: number }[], wanted: unknown): number {
  const first = steps[0]!.step, last = steps[steps.length - 1]!.step;
  const w = typeof wanted === 'number' ? wanted : 0;
  const c = first <= last ? Math.min(last, Math.max(first, w)) : Math.min(first, Math.max(last, w));
  return steps.reduce((best, p) => (Math.abs(p.step - c) < Math.abs(best - c) ? p.step : best), steps[0]!.step);
}
export interface PriceResult { services: SnappService[]; ttlS: number }
export interface Captcha { type: string; refId: string; solution: string }

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): SnappConfig | null {
  const clientId = env.BESRAH_SNAPP_CLIENT_ID?.trim(), clientSecret = env.BESRAH_SNAPP_CLIENT_SECRET?.trim(), captchaClient = env.BESRAH_SNAPP_CAPTCHA_CLIENT?.trim();
  const mapKey = env.BESRAH_SNAPP_MAP_KEY?.trim();
  return clientId && clientSecret && captchaClient ? { clientId, clientSecret, captchaClient, ...(mapKey && /^[0-9a-f]{16,64}$/i.test(mapKey) ? { mapKey } : {}) } : null;
}

/** 09121234567 / 9121234567 / +989121234567 / ۰۹۱۲… -> +989121234567, anything else null. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const d = raw.replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x0660)).replace(/[\s\-()]/g, '');
  const m = /^(?:\+98|0098|98|0)?(9\d{9})$/.exec(d);
  return m ? `+98${m[1]}` : null;
}
export const validPoint = (p: unknown): p is Point => {
  const x = p as Point | null;
  return !!x && typeof x.lat === 'number' && typeof x.lon === 'number' && Number.isFinite(x.lat) && Number.isFinite(x.lon) && x.lat >= IRAN.latMin && x.lat <= IRAN.latMax && x.lon >= IRAN.lonMin && x.lon <= IRAN.lonMax;
};
const validSession = (s: unknown): s is SnappSession => {
  const x = s as SnappSession | null;
  return !!x && typeof x.access === 'string' && typeof x.refresh === 'string' && typeof x.deviceId === 'string'
    && x.access.length > 20 && x.access.length < 4096 && x.refresh.length > 10 && x.refresh.length < 2048 && /^[0-9a-f-]{36}$/i.test(x.deviceId);
};

/** Snapp's price answer -> the services Besrah shows. Prices come in rials; Besrah shows tomans. */
export function parsePrice(body: unknown): PriceResult | null {
  const data = (body as { data?: { services?: unknown; ttl?: unknown } } | null)?.data;
  if (!data || !Array.isArray(data.services)) return null;
  const services: SnappService[] = [];
  for (const s of data.services.slice(0, 20) as Array<Record<string, any>>) {
    const id = typeof s?.id === 'number' ? s.id : null, name = typeof s?.info?.name === 'string' ? s.info.name.trim().slice(0, 40) : '';
    if (id === null || !name) continue;
    const flexi = parseFlexi(s.flexi);
    const base = typeof s.price?.final === 'number' && s.price.final > 0 ? Math.round(s.price.final / 10) : null;
    // With the slider on, Snapp shows the default step's price, not price.final.
    const priceToman = flexi ? flexi.steps.find(p => p.step === flexi.defaultStep)!.priceToman : base;
    const eta = Array.isArray(s.estimation?.eta) && typeof s.estimation.eta[0] === 'number' ? s.estimation.eta[0] : null;
    // What Snapp's app reads but hardly says: a surge on this service, the shared ride's price if a co-rider is found, and the clock time the driver would arrive.
    const lower = typeof s.price?.final_lower === 'number' && s.price.final_lower > 0 ? Math.round(s.price.final_lower / 10) : null;
    const arriveAt = Array.isArray(s.estimation?.time_to_arrive) && typeof s.estimation.time_to_arrive[0] === 'string' && /^\d{1,2}:\d{2}$/.test(s.estimation.time_to_arrive[0]) ? s.estimation.time_to_arrive[0] : null;
    services.push({ id, name, description: typeof s.info?.description === 'string' ? s.info.description.trim().slice(0, 60) : '',
      priceToman, etaMin: eta, enabled: s.enabled !== false && priceToman !== null, ...(flexi ? { flexi } : {}),
      surged: Array.isArray(s.properties) && s.properties.includes('surged'),
      ...(lower !== null && priceToman !== null && lower < priceToman ? { priceLowerToman: lower } : {}), ...(arriveAt ? { arriveAt } : {}) });
  }
  const ttl = typeof data.ttl === 'number' && data.ttl > 0 ? Math.min(600, Math.round(data.ttl)) : 120;
  return { services, ttlS: ttl };
}

// ── A requested ride, as Snapp's passenger app reads it (GET /api-base/v2/passenger/ride → ride | started_ride). ──
/** Snapp's ride states (`ride_info.current_state`), grouped into what the person needs to know. */
export const RIDE_PHASE: Record<number, RidePhase> = { 1: 'searching', 2: 'accepted', 3: 'arrived', 4: 'boarded', 5: 'finished', 6: 'cancelled', 7: 'cancelled_by_driver',
  8: 'cancelled', 9: 'no_driver', 10: 'failed', 11: 'cancelled', 12: 'boarded', 13: 'cancelled', 14: 'finished', 15: 'finished', 16: 'boarded', 17: 'boarded', 18: 'searching', 19: 'cancelled', 20: 'finished', 21: 'finished' };
export type RidePhase = 'none' | 'searching' | 'accepted' | 'arrived' | 'boarded' | 'finished' | 'cancelled' | 'cancelled_by_driver' | 'no_driver' | 'failed' | 'unknown';
export interface RideStatus {
  phase: RidePhase; state: number | null; rideId: string | null;
  driver: { name: string | null; vehicle: string | null; plateImage: string | null } | null;
  /** Snapp's own short texts on the ride (e.g. how many drivers the request went to), as Snapp words them. */
  messages: string[];
  price: number | null;
}
const shortText = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 140) : '');
/**
 * Snapp's waiting messages for this ride, from its event stream (GET /api-events/v2/passenger/event, type
 * `passenger_waiting_message`), e.g. «درخواست سفر را به ۴ رانندهٔ نزدیکتان ارسال کرده‌ایم...» (seen live 2026-12-07).
 */
export function waitingMessages(events: any, rideId: string | null): string[] {
  const list = events?.data?.events ?? events?.events;
  const out: string[] = [];
  if (!Array.isArray(list)) return out;
  for (const e of list.slice(0, 30)) {
    if (e?.type !== 'passenger_waiting_message' || (rideId && e?.data?.ride_id && String(e.data.ride_id) !== rideId)) continue;
    for (const m of Array.isArray(e?.data?.messages) ? e.data.messages.slice(0, 5) : []) { const t = shortText(m); if (t && !out.includes(t)) out.push(t); }
  }
  return out;
}
export function parseRide(body: any, events: any = null): RideStatus {
  const root = body?.data ?? body;
  const ride = root?.ride ?? root?.started_ride ?? null;
  const info = ride?.ride_info;
  if (!ride || !info || typeof info !== 'object') return { phase: 'none', state: null, rideId: null, driver: null, messages: [], price: null };
  const state = Number.isInteger(info.current_state) ? info.current_state as number : null;
  const d = ride.driver;
  const plate = typeof d?.plate_number_url === 'string' && /^https:\/\/[a-z0-9.-]*snapp[a-z0-9.-]*\//i.test(d.plate_number_url) ? d.plate_number_url.slice(0, 300) : null;
  return {
    phase: state === null ? 'unknown' : RIDE_PHASE[state] ?? 'unknown', state,
    rideId: typeof info.ride_id === 'string' || typeof info.ride_id === 'number' ? String(info.ride_id).slice(0, 64) : null,
    driver: d !== null && typeof d === 'object' && state !== null && state >= 2 ? { name: shortText(d.driver_name) || null, vehicle: shortText(d.vehicle_model) || null, plateImage: plate } : null,
    messages: waitingMessages(events, typeof info.ride_id === 'string' || typeof info.ride_id === 'number' ? String(info.ride_id) : null),
    price: Number.isFinite(info.final_price) ? Math.round(info.final_price) : null,
  };
}
/** Snapp's cancel path for a state, as its web app sends it: `waiting` before a driver accepts, `inride` after (verified live). */
export const cancelStep = (state: number | null): string | null => (state === 1 || state === 18 ? 'waiting' : state === 2 || state === 3 ? 'inride' : null);

/** How wide «کمترین قیمت ممکن» looks: radius around each end, and how many points at most (more points = more asks). */
export const SEARCH_LEVELS = [
  { radiusM: 200, max: 6, steps: [70, -70, 140, -140] },
  { radiusM: 320, max: 9, steps: [70, -70, 140, -140, 210, -210] },
  { radiusM: 450, max: 12, steps: [70, -70, 140, -140, 210, -210, 300, -300] },
];

export class SnappError extends Error { constructor(public kind: 'unauthorized' | 'limited' | 'bad_phone' | 'wrong_code' | 'captcha' | 'captcha_wrong' | 'upstream', public captchaType?: string, public detail?: string | null) { super(kind); } }

/**
 * Snapp's own reason when it refuses something (an unpaid debt, a ride already running, a service not offered here): the first
 * Persian sentence in its usual answer fields, cleaned and short; null when there is none. Same as snappMessage in the Mini App.
 */
export function snappMessage(body: any): string | null {
  if (!body || typeof body !== 'object') return null;
  const d = body.data && typeof body.data === 'object' ? body.data : {};
  const first = (list: unknown) => (Array.isArray(list) ? (list[0] as any)?.message ?? list[0] : null);
  for (const v of [body.message, d.message, body.error?.message, d.error?.message, body.error, d.error, first(body.errors), first(d.errors), body.title, d.title, body.description, d.description]) {
    const t = typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    if (t && /[\u0600-\u06FF]/.test(t)) return t;
  }
  return null;
}

export function createSnappClient(cfg: SnappConfig, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}) {
  const doFetch = opts.fetch ?? fetch, timeoutMs = opts.timeoutMs ?? 12000;
  const headers = (extra: Record<string, string> = {}) => ({ 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA, Origin: 'https://app.snapp.taxi', Referer: 'https://app.snapp.taxi/', locale: 'fa-IR', ...extra });
  async function call(url: string, init: RequestInit): Promise<{ status: number; body: any }> {
    let res: Response;
    try { res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' }); }
    catch { throw new SnappError('upstream'); }
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }
  const attestation = (c?: Captcha) => ({ method: c ? c.type : 'skip', platform: c ? 'captcha' : 'skip' });
  const captchaBody = (c?: Captcha) => (c ? { client_id: cfg.captchaClient, solution: c.solution, ref_id: c.refId, type: c.type } : undefined);
  const statusOf = (r: { status: number; body: any }) => (typeof r.body?.status === 'number' ? r.body.status : r.status);
  function attestationError(code: number): SnappError | null {
    if (CAPTCHA_REQUIRED[code]) return new SnappError('captcha', CAPTCHA_REQUIRED[code]);
    if (CAPTCHA_WRONG.has(code)) return new SnappError('captcha_wrong', CAPTCHA_TYPES[(code % 10) - 1] ?? 'numeric');
    return null;
  }
  return {
    /** Ask Snapp to send the SMS code. Throws SnappError('captcha', type) when Snapp wants a captcha first. */
    /** `captchaType` (from Snapp's `captcha_type`) says whether the code check needs a fresh captcha too, as in Snapp's web app. */
    async requestOtp(cellphone: string, captcha?: Captcha): Promise<{ method: string | null; ttlS: number | null; captchaType: string | null }> {
      const r = await call(`${OAUTH}/v3/mutotp`, { method: 'POST', headers: headers(), body: JSON.stringify({ cellphone, attestation: attestation(captcha), extra_methods: [], captcha: captchaBody(captcha) }) });
      if (r.status >= 200 && r.status < 300 && r.body) return { method: typeof r.body.method === 'string' ? r.body.method : null, ttlS: typeof r.body.ttl === 'number' ? r.body.ttl : null,
        captchaType: CAPTCHA_TYPES.includes(r.body.captcha_type as string) ? r.body.captcha_type as string : null };
      const code = statusOf(r);
      throw attestationError(code) ?? new SnappError(code === 429 ? 'limited' : code === 400 ? 'bad_phone' : 'upstream');
    },
    async captcha(type: string): Promise<{ image: string; refId: string }> {
      const t = ['numeric', 'alphabetic', 'alphanumeric'].includes(type) ? type : 'numeric';
      const r = await call(`${API}/captcha/api/v1/generate/text/${t}/${cfg.captchaClient}`, { method: 'GET', headers: headers() });
      const d = r.body?.data ?? r.body;
      if (r.status !== 200 || typeof d?.image !== 'string' || typeof d?.ref_id !== 'string' || d.image.length > 200_000) throw new SnappError('upstream');
      return { image: d.image, refId: d.ref_id };
    },
    /** Exchange the SMS code for a session. */
    async verifyOtp(cellphone: string, code: string, method: string | null, captcha?: Captcha): Promise<SnappSession> {
      const deviceId = randomUUID();
      const r = await call(`${OAUTH}/v3/mutotp/auth`, { method: 'POST', headers: headers(), body: JSON.stringify({
        attestation: attestation(captcha), grant_type: method ?? 'sms', client_id: cfg.clientId, client_secret: cfg.clientSecret,
        cellphone, token: code, referrer: 'pwa', device_id: deviceId, captcha: captchaBody(captcha) }) });
      if (r.status >= 200 && r.status < 300 && typeof r.body?.access_token === 'string' && typeof r.body?.refresh_token === 'string') return { access: r.body.access_token, refresh: r.body.refresh_token, deviceId };
      const c = statusOf(r);
      throw attestationError(c) ?? new SnappError(c === 429 ? 'limited' : [400, 401, 1012, 1041].includes(c) ? 'wrong_code' : 'upstream');
    },
    async refresh(s: SnappSession): Promise<SnappSession> {
      const r = await call(`${OAUTH}/v2/auth`, { method: 'POST', headers: headers(), body: JSON.stringify({ grant_type: 'refresh_token', client_id: cfg.clientId, client_secret: cfg.clientSecret, device_id: s.deviceId, refresh_token: s.refresh }) });
      if (r.status === 200 && typeof r.body?.access_token === 'string') return { access: r.body.access_token, refresh: typeof r.body.refresh_token === 'string' ? r.body.refresh_token : s.refresh, deviceId: s.deviceId };
      throw new SnappError(r.status === 401 || r.status === 400 ? 'unauthorized' : 'upstream');
    },
    async requestRide(s: SnappSession, from: Point, to: Point, serviceId: number, flexiStep?: number): Promise<void> {
      const r = await call(`${API}/api-base/v2/passenger/ride`, {
        method: 'POST',
        headers: headers({ Authorization: `Bearer ${s.access}`, 'App-Version': 'pwa', 'x-app-name': 'passenger-pwa', 'x-app-version': 'v18.50.1', 'x-app-version-code': '0' }),
        body: JSON.stringify({
          origin_lat: from.lat, origin_lng: from.lon, destination_lat: to.lat, destination_lng: to.lon,
          service_type: serviceId, preferences: {}, is_paid_by_recipient: false,
          // As in Snapp's app: step 0 (the base price) is not sent.
          ...(flexiStep ? { flexi_step: flexiStep } : {}),
        }),
      });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      if (r.status === 204) return;
      if (r.status < 200 || r.status >= 300 || !r.body || typeof r.body !== 'object'
        || (typeof r.body.status === 'number' && r.body.status >= 400)) throw new SnappError('upstream', undefined, snappMessage(r.body));
    },
    /** The ride in progress on this account (Snapp's own app polls the same address). */
    async currentRide(s: SnappSession): Promise<RideStatus> {
      const r = await call(`${API}/api-base/v2/passenger/ride`, { method: 'GET', headers: headers({ Authorization: `Bearer ${s.access}`, 'App-Version': 'pwa', 'x-app-name': 'passenger-pwa', 'x-app-version': 'v18.50.1', 'x-app-version-code': '0' }) });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      if (r.status === 404 || r.status === 204) return parseRide(null);
      if (r.status < 200 || r.status >= 300) throw new SnappError('upstream');
      // The waiting messages (how many drivers the request went to) come on Snapp's event stream; without them the state still stands.
      const ev = await call(`${API}/api-events/v2/passenger/event`, { method: 'GET', headers: headers({ Authorization: `Bearer ${s.access}` }) }).catch(() => null);
      return parseRide(r.body, ev && ev.status === 200 ? ev.body : null);
    },
    /** Cancel the ride (PATCH …/cancel/{waiting|inride}), as the passenger app does. */
    async cancelRide(s: SnappSession, rideId: string, step: string): Promise<void> {
      const r = await call(`${API}/api-base/v2/passenger/ride/${encodeURIComponent(rideId)}/cancel/${step}`, { method: 'PATCH', headers: headers({ Authorization: `Bearer ${s.access}`, 'App-Version': 'pwa', 'x-app-name': 'passenger-pwa', 'x-app-version': 'v18.50.1', 'x-app-version-code': '0' }), body: '{}' });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      if (r.status < 200 || r.status >= 300 || (typeof r.body?.status === 'number' && r.body.status >= 400)) throw new SnappError('upstream');
    },
    /** GET with the person's session; 401/403 and 429 as SnappError, other failures 'upstream'. */
    async account(s: SnappSession, url: string, extra: Record<string, string> = {}): Promise<any> {
      const r = await call(url, { method: 'GET', headers: headers({ Authorization: `Bearer ${s.access}`, ...extra }) });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      if (r.status < 200 || r.status >= 300 || !r.body) throw new SnappError('upstream');
      return r.body;
    },
    /** Snapp's own map search (the same as in its app), near a point. */
    async mapSearch(s: SnappSession, q: string, near: Point | null): Promise<SnappMapPlace[]> {
      const at = near ? `${near.lat.toFixed(5)},${near.lon.toFixed(5)}` : '';
      const qs = new URLSearchParams({ language: 'fa', input: q, ...(at ? { gps_location: at, origin_location: at } : {}) });
      if (!cfg.mapKey) throw new SnappError('upstream');
      return parseMapSearch(await this.account(s, `${SNAPP_MAP_SEARCH}?${qs}`, { 'X-Smapp-Key': cfg.mapKey }));
    },
    async savedPlaces(s: SnappSession): Promise<SnappSavedPlace[]> { return parseSavedPlaces(await this.account(s, `${API}/api-base/v2/passenger/place`)); },
    async cancelHeadsup(s: SnappSession, rideId: string): Promise<CancelHeadsup | null> {
      return parseHeadsup(await this.account(s, `${API}/api-base/v3/passenger/ride/${encodeURIComponent(rideId)}/cancellation-headsup`));
    },
    async driverInfo(s: SnappSession, rideId: string): Promise<DriverInfo | null> {
      return parseDriverInfo(await this.account(s, `${API}/v1/passenger/ride/${encodeURIComponent(rideId)}/extra-info`));
    },
    /** Rating, debt, unseen discount codes and club points; one part failing leaves only that part empty. */
    async summary(s: SnappSession): Promise<SnappAccountSummary> {
      const part = async <T>(url: string, parse: (b: any) => T): Promise<T | null> => {
        try { return parse(await this.account(s, url)); } catch (e) { if (e instanceof SnappError && e.kind === 'unauthorized') throw e; return null; }
      };
      const [rating, debt, vouchers, points] = await Promise.all([
        part(`${API}/api-base/v1/passenger/rating`, parseRating), part(`${API}/api-base/api/v1/passenger/totaldebt`, parseDebt),
        part(`${API}/api-base/v2/passenger/user/voucher/unseen`, parseVouchers), part(`${API}/api-loyalty/v1/user/point`, parsePoints)]);
      return { rating, debt, vouchers, points };
    },
    /** Past rides (15 a page, newest first), without names, addresses or drivers. */
    async history(s: SnappSession, page: number): Promise<SnappPastRide[]> {
      return parseHistory(await this.account(s, `${API}/api-base/v2/passenger/ride/history?page=${Math.max(1, Math.min(20, Math.round(page)))}`)) ?? [];
    },
    /** One search across Snapp's services near a point (food, supermarket, SnappShop, Snapp Pay). */
    async superSearch(s: SnappSession, q: string, at: Point): Promise<{ ventures: Array<{ slug: string; name: string }>; items: SnappSuperItem[] }> {
      const r = await call(`${API}/superapp/homepage/v1/search/ventures`, { method: 'POST', headers: headers({ Authorization: `Bearer ${s.access}` }),
        body: JSON.stringify({ location: { lat: at.lat, long: at.lon }, keyword: q, query_id: randomUUID() }) });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      const parsed = r.status >= 200 && r.status < 300 ? parseSuperSearch(r.body) : null;
      if (!parsed) throw new SnappError('upstream');
      return parsed;
    },
    /** Cars around a point by service type, and the boarding gates when the point is in a gated area (Snapp's pickup pin). */
    async nearby(s: SnappSession, at: Point): Promise<NearbyCars | null> {
      const r = await call(`${SNAPP_LOCATIONS}/v1/passenger/pin/service`, { method: 'POST', headers: headers({ Authorization: `Bearer ${s.access}` }),
        body: JSON.stringify({ formatted_address: 0, lat: at.lat, lng: at.lon, service_type: 1, vehicles: 1, pickup_suggestions: 0 }) });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      if (r.status < 200 || r.status >= 300) throw new SnappError('upstream');
      return parseNearby(r.body, at);
    },
    /** The accepted driver's live position (null before Snapp has one). */
    async driverLocation(s: SnappSession, rideId: string): Promise<DriverLocation | null> {
      const r = await call(`${SNAPP_LOCATIONS}/v4/passenger/ride/${encodeURIComponent(rideId)}/driver-location`, { method: 'GET', headers: headers({ Authorization: `Bearer ${s.access}`, 'X-Fallback': 'false' }) });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      if (r.status === 404 || r.status === 204) return null;
      if (r.status < 200 || r.status >= 300) throw new SnappError('upstream');
      return parseDriverLocation(r.body);
    },
    async price(s: SnappSession, from: Point, to: Point): Promise<PriceResult> {
      const r = await call(`${API}/v3/price`, { method: 'POST', headers: headers({ Authorization: `Bearer ${s.access}` }), body: JSON.stringify({
        points: [{ lat: String(from.lat), lng: String(from.lon) }, { lat: String(to.lat), lng: String(to.lon) }], price_ride_recom: false, options: {}, locale: 'fa', os: 6, version: 0 }) });
      if (r.status === 401 || r.status === 403) throw new SnappError('unauthorized');
      if (r.status === 429) throw new SnappError('limited');
      const parsed = r.status === 200 ? parsePrice(r.body) : null;
      if (!parsed) throw new SnappError('upstream');
      return parsed;
    },
  };
}
export type SnappClient = ReturnType<typeof createSnappClient>;

/** Price with a session; an expired session is refreshed once and the new one returned so the caller can keep it. */
export async function priceWithRefresh(client: SnappClient, s: SnappSession, from: Point, to: Point): Promise<{ result: PriceResult; session: SnappSession | null }> {
  try { return { result: await client.price(s, from, to), session: null }; }
  catch (e) {
    if (!(e instanceof SnappError) || e.kind !== 'unauthorized') throw e;
    const fresh = await client.refresh(s);
    return { result: await client.price(fresh, from, to), session: fresh };
  }
}

/** The owner's service session (shared price checks), kept in a 0600 file under the service's state directory. */
export function createServiceSession(path: string | undefined) {
  let cached: SnappSession | null | undefined;
  return {
    get(): SnappSession | null {
      if (cached !== undefined) return cached;
      try { const s = path ? JSON.parse(readFileSync(path, 'utf8')) : null; cached = validSession(s) ? s : null; } catch { cached = null; }
      return cached;
    },
    set(s: SnappSession) {
      cached = s;
      if (!path) return;
      try { writeFileSync(path + '.tmp', JSON.stringify(s), { mode: 0o600 }); renameSync(path + '.tmp', path); } catch { /* keep in memory */ }
    },
  };
}

const cell = (p: Point) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
const fa = (kind: SnappError['kind']) => ({ unauthorized: 'unauthorized', limited: 'rate_limited', bad_phone: 'bad_phone', wrong_code: 'wrong_code', captcha: 'captcha', captcha_wrong: 'captcha_wrong', upstream: 'unavailable' })[kind];

export function registerSnapp(app: FastifyInstance, opts: { config?: SnappConfig | null; client?: SnappClient | null; service?: ReturnType<typeof createServiceSession>; roads?: () => RoadIndex | null; limiterClock?: () => number; now?: () => number } = {}) {
  const cfg = opts.config !== undefined ? opts.config : configFromEnv();
  const client = opts.client !== undefined ? opts.client : cfg ? createSnappClient(cfg) : null;
  const service = opts.service ?? createServiceSession(process.env.BESRAH_SNAPP_SERVICE_FILE?.trim() || undefined);
  const clock = opts.limiterClock ?? Date.now, now = opts.now ?? Date.now;
  const otpLimit = createWindowLimiter(3, 10 * 60_000, clock), verifyLimit = createWindowLimiter(8, 10 * 60_000, clock);
  const priceLimit = createWindowLimiter(20, 60_000, clock), sharedGlobal = createWindowLimiter(40, 60_000, clock);
  const cache = new Map<string, { at: number; ttlMs: number; result: PriceResult }>();
  const pending = new Map<string, { method: string | null; captchaType: string | null; at: number }>();   // phone -> method, 10 minutes, memory only
  const noStore = (reply: import('fastify').FastifyReply) => reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
  const bad = (reply: import('fastify').FastifyReply, error = 'bad_request') => reply.code(400).send({ error });
  const fail = (reply: import('fastify').FastifyReply, e: unknown) => {
    const kind = e instanceof SnappError ? e.kind : 'upstream';
    const code = kind === 'limited' ? 429 : kind === 'unauthorized' ? 401 : ['bad_phone', 'wrong_code', 'captcha', 'captcha_wrong'].includes(kind) ? 422 : 503;
    // Snapp's own Persian reason (e.g. for a refused ride) goes to the person as `message`.
    const said = e instanceof SnappError && e.detail ? { message: e.detail } : {};
    return reply.code(code).send({ error: fa(kind), ...said });
  };
  const captchaFrom = (c: unknown): Captcha | undefined => {
    const x = c as { type?: unknown; refId?: unknown; solution?: unknown } | null;
    if (!x || typeof x.type !== 'string' || typeof x.refId !== 'string' || typeof x.solution !== 'string') return undefined;
    if (!['numeric', 'alphabetic', 'alphanumeric'].includes(x.type) || x.refId.length > 200 || !/^[0-9A-Za-z]{3,8}$/.test(x.solution)) return undefined;
    return { type: x.type, refId: x.refId, solution: x.solution };
  };
  async function withCaptcha(reply: import('fastify').FastifyReply, e: unknown) {
    if (e instanceof SnappError && (e.kind === 'captcha' || e.kind === 'captcha_wrong') && client) {
      try { const c = await client.captcha(e.captchaType ?? 'numeric'); return reply.code(200).send({ status: 'captcha', wrong: e.kind === 'captcha_wrong', captcha: { type: e.captchaType ?? 'numeric', image: c.image, refId: c.refId } }); }
      catch (err) { return fail(reply, err); }
    }
    return fail(reply, e);
  }

  // 1. Send the SMS code to the person's own number (a captcha may be asked first).
  app.post('/app/api/snapp/otp', { bodyLimit: 1024 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    if (!otpLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited' });
    const b = req.body as { phone?: unknown; captcha?: unknown } | null;
    const phone = normalizePhone(b?.phone);
    if (!phone) return bad(reply, 'bad_phone');
    try {
      const r = await client.requestOtp(phone, captchaFrom(b?.captcha));
      pending.set(phone, { method: r.method, captchaType: r.captchaType, at: now() });
      for (const [k, v] of pending) if (now() - v.at > 10 * 60_000) pending.delete(k);
      return { status: 'sent', ttlS: r.ttlS };
    } catch (e) { return withCaptcha(reply, e); }
  });

  // 2. Exchange the code for a session that goes back to the person's device only.
  app.post('/app/api/snapp/verify', { bodyLimit: 1024 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    if (!verifyLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited' });
    const b = req.body as { phone?: unknown; code?: unknown; captcha?: unknown } | null;
    const phone = normalizePhone(b?.phone);
    const code = typeof b?.code === 'string' ? b.code.replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x0660)).replace(/\s+/g, '') : '';
    if (!phone || !/^\d{4,6}$/.test(code)) return bad(reply, phone ? 'bad_code' : 'bad_phone');
    const captcha = captchaFrom(b?.captcha), wants = pending.get(phone)?.captchaType;
    // Snapp said the code check needs a captcha: hand one out first instead of spending a code attempt on a sure refusal.
    if (!captcha && wants) return withCaptcha(reply, new SnappError('captcha', wants));
    try {
      const session = await client.verifyOtp(phone, code, pending.get(phone)?.method ?? null, captcha);
      pending.delete(phone);
      return { status: 'linked', session, phoneHint: phone.slice(-4) };
    } catch (e) { return withCaptcha(reply, e); }
  });

  // Snapp's own public web-app constants, for the Besrah Android app, whose phone talks to Snapp directly.
  app.get('/app/api/snapp/config', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!cfg) return reply.code(503).header('Cache-Control', 'no-store').send({ error: 'not_configured' });
    reply.header('Cache-Control', 'private, max-age=3600');
    return { schemaVersion: 1, clientId: cfg.clientId, clientSecret: cfg.clientSecret, captchaClient: cfg.captchaClient, ...(cfg.mapKey ? { mapKey: cfg.mapKey } : {}) };
  });

  // 0. Candidate pickup / drop-off points on nearby streets (OSM), for «کمترین قیمت ممکن». No provider is asked here; the
  //    prices for these points are asked by the person's device (or through /price with their own session).
  let roads: RoadIndex | null | undefined;
  const roadIndex = () => {
    if (roads !== undefined) return roads;
    try { roads = opts.roads ? opts.roads() : process.env.BESRAH_ROADS_FILE ? createRoadIndex(loadRoads(process.env.BESRAH_ROADS_FILE)) : null; } catch { roads = null; }
    return roads;
  };
  const candLimit = createWindowLimiter(30, 60_000, clock);
  app.post('/app/api/snapp/candidates', { bodyLimit: 1024 }, async (req, reply) => {
    noStore(reply);
    if (!candLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    const b = req.body as { from?: unknown; to?: unknown; level?: unknown } | null;
    if (!validPoint(b?.from) || !validPoint(b?.to)) return bad(reply, 'bad_points');
    const index = roadIndex();
    if (!index) return reply.code(503).send({ error: 'no_roads' });
    // level 1: up to 6 points within 200 m of each end (13 asks); 2: 9 within 320 m; 3: 12 within 450 m. Fewer when there are fewer streets.
    const level = b!.level === 2 || b!.level === 3 ? b!.level : 1;
    const opts = SEARCH_LEVELS[level - 1]!;
    return { schemaVersion: 1, source: 'osm', level, origins: pickupCandidates(index, b!.from as Point, opts), destinations: pickupCandidates(index, b!.to as Point, opts) };
  });

  const requestLimit = createWindowLimiter(8, 60_000, clock);
  const recentRequests = new Map<string, number>();
  const activeRequests = new Set<string>();
  app.post('/app/api/snapp/request', { bodyLimit: 8192 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { from?: unknown; to?: unknown; serviceId?: unknown; flexiStep?: unknown; session?: unknown } | null;
    if (!b || !validPoint(b.from) || !validPoint(b.to) || !requestableService(b.serviceId)) return bad(reply);
    if (b.flexiStep !== undefined && !validFlexiStep(b.flexiStep)) return bad(reply);
    if (b.from.lat === b.to.lat && b.from.lon === b.to.lon) return bad(reply, 'same_points');
    if (!validSession(b.session)) return reply.code(401).send({ error: 'personal_session_required' });
    const sessionKey = createHash('sha256').update(b.session.access).digest('base64url');
    const current = clock();
    for (const [key, expiry] of recentRequests) if (expiry <= current) recentRequests.delete(key);
    if (activeRequests.has(sessionKey) || recentRequests.has(sessionKey) || recentRequests.size >= 5000 || !requestLimit.allow(clientKey(req))) {
      return reply.code(429).header('Retry-After', '30').send({ error: 'rate_limited' });
    }
    activeRequests.add(sessionKey);
    try {
      // This creates a ride. Never refresh and replay it automatically after an uncertain response.
      await client.requestRide(b.session, b.from, b.to, b.serviceId, b.flexiStep as number | undefined);
      return { status: 'requested' };
    } catch (e) {
      return fail(reply, e);
    } finally {
      recentRequests.set(sessionKey, clock() + 30_000);
      activeRequests.delete(sessionKey);
    }
  });

  // 2b. The requested ride: its state (searching, driver on the way, arrived…) and cancelling it. The session comes from
  //     the device with each call and is never kept; nothing about the ride is stored or logged.
  const rideLimit = createWindowLimiter(40, 60_000, clock);
  app.post('/app/api/snapp/ride/status', { bodyLimit: 4096 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown } | null;
    if (!b || !validSession(b.session)) return reply.code(401).send({ error: 'personal_session_required' });
    if (!rideLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
    try { return { schemaVersion: 1, ...(await client.currentRide(b.session)) }; } catch (e) { return fail(reply, e); }
  });
  app.post('/app/api/snapp/ride/cancel', { bodyLimit: 4096 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; rideId?: unknown; state?: unknown } | null;
    if (!b || !validSession(b.session)) return reply.code(401).send({ error: 'personal_session_required' });
    const step = cancelStep(typeof b.state === 'number' ? b.state : null);
    if (typeof b.rideId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(b.rideId) || !step) return bad(reply);
    try { await client.cancelRide(b.session, b.rideId, step); return { status: 'cancelled' }; } catch (e) { return fail(reply, e); }
  });

  // 2c. What the linked account adds (pass-through, session not kept): Snapp's map search, saved places, the heads-up
  //     before cancelling and the accepted driver's rating.
  const accountLimit = createWindowLimiter(40, 60_000, clock);
  const withAccount = async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply, run: (s: SnappSession, b: any) => Promise<unknown>) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown } | null;
    if (!b || !validSession(b.session)) return reply.code(401).send({ error: 'personal_session_required' });
    if (!accountLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    try { return await run(b.session, b); } catch (e) { return fail(reply, e); }
  };
  const rideIdOk = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
  app.post('/app/api/snapp/places/search', { bodyLimit: 4096 }, (req, reply) => withAccount(req, reply, async (s, b) => {
    const q = typeof b.q === 'string' ? b.q.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) : '';
    if (q.length < 2) return bad(reply, 'bad_query');
    const near = validPoint(b.near) ? b.near as Point : null;
    return { schemaVersion: 1, source: 'snapp_map', places: await client!.mapSearch(s, q, near) };
  }));
  app.post('/app/api/snapp/places/saved', { bodyLimit: 4096 }, (req, reply) => withAccount(req, reply, async s => ({ schemaVersion: 1, places: await client!.savedPlaces(s) })));
  app.post('/app/api/snapp/ride/headsup', { bodyLimit: 4096 }, (req, reply) => withAccount(req, reply, async (s, b) => {
    if (!rideIdOk(b.rideId)) return bad(reply);
    return { schemaVersion: 1, headsup: await client!.cancelHeadsup(s, b.rideId) };
  }));
  // The person's own account: rating, debt, discount codes, points, and (with `pages`) their past rides for «usual price» and spending.
  app.post('/app/api/snapp/account/summary', { bodyLimit: 4096 }, (req, reply) => withAccount(req, reply, async (s, b) => {
    const pages = Number.isInteger(b.pages) ? Math.max(0, Math.min(4, b.pages)) : 0;
    const [summary, ...hist] = await Promise.all([client!.summary(s), ...Array.from({ length: pages }, (_, i) => client!.history(s, i + 1).catch(e => { if (e instanceof SnappError && e.kind === 'unauthorized') throw e; return []; }))]);
    return { schemaVersion: 1, summary, rides: hist.flat() };
  }));
  app.post('/app/api/snapp/super-search', { bodyLimit: 4096 }, (req, reply) => withAccount(req, reply, async (s, b) => {
    const q = typeof b.q === 'string' ? b.q.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';
    if (q.length < 2 || !validPoint(b.at)) return bad(reply, 'bad_query');
    return { schemaVersion: 1, ...(await client!.superSearch(s, q, b.at as Point)) };
  }));
  // Cars around the pickup (counts, nearest, positions) and Snapp's boarding gates: polled at most every few seconds as the pin moves.
  app.post('/app/api/snapp/nearby', { bodyLimit: 4096 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; at?: unknown } | null;
    if (!b || !validSession(b.session)) return reply.code(401).send({ error: 'personal_session_required' });
    if (!validPoint(b.at)) return bad(reply);
    if (!rideLimit.allow(clientKey(req) + ':near')) return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
    try { return { schemaVersion: 1, nearby: await client.nearby(b.session, b.at) }; } catch (e) { return fail(reply, e); }
  });
  app.post('/app/api/snapp/ride/driver-location', { bodyLimit: 4096 }, async (req, reply) => {
    // Polled every few seconds during the ride, so it has the ride-status limit, not the account one.
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; rideId?: unknown } | null;
    if (!b || !validSession(b.session)) return reply.code(401).send({ error: 'personal_session_required' });
    if (!rideIdOk(b.rideId)) return bad(reply);
    if (!rideLimit.allow(clientKey(req) + ':loc')) return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
    try { return { schemaVersion: 1, location: await client.driverLocation(b.session, b.rideId) }; } catch (e) { return fail(reply, e); }
  });
  app.post('/app/api/snapp/ride/driver', { bodyLimit: 4096 }, (req, reply) => withAccount(req, reply, async (s, b) => {
    if (!rideIdOk(b.rideId)) return bad(reply);
    return { schemaVersion: 1, driver: await client!.driverInfo(s, b.rideId) };
  }));

  // 3. Live prices: the person's own session when given, else the shared service session (cached, capped).
  app.post('/app/api/snapp/price', { bodyLimit: 8192 }, async (req, reply) => {
    noStore(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    if (!priceLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    const b = req.body as { from?: unknown; to?: unknown; session?: unknown } | null;
    if (!validPoint(b?.from) || !validPoint(b?.to)) return bad(reply, 'bad_points');
    const from = b!.from as Point, to = b!.to as Point;
    const answer = (result: PriceResult, source: 'user' | 'shared', session: SnappSession | null, at: number) =>
      ({ schemaVersion: 1, source: SNAPP_SOURCE, sessionKind: source, retrievedAt: new Date(at).toISOString(), ttlS: result.ttlS, services: result.services, ...(session ? { session } : {}) });
    if (b?.session !== undefined) {
      if (!validSession(b.session)) return bad(reply, 'bad_session');
      try { const r = await priceWithRefresh(client, b.session, from, to); return answer(r.result, 'user', r.session, now()); }
      catch (e) { return fail(reply, e); }
    }
    const key = `${cell(from)}>${cell(to)}`, hit = cache.get(key);
    if (hit && now() - hit.at < hit.ttlMs) return answer(hit.result, 'shared', null, hit.at);
    const s = service.get();
    if (!s) return reply.code(503).send({ error: 'no_shared_session' });
    if (!sharedGlobal.allow('all')) return reply.code(429).header('Retry-After', '20').send({ error: 'rate_limited' });
    try {
      const r = await priceWithRefresh(client, s, from, to);
      if (r.session) service.set(r.session);
      cache.set(key, { at: now(), ttlMs: Math.min(r.result.ttlS, 300) * 1000, result: r.result });
      if (cache.size > 2000) cache.delete(cache.keys().next().value!);
      return answer(r.result, 'shared', null, now());
    } catch (e) { return fail(reply, e); }
  });
}
