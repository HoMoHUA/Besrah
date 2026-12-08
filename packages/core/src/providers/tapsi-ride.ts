// A person's own Tapsi inside Besrah: sign in (number -> SMS code), request a ride, follow it and cancel it.
// Read from Tapsi's web apps (app.tapsi.cab 9.3.0 and accounts.tapsi.ir) and checked live on 2026-12-07 with the owner's
// permission: one STANDARD request in Mashhad went to FINDING_DRIVER and was cancelled after 3 s (no fee; it is not even in
// the ride history). Sessions are the person's own: sent with each call, used for that call only, never stored or logged.
//
//   sign-in   POST accounts-api.tapsi.ir/api/v1/sso-user/auth  (step machine: START -> PROMPT_FOR_PHONE_NUMBER ->
//             PROMPT_FOR_SMS_CODE -> VALIDATE_SMS_CODE), then the OIDC code is exchanged at arapi …/v2.1/user/sso/token
//             (form, grant_type=authorization_code); the two tokens come back as Set-Cookie, as at refresh.
//   request   POST v3/ride-request/multi-request {origin, destinations, serviceKeys, previewToken, priceStep, …}
//             -> {rideRequest: {id, batchId, status: FINDING_DRIVER, passengerShare, code, …}}
//   status    GET  v2.3/ride/{rideId} -> {data: {ride: {status, driver: {profile, vehicle, location}, …}}}
//             (406 RIDE_NOT_FOUND once a request was withdrawn before any driver took it)
//   cancel    while finding a driver: DELETE v3/ride-request/request-batch/{batchId} (old: DELETE v2.1/ride/request/{id});
//             after a driver took it: GET v3/active-ride/{id}/cancelReasons, then DELETE v2/ride/{id} {cancellationReason}
//             (verified live 2026-12-08: cancelled 50 s after acceptance, no warning, ride CANCELED).
import { createTapsiLiveFeed, type TapsiLive, type TapsiLiveFeed } from './tapsi-live.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { clientKey, createWindowLimiter } from '../journey-beta/limits.js';
import { validPoint } from './snapp.js';
import { createTapsiClient, parsePreview, TapsiError, validTapsiSession, type TapsiClient, type TapsiSession } from './tapsi.js';

const API = 'https://api.tapsi.cab/api';
const AUTH = 'https://accounts-api.tapsi.ir/api/v1/sso-user/auth';
const TOKEN = 'https://arapi.tapsi.cab/api/v2.1/user/sso/token';
const AGENT = 'v2.2|passenger|WEBAPP|9.3.0||5.0';
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const CLIENT_ID = 'tapsi.cab.passenger', REDIRECT = 'https://app.tapsi.cab';
const SERVICE_KEY = /^[A-Z][A-Z0-9_]{1,40}$/;
const RIDE_ID = /^[a-f0-9]{24}$/;
const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOGIN_ID = /^[A-Za-z0-9._~+/=-]{8,400}$/;
const REASON_KEY = /^[A-Za-z0-9_.:-]{1,80}$/;

type Point = { lat: number; lon: number };
const flat = (p: Point) => ({ latitude: p.lat, longitude: p.lon });

export type TapsiPhase = 'searching' | 'accepted' | 'arrived' | 'boarded' | 'finished' | 'cancelled' | 'no_driver' | 'none' | 'unknown';
const PHASE: Record<string, TapsiPhase> = {
  FINDING_DRIVER: 'searching', DRIVER_ASSIGNED: 'accepted', DRIVER_ARRIVED: 'arrived', ON_BOARD: 'boarded',
  FINISHED: 'finished', CANCELED: 'cancelled', DRIVER_NOT_FOUND: 'no_driver',
};
export interface TapsiRide {
  rideId: string;
  phase: TapsiPhase;
  status: string;
  /** Tapsi's own line («در حال پیدا کردن نزدیک‌ترین سفیر برای شما هستیم») */
  statusText: string | null;
  priceToman: number | null;
  code: string | null;
  serviceKey: string | null;
  driver: { name: string | null; phone: string | null; vehicle: string | null; plate: string | null; plateParts: PlateParts | null; photo: string | null; lat: number | null; lon: number | null; bearing: number | null } | null;
  /** minutes until the driver reaches the origin, the polled figure (Tapsi's app does not show it while its socket is on) */
  driverEtaMin: number | null;
  /** Tapsi's own clock time of arrival (epoch ms), when the ride carries one */
  arrivalAt: number | null;
  /** the pickup point of the ride */
  origin: Point | null;
  expiresAt: string | null;
}
export interface TapsiRequestResult { rideId: string; batchId: string | null; phase: TapsiPhase; priceToman: number | null; code: string | null; statusText: string | null; expiresAt: string | null }
export interface TapsiCancelReason { key: string; text: string }
export type TapsiLoginStep =
  | { status: 'code_sent'; loginId: string; resendAfterS: number; captcha: string | null }
  | { status: 'captcha'; loginId: string; captcha: string | null };

const str = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const iso = (v: unknown) => { const n = num(v); return n && n > 1e12 ? new Date(n).toISOString() : null; };

export interface PlateParts { first: string; letter: string | null; second: string | null; province: string | null; moto: boolean }
/** The parts of an Iranian plate, to draw it as one (two digits, letter, three digits | province); null when Tapsi gave none. */
export function plateParts(p: unknown): PlateParts | null {
  const x = p as { type?: unknown; payload?: Record<string, unknown> } | null;
  const pl = x?.payload;
  const first = str(pl?.firstPart, 10);
  if (!pl || !first || !/^[0-9۰-۹]{1,4}$/.test(first)) return null;
  const digits = (v: unknown) => { const t = str(v, 10); return t && /^[0-9۰-۹]{1,5}$/.test(t) ? t : null; };
  const letter = str(pl.letter, 6);
  return { first, letter: letter && /^[\u0600-\u06ff A-Za-z]{1,6}$/.test(letter) ? letter : null, second: digits(pl.secondPart), province: digits(pl.provinceCode),
    moto: typeof x?.type === 'string' && /MOTO/i.test(x.type) };
}
const PHOTO = /^https:\/\/[a-z0-9.-]*tapsi[a-z0-9.-]*\/[^\s"'<>]{1,300}$/i;

/** «۱۲ ت ۱۱۶ - ۱۵» style plate text from Tapsi's plate parts (car or motorcycle). */
export function plateText(p: unknown): string | null {
  const x = p as { type?: unknown; payload?: Record<string, unknown> } | null;
  const pl = x?.payload;
  if (!pl) return null;
  const parts = [str(pl.firstPart, 10), str(pl.letter, 10), str(pl.secondPart, 10)].filter(Boolean);
  const province = str(pl.provinceCode, 10);
  if (!parts.length) return str(pl.number, 20) ?? null;
  return `${parts.join(' ')}${province ? ` - ایران ${province}` : ''}`;
}

/** Tapsi's ride (`GET v2.3/ride/{id}` -> data.ride, or a request answer's rideRequest) -> what Besrah shows. */
export function parseRide(body: unknown): TapsiRide | null {
  const b = body as { data?: { ride?: unknown }; ride?: unknown; rideRequest?: unknown } | null;
  const r = (b?.data?.ride ?? b?.ride ?? b?.rideRequest ?? body) as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const rideId = str(r.id, 40);
  const status = str(r.status, 40);
  if (!rideId || !RIDE_ID.test(rideId) || !status) return null;
  const d = r.driver as { profile?: Record<string, unknown>; vehicle?: Record<string, unknown>; location?: Record<string, unknown> } | undefined;
  let driver: TapsiRide['driver'] = null;
  if (d && typeof d === 'object') {
    const name = [str(d.profile?.firstName, 60), str(d.profile?.lastName, 60)].filter(Boolean).join(' ') || null;
    const vehicle = [str(d.vehicle?.model, 60), str(d.vehicle?.color, 30)].filter(Boolean).join(' ') || null;
    const phone = str(d.profile?.phoneNumber, 20);
    const photo = str(d.profile?.pictureUrl, 320);
    driver = { name, phone: phone ? phone.replace(/^\+98/, '0') : null, vehicle, plate: plateText(d.vehicle?.plateNumber), plateParts: plateParts(d.vehicle?.plateNumber),
      photo: photo && PHOTO.test(photo) ? photo : null,
      lat: num(d.location?.latitude), lon: num(d.location?.longitude), bearing: num(d.location?.bearing) };
  }
  const details = r.statusDetails as { title?: unknown; description?: unknown } | undefined;
  const statusInfo = r.statusInfo as { text?: unknown } | undefined;
  const price = num(r.passengerShare) ?? num(r.passengerPrice);
  const eta = num(r.driverArrivalEstimation);
  const arrival = num(r.arrivalTime);
  const o = (r.origin as { location?: Record<string, unknown> } | undefined)?.location;
  const olat = num(o?.latitude), olon = num(o?.longitude);
  return {
    rideId, status, phase: PHASE[status] ?? 'unknown',
    statusText: str(statusInfo?.text) ?? str(details?.description) ?? str(details?.title),
    priceToman: price !== null && Number.isInteger(price) && price >= 0 ? price : null,
    code: str(r.code, 40),
    serviceKey: str(r.serviceKey, 40) ?? str(r.service, 40),
    driver,
    driverEtaMin: eta !== null && eta >= 0 && eta < 600 ? Math.round(eta) : null,
    arrivalAt: arrival !== null && arrival > 1e12 ? arrival : null,
    origin: olat !== null && olon !== null ? { lat: olat, lon: olon } : null,
    expiresAt: iso(r.requestExpiresAt),
  };
}

export function parseCancelReasons(body: unknown): { reasons: TapsiCancelReason[]; warning: string | null } {
  const b = (body as { data?: unknown } | null)?.data ?? body;
  const x = b as { reasons?: unknown; cancellationWarning?: unknown } | null;
  const reasons: TapsiCancelReason[] = [];
  for (const r of Array.isArray(x?.reasons) ? x!.reasons as Array<Record<string, unknown>> : []) {
    if (typeof r === 'string') { if (REASON_KEY.test(r)) reasons.push({ key: r, text: r }); continue; }
    const key = str(r?.key, 80) ?? str(r?.id, 80) ?? str(r?.type, 80) ?? str(r?.code, 80);
    const text = str(r?.title, 120) ?? str(r?.text, 120) ?? str(r?.description, 120) ?? str(r?.reason, 120);
    if (key && REASON_KEY.test(key) && text) reasons.push({ key, text });
  }
  const w = x?.cancellationWarning as { title?: unknown; description?: unknown; text?: unknown } | string | undefined;
  const warning = typeof w === 'string' ? str(w, 400) : w ? [str(w.title, 200), str(w.description, 400) ?? str(w.text, 400)].filter(Boolean).join(' — ') || null : null;
  return { reasons: reasons.slice(0, 12), warning };
}

export interface TapsiRideClient {
  /** sign-in: START + PROMPT_FOR_PHONE_NUMBER + PROMPT_FOR_SMS_CODE */
  sendCode(phone: string, loginId?: string): Promise<TapsiLoginStep>;
  /** VALIDATE_SMS_CODE, then the code exchange; a captcha answer goes with the same code */
  verify(loginId: string, code: string, captcha?: string): Promise<{ status: 'ok'; session: TapsiSession } | { status: 'captcha'; loginId: string; captcha: string | null } | { status: 'register' }>;
  request(s: TapsiSession, from: Point, to: Point, serviceKey: string, priceStep: number): Promise<TapsiRequestResult>;
  ride(s: TapsiSession, rideId: string): Promise<TapsiRide | null>;
  cancelSearch(s: TapsiSession, batchId: string | null, rideId: string): Promise<void>;
  cancelReasons(s: TapsiSession, rideId: string): Promise<{ reasons: TapsiCancelReason[]; warning: string | null }>;
  cancelRide(s: TapsiSession, rideId: string, reason: string | null): Promise<void>;
  refresh(s: TapsiSession): Promise<TapsiSession>;
}

export class TapsiLoginError extends Error {
  constructor(public readonly reason: 'wrong_code' | 'expired' | 'rate_limited' | 'blocked' | 'unavailable', message?: string) { super(message ?? reason); }
}

const setCookie = (headers: Headers, name: string) => {
  for (const line of typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []) {
    const m = new RegExp(`^${name}=([^;]*)`).exec(line);
    if (m) return m[1];
  }
  return null;
};

export function createTapsiRideClient({ fetch: fetchFn = globalThis.fetch, timeoutMs = 15_000, prices = createTapsiClient({ fetch: fetchFn, timeoutMs }) }: { fetch?: typeof globalThis.fetch; timeoutMs?: number; prices?: TapsiClient } = {}): TapsiRideClient {
  const appHeaders = { 'x-agent': AGENT, origin: REDIRECT, referer: `${REDIRECT}/`, 'user-agent': UA, accept: 'application/json' };
  const authHeaders = { origin: 'https://accounts.tapsi.ir', referer: 'https://accounts.tapsi.ir/', 'user-agent': UA, accept: 'application/json', 'content-type': 'application/json' };
  const call = async (url: string, init: RequestInit): Promise<Response> => {
    try { return await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' }); }
    catch { throw new TapsiError('upstream'); }
  };
  const api = async (s: TapsiSession, method: string, path: string, body?: unknown) => {
    const res = await call(`${API}${path}`, { method, headers: { ...appHeaders, 'x-authorization': s.accessToken, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (res.status === 401 || res.status === 403) throw new TapsiError('unauthorized');
    if (res.status === 429) throw new TapsiError('limited');
    const json = await res.json().catch(() => null) as Record<string, unknown> | null;
    return { status: res.status, json };
  };
  const tapsiMessage = (j: Record<string, unknown> | null) => {
    const m = j?.message ?? (j?.data as { message?: unknown } | undefined)?.message;
    return typeof m === 'string' && m.length < 300 ? m : undefined;
  };
  // One sign-in step. Captcha images are fetched here and handed on as data: URLs (the Mini App's CSP allows no outside images).
  const step = async (body: Record<string, unknown>) => {
    const res = await call(AUTH, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
    if (res.status === 429) throw new TapsiLoginError('rate_limited');
    const j = await res.json().catch(() => null) as Record<string, unknown> | null;
    if (!j) throw new TapsiLoginError('unavailable');
    return j;
  };
  const captchaOf = async (j: Record<string, unknown>) => {
    const url = typeof j.captcha_url === 'string' ? j.captcha_url : null;
    if (!url || !/^https:\/\/[a-z0-9.-]*tapsi(cloud)?\.(ir|cab|com)\//.test(url)) return null;
    try {
      const r = await call(url, { method: 'GET', headers: { 'user-agent': UA, accept: 'image/*' } });
      if (!r.ok) return null;
      const type = (r.headers.get('content-type') ?? 'image/png').split(';')[0];
      if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(type)) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length < 200_000 ? `data:${type};base64,${buf.toString('base64')}` : null;
    } catch { return null; }
  };
  const needsCaptcha = (j: Record<string, unknown>, key: string) => Array.isArray(j.next_step_keys_requiring_captcha) && (j.next_step_keys_requiring_captcha as unknown[]).includes(key);
  const errorKeys = (j: Record<string, unknown>) => (Array.isArray(j.error_keys) ? j.error_keys as unknown[] : []).map(String);

  return {
    async sendCode(phone, loginId) {
      let sid = loginId;
      if (!sid) {
        const a = await step({ client_id: CLIENT_ID, redirect_uri: REDIRECT, scopes: ['PASSENGER'], oidc_state: `besrah${Date.now().toString(36)}`, oidc_response_type: 'CODE', oidc_response_mode: 'QUERY', selected_step_key: 'START' });
        sid = typeof a.session_id === 'string' ? a.session_id : undefined;
        if (!sid) throw new TapsiLoginError('unavailable');
        const b = await step({ session_id: sid, selected_step_key: 'PROMPT_FOR_PHONE_NUMBER' });
        if (errorKeys(b).length) throw new TapsiLoginError('unavailable', errorKeys(b).join(','));
      }
      const c = await step({ session_id: sid, selected_step_key: 'PROMPT_FOR_SMS_CODE', phone_number: phone });
      const errs = errorKeys(c);
      if (errs.some(e => /RATE|LIMIT|TOO_MANY/i.test(e))) throw new TapsiLoginError('rate_limited');
      if (errs.some(e => /BLOCK|BAN/i.test(e))) throw new TapsiLoginError('blocked');
      if (errs.length || c.last_step_succeeded === false) throw new TapsiLoginError('unavailable', errs.join(','));
      const wait = num(c.sms_code_resend_allowed_after_seconds);
      return { status: 'code_sent', loginId: sid, resendAfterS: wait && wait > 0 && wait < 3600 ? wait : 120, captcha: needsCaptcha(c, 'VALIDATE_SMS_CODE') ? await captchaOf(c) : null };
    },
    async verify(loginId, code, captcha) {
      const j = await step({ session_id: loginId, selected_step_key: 'VALIDATE_SMS_CODE', sms_code: code, ...(captcha ? { captcha_code: captcha } : {}) });
      const errs = errorKeys(j);
      if (needsCaptcha(j, 'VALIDATE_SMS_CODE') && (errs.length || !j.redirect_url)) return { status: 'captcha', loginId, captcha: await captchaOf(j) };
      if (errs.some(e => /EXPIRE|SESSION/i.test(e))) throw new TapsiLoginError('expired');
      if (errs.some(e => /RATE|LIMIT|TOO_MANY/i.test(e))) throw new TapsiLoginError('rate_limited');
      if (errs.length) throw new TapsiLoginError('wrong_code', errs.join(','));
      if (j.default_next_step_key === 'REGISTER') return { status: 'register' };
      const redirect = typeof j.redirect_url === 'string' ? j.redirect_url : '';
      let oidc: string | null = null;
      try { oidc = new URL(redirect, REDIRECT).searchParams.get('code'); } catch { oidc = null; }
      if (!oidc) throw new TapsiLoginError('unavailable', 'no code');
      const res = await call(TOKEN, {
        method: 'POST',
        headers: { ...appHeaders, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: oidc, redirect_uri: REDIRECT, client_id: CLIENT_ID, device_info: JSON.stringify({ platform: 'WEBAPP', product: 'PASSENGER' }) }).toString(),
      });
      if (res.status === 429) throw new TapsiLoginError('rate_limited');
      const session = { accessToken: setCookie(res.headers, 'accessToken'), refreshToken: setCookie(res.headers, 'refreshToken') };
      if (!res.ok || !validTapsiSession(session)) throw new TapsiLoginError('unavailable', `token ${res.status}`);
      return { status: 'ok', session };
    },
    async request(s, from, to, serviceKey, priceStep) {
      // A fresh preview gives the token Tapsi ties the request to, and tells whether the service and step are on offer now.
      const pv = await api(s, 'POST', '/v3.1/ride/preview', { origin: flat(from), destinations: [flat(to)], rider: null, needTrunk: false, silentMode: false, waitingTime: 0, gateway: 'CAB', initiatedVia: 'WEB', metadata: { flowType: 'ORIGIN_FIRST', previewType: null } });
      if (pv.status === 400) throw new TapsiError('out_of_area');
      const token = (pv.json?.data as { token?: unknown } | undefined)?.token;
      const parsed = parsePreview(pv.json);
      const service = parsed?.services.find(x => x.key === serviceKey);
      if (pv.status !== 200 || typeof token !== 'string' || !parsed) throw new TapsiError('upstream');
      if (!service?.enabled) throw new TapsiError('out_of_area', 'service_unavailable');
      const steps = service.steps ?? 1;
      if (priceStep >= steps) throw new TapsiError('out_of_area', 'bad_step');
      const r = await api(s, 'POST', '/v3/ride-request/multi-request', { origin: flat(from), destinations: [flat(to)], serviceKeys: [serviceKey], previewToken: token, rider: null, waitingTime: 0, gateway: 'CAB', serviceOptions: { needTrunk: false, silentMode: false }, priceStep });
      if (r.status === 400 || r.status === 406 || r.status === 409 || r.status === 422) throw new TapsiError('out_of_area', tapsiMessage(r.json) ?? 'refused');
      const ride = parseRide({ rideRequest: (r.json?.rideRequest ?? (r.json?.data as { rideRequest?: unknown } | undefined)?.rideRequest) });
      if (r.status !== 200 || !ride) throw new TapsiError('upstream');
      const batch = str(((r.json?.rideRequest ?? (r.json?.data as { rideRequest?: unknown } | undefined)?.rideRequest) as { batchId?: unknown } | undefined)?.batchId, 60);
      return { rideId: ride.rideId, batchId: batch && BATCH_ID.test(batch) ? batch : null, phase: ride.phase, priceToman: ride.priceToman, code: ride.code, statusText: ride.statusText, expiresAt: ride.expiresAt };
    },
    async ride(s, rideId) {
      const r = await api(s, 'GET', `/v2.3/ride/${rideId}`);
      if (r.status === 404 || r.status === 406) return null;
      if (r.status !== 200) throw new TapsiError('upstream');
      return parseRide(r.json);
    },
    async cancelSearch(s, batchId, rideId) {
      if (batchId) {
        const r = await api(s, 'DELETE', `/v3/ride-request/request-batch/${batchId}`);
        if (r.status === 200 || r.status === 204 || r.status === 404) return;
      }
      const r = await api(s, 'DELETE', `/v2.1/ride/request/${rideId}`);
      if (r.status === 200 || r.status === 204 || r.status === 404 || r.status === 406) return;
      throw new TapsiError('upstream', tapsiMessage(r.json));
    },
    async cancelReasons(s, rideId) {
      const r = await api(s, 'GET', `/v3/active-ride/${rideId}/cancelReasons`);
      if (r.status !== 200) throw new TapsiError('upstream');
      return parseCancelReasons(r.json);
    },
    async cancelRide(s, rideId, reason) {
      const r = await api(s, 'DELETE', `/v2/ride/${rideId}`, reason ? { cancellationReason: reason } : {});
      if (r.status === 200 || r.status === 204) return;
      throw new TapsiError('upstream', tapsiMessage(r.json));
    },
    refresh: s => prices.refresh(s),
  };
}

/** Runs `fn` with the person's session; an expired one is refreshed once and the new pair returned for the device to keep. */
async function withSession<T>(c: TapsiRideClient, s: TapsiSession, fn: (s: TapsiSession) => Promise<T>): Promise<{ result: T; session: TapsiSession | null }> {
  try { return { result: await fn(s), session: null }; }
  catch (e) {
    if (!(e instanceof TapsiError) || e.kind !== 'unauthorized') throw e;
    const fresh = await c.refresh(s);
    return { result: await fn(fresh), session: fresh };
  }
}

const PHONE = /^09\d{9}$/;

export interface TapsiPickupEta { etaAt: number; etaMin: number; source: 'tapsi_live' | 'tapsi_ride_time' | 'tapsi_ride' }
/**
 * The driver's arrival at the pickup as Tapsi's own app shows it: the socket's PICKUP time while it is fresh, else the
 * ride's clock time, else the polled minutes (the last is what Besrah showed before; it can be the wrong figure).
 */
export function pickupEta(ride: TapsiRide, live: TapsiLive | null, now = Date.now()): TapsiPickupEta | null {
  if (ride.phase !== 'accepted') return null;
  const mins = (at: number) => Math.max(0, Math.ceil((at - now) / 60_000));
  if (live?.etaType === 'PICKUP' && live.etaAt !== null && now - live.at < 90_000) return { etaAt: live.etaAt, etaMin: mins(live.etaAt), source: 'tapsi_live' };
  if (ride.arrivalAt !== null && ride.arrivalAt > now - 60_000 && ride.arrivalAt < now + 3 * 3600_000) return { etaAt: ride.arrivalAt, etaMin: mins(ride.arrivalAt), source: 'tapsi_ride_time' };
  if (ride.driverEtaMin !== null) return { etaAt: now + ride.driverEtaMin * 60_000, etaMin: ride.driverEtaMin, source: 'tapsi_ride' };
  return null;
}

export function registerTapsiRide(app: FastifyInstance, opts: { client?: TapsiRideClient | null; limiterClock?: () => number; live?: TapsiLiveFeed | null; now?: () => number } = {}) {
  const client = opts.client !== undefined ? opts.client : createTapsiRideClient();
  // The live feed follows a ride only while a driver has it (see tapsi-live.ts); tests pass null.
  const live = opts.live !== undefined ? opts.live : opts.client === undefined ? createTapsiLiveFeed() : null;
  const clockNow = opts.now ?? Date.now;
  if (live) app.addHook('onClose', async () => live.close());
  const clock = opts.limiterClock ?? Date.now;
  const otpLimit = createWindowLimiter(4, 10 * 60_000, clock), verifyLimit = createWindowLimiter(10, 10 * 60_000, clock);
  const requestLimit = createWindowLimiter(6, 10 * 60_000, clock), statusLimit = createWindowLimiter(60, 60_000, clock), cancelLimit = createWindowLimiter(12, 60_000, clock);

  const head = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof TapsiLoginError) {
      if (e.reason === 'rate_limited') return reply.code(429).header('Retry-After', '120').send({ error: 'rate_limited' });
      if (e.reason === 'wrong_code') return reply.code(422).send({ error: 'wrong_code' });
      if (e.reason === 'expired') return reply.code(410).send({ error: 'login_expired' });
      if (e.reason === 'blocked') return reply.code(403).send({ error: 'blocked' });
      return reply.code(503).send({ error: 'unavailable' });
    }
    const kind = e instanceof TapsiError ? e.kind : 'upstream';
    if (kind === 'unauthorized') return reply.code(401).send({ error: 'unauthorized' });
    if (kind === 'limited') return reply.code(429).header('Retry-After', '20').send({ error: 'rate_limited' });
    if (kind === 'out_of_area') {
      const m = (e as Error).message;
      return reply.code(422).send({ error: m === 'service_unavailable' || m === 'bad_step' ? m : 'refused', ...(m && m !== 'out_of_area' && m !== 'service_unavailable' && m !== 'bad_step' && m !== 'refused' ? { message: m } : {}) });
    }
    return reply.code(503).send({ error: 'upstream' });
  };
  const session = (b: { session?: unknown } | null) => (validTapsiSession(b?.session) ? b!.session as TapsiSession : null);
  const withNew = <T extends object>(r: { result: T; session: TapsiSession | null }) => ({ schemaVersion: 1, ...r.result, ...(r.session ? { session: r.session } : {}) });

  app.post('/app/api/tapsi/otp', { bodyLimit: 1024 }, async (req, reply) => {
    head(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { phone?: unknown; loginId?: unknown } | null;
    const phone = typeof b?.phone === 'string' ? b.phone.trim() : '';
    if (!PHONE.test(phone)) return reply.code(400).send({ error: 'bad_phone' });
    if (b?.loginId !== undefined && (typeof b.loginId !== 'string' || !LOGIN_ID.test(b.loginId))) return reply.code(400).send({ error: 'bad_login' });
    if (!otpLimit.allow(clientKey(req)) || !otpLimit.allow(`phone:${phone}`)) return reply.code(429).header('Retry-After', '120').send({ error: 'rate_limited' });
    try { return { schemaVersion: 1, ...(await client.sendCode(phone, b?.loginId as string | undefined)) }; }
    catch (e) { return fail(reply, e); }
  });

  app.post('/app/api/tapsi/verify', { bodyLimit: 2048 }, async (req, reply) => {
    head(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { loginId?: unknown; code?: unknown; captcha?: unknown } | null;
    if (typeof b?.loginId !== 'string' || !LOGIN_ID.test(b.loginId)) return reply.code(400).send({ error: 'bad_login' });
    if (typeof b.code !== 'string' || !/^\d{4,6}$/.test(b.code)) return reply.code(400).send({ error: 'bad_code' });
    if (b.captcha !== undefined && (typeof b.captcha !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(b.captcha))) return reply.code(400).send({ error: 'bad_captcha' });
    if (!verifyLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '120').send({ error: 'rate_limited' });
    try {
      const r = await client.verify(b.loginId, b.code, b.captcha as string | undefined);
      if (r.status === 'register') return reply.code(409).send({ error: 'not_registered' });
      return { schemaVersion: 1, ...r };
    } catch (e) { return fail(reply, e); }
  });

  app.post('/app/api/tapsi/request', { bodyLimit: 8192 }, async (req, reply) => {
    head(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; from?: unknown; to?: unknown; service?: unknown; priceStep?: unknown } | null;
    const s = session(b);
    if (!s) return reply.code(400).send({ error: 'bad_session' });
    if (!validPoint(b?.from) || !validPoint(b?.to)) return reply.code(400).send({ error: 'bad_points' });
    if (typeof b?.service !== 'string' || !SERVICE_KEY.test(b.service)) return reply.code(400).send({ error: 'bad_service' });
    const step = b.priceStep === undefined ? 0 : b.priceStep;
    if (!Number.isInteger(step) || (step as number) < 0 || (step as number) > 10) return reply.code(400).send({ error: 'bad_step' });
    if (!requestLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited' });
    try { return withNew(await withSession(client, s, x => client.request(x, b.from as Point, b.to as Point, b.service as string, step as number))); }
    catch (e) { return fail(reply, e); }
  });

  app.post('/app/api/tapsi/ride/status', { bodyLimit: 4096 }, async (req, reply) => {
    head(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; rideId?: unknown } | null;
    const s = session(b);
    if (!s) return reply.code(400).send({ error: 'bad_session' });
    if (typeof b?.rideId !== 'string' || !RIDE_ID.test(b.rideId)) return reply.code(400).send({ error: 'bad_ride' });
    if (!statusLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '5').send({ error: 'rate_limited' });
    try {
      const r = await withSession(client, s, x => client.ride(x, b.rideId as string));
      const ride = r.result;
      if (!ride) { live?.stop(b.rideId); return withNew({ result: { ride: null, phase: 'none' }, session: r.session }); }
      // While a driver has the ride: Tapsi's live position and arrival time (the socket), else the ride's own figures.
      const following = ride.phase === 'accepted' || ride.phase === 'arrived' || ride.phase === 'boarded';
      const pos = following && live ? live.follow(ride.rideId, (r.session ?? s).accessToken) : null;
      if (!following) live?.stop(ride.rideId);
      const t = clockNow();
      const fresh = pos && t - pos.at < 90_000 ? pos : null;
      const driver = ride.driver && fresh ? { ...ride.driver, lat: fresh.lat, lon: fresh.lon, bearing: fresh.bearing ?? ride.driver.bearing } : ride.driver;
      return withNew({ result: { ride: { ...ride, driver, pickupEta: pickupEta(ride, fresh, t), positionAt: fresh ? new Date(fresh.at).toISOString() : null } }, session: r.session });
    } catch (e) { return fail(reply, e); }
  });

  app.post('/app/api/tapsi/ride/cancel-reasons', { bodyLimit: 4096 }, async (req, reply) => {
    head(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; rideId?: unknown } | null;
    const s = session(b);
    if (!s) return reply.code(400).send({ error: 'bad_session' });
    if (typeof b?.rideId !== 'string' || !RIDE_ID.test(b.rideId)) return reply.code(400).send({ error: 'bad_ride' });
    if (!cancelLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    try { return withNew(await withSession(client, s, x => client.cancelReasons(x, b.rideId as string))); }
    catch (e) { return fail(reply, e); }
  });

  // phase 'searching': the request is withdrawn (free); otherwise the accepted ride is cancelled with the chosen reason.
  app.post('/app/api/tapsi/ride/cancel', { bodyLimit: 4096 }, async (req, reply) => {
    head(reply);
    if (!client) return reply.code(503).send({ error: 'not_configured' });
    const b = req.body as { session?: unknown; rideId?: unknown; batchId?: unknown; phase?: unknown; reason?: unknown } | null;
    const s = session(b);
    if (!s) return reply.code(400).send({ error: 'bad_session' });
    if (typeof b?.rideId !== 'string' || !RIDE_ID.test(b.rideId)) return reply.code(400).send({ error: 'bad_ride' });
    if (b.batchId !== undefined && b.batchId !== null && (typeof b.batchId !== 'string' || !BATCH_ID.test(b.batchId))) return reply.code(400).send({ error: 'bad_batch' });
    if (b.phase !== 'searching' && b.phase !== 'accepted' && b.phase !== 'arrived') return reply.code(400).send({ error: 'bad_phase' });
    if (b.reason !== undefined && b.reason !== null && (typeof b.reason !== 'string' || !REASON_KEY.test(b.reason))) return reply.code(400).send({ error: 'bad_reason' });
    if (!cancelLimit.allow(clientKey(req))) return reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' });
    try {
      const r = await withSession(client, s, async x => {
        if (b.phase === 'searching') await client.cancelSearch(x, (b.batchId as string | null | undefined) ?? null, b.rideId as string);
        else await client.cancelRide(x, b.rideId as string, (b.reason as string | null | undefined) ?? null);
        return { status: 'cancelled' as const };
      });
      return withNew(r);
    } catch (e) { return fail(reply, e); }
  });
}
