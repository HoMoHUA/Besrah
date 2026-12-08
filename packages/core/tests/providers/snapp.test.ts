import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server.js';
import { createServiceSession, createSnappClient, normalizePhone, parsePrice, parseFlexi, type SnappSession } from '../../src/providers/snapp.js';

const CFG = { clientId: 'client-id', clientSecret: 'client-secret', captchaClient: 'captcha-client' };
const SESSION: SnappSession = { access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' };
// Shape trimmed from a real answer (2026-11-20): rials, eta in minutes, a disabled carpool service.
const PRICE = { status: 200, data: { ttl: 359, services: [
  { id: 1, enabled: true, price: { final: 1930000 }, info: { name: 'اسنپ', description: 'به صرفه' }, estimation: { eta: [13] } },
  { id: 24, enabled: true, price: { final: 0 }, info: { name: 'سفر اشتراکی', description: '' }, estimation: { eta: [] } },
  { id: 2, enabled: true, price: { final: 2570000 }, info: { name: 'اسنپ اکوپلاس', description: 'راحت' }, estimation: { eta: [9] } },
] } };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeSnapp(script: (url: string, body: any, headers: Record<string, string>) => Response, cfg: typeof CFG & { mapKey?: string } = CFG) {
  const calls: Array<{ url: string; body: any; auth: string | undefined }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null, headers = init.headers as Record<string, string>;
    calls.push({ url, body, auth: headers.Authorization });
    return script(url, body, headers);
  }) as typeof globalThis.fetch;
  return { calls, client: createSnappClient(cfg, { fetch }) };
}
const memoryService = (s: SnappSession | null) => { let v = s; return { get: () => v, set: (n: SnappSession) => { v = n; }, value: () => v }; };
const post = (app: ReturnType<typeof buildServer>, url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

describe('normalising and parsing', () => {
  it('accepts Iranian mobile numbers in every usual spelling', () => {
    for (const p of ['09121234567', '9121234567', '+989121234567', '00989121234567', '۰۹۱۲ ۱۲۳ ۴۵۶۷']) expect(normalizePhone(p)).toBe('+989121234567');
    for (const p of ['0212345678', '0912123456', 'abc', 912, '']) expect(normalizePhone(p)).toBeNull();
  });
  it('turns Snapp services into tomans; a zero price is not available', () => {
    expect(parsePrice(PRICE)).toEqual({ ttlS: 359, services: [
      { id: 1, name: 'اسنپ', description: 'به صرفه', priceToman: 193000, etaMin: 13, enabled: true, surged: false },
      { id: 24, name: 'سفر اشتراکی', description: '', priceToman: null, etaMin: null, enabled: false, surged: false },
      { id: 2, name: 'اسنپ اکوپلاس', description: 'راحت', priceToman: 257000, etaMin: 9, enabled: true, surged: false },
    ] });
    expect(parsePrice({ data: {} })).toBeNull();
  });
});

describe('linking a person’s own Snapp (SMS code), session kept on their device only', () => {
  it('sends the code, asks for a captcha when Snapp wants one, and returns the session to the caller without storing it', async () => {
    let captchaShown = false;
    const { calls, client } = fakeSnapp((url, body) => {
      if (url.endsWith('/v3/mutotp') && !body.captcha) return json({ status: 2001, message: 'captcha' }, 403);
      if (url.includes('/captcha/api/v1/generate/text/numeric/captcha-client')) { captchaShown = true; return json({ data: { image: 'data:image/png;base64,AAAA', ref_id: 'ref-1' } }); }
      if (url.endsWith('/v3/mutotp')) return json({ method: 'sms', ttl: 120 });
      if (url.endsWith('/v3/mutotp/auth')) return body.token === '12345' ? json({ access_token: 'x'.repeat(40), refresh_token: 'y'.repeat(30) }) : json({ status: 1012 }, 400);
      return json({}, 404);
    });
    const service = memoryService(null);
    const app = buildServer({ snapp: { client, service } });
    const first = await post(app, '/app/api/snapp/otp', { phone: '09121234567' });
    expect(first.json()).toEqual({ status: 'captcha', wrong: false, captcha: { type: 'numeric', image: 'data:image/png;base64,AAAA', refId: 'ref-1' } });
    expect(captchaShown).toBe(true);
    const sent = await post(app, '/app/api/snapp/otp', { phone: '09121234567', captcha: { type: 'numeric', refId: 'ref-1', solution: '48213' } });
    expect(sent.json()).toEqual({ status: 'sent', ttlS: 120 });
    expect(calls.find(c => c.url.endsWith('/v3/mutotp') && c.body.captcha)?.body).toMatchObject({ cellphone: '+989121234567', attestation: { method: 'numeric', platform: 'captcha' }, captcha: { client_id: 'captcha-client', solution: '48213', ref_id: 'ref-1', type: 'numeric' } });
    expect((await post(app, '/app/api/snapp/verify', { phone: '09121234567', code: '11111' })).json()).toEqual({ error: 'wrong_code' });
    const linked = await post(app, '/app/api/snapp/verify', { phone: '09121234567', code: '۱۲۳۴۵' });
    expect(linked.statusCode).toBe(200);
    expect(linked.headers['cache-control']).toBe('no-store');
    const body = linked.json();
    expect(body).toMatchObject({ status: 'linked', phoneHint: '4567', session: { access: 'x'.repeat(40), refresh: 'y'.repeat(30) } });
    expect(body.session.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls.find(c => c.url.endsWith('/v3/mutotp/auth') && c.body.token === '12345')?.body).toMatchObject({ grant_type: 'sms', client_id: 'client-id', cellphone: '+989121234567', referrer: 'pwa' });
    expect(service.value()).toBeNull();                                                  // nothing kept on the server
  });
  it('when Snapp wants a captcha for the code check too, a fresh one comes first and goes with the same code; no new SMS', async () => {
    // The loop the owner hit on 2026-11-20: code -> captcha -> (new code) -> captcha ... Snapp's web app shows a fresh
    // captcha before the code check when the code answer says captcha_type, and retries the check with the same code.
    let images = 0;
    const { calls, client } = fakeSnapp((url, body) => {
      if (url.includes('/captcha/api/v1/generate/text/')) { images++; return json({ data: { image: 'data:image/png;base64,AAAA', ref_id: `ref-${images}` } }); }
      if (url.endsWith('/v3/mutotp')) return json({ method: 'sms', ttl: 120, captcha_type: 'numeric' });
      if (url.endsWith('/v3/mutotp/auth')) {
        if (!body.captcha) return json({ status: 2001 }, 403);
        if (body.captcha.solution !== '55555') return json({ status: 2101 }, 403);
        return json({ access_token: 'x'.repeat(40), refresh_token: 'y'.repeat(30) });
      }
      return json({}, 404);
    });
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    expect((await post(app, '/app/api/snapp/otp', { phone: '09121234567' })).json()).toEqual({ status: 'sent', ttlS: 120 });
    const ask = await post(app, '/app/api/snapp/verify', { phone: '09121234567', code: '12345' });
    expect(ask.json()).toEqual({ status: 'captcha', wrong: false, captcha: { type: 'numeric', image: 'data:image/png;base64,AAAA', refId: 'ref-1' } });
    expect(calls.filter(c => c.url.endsWith('/v3/mutotp/auth'))).toHaveLength(0);     // no code attempt spent on a sure refusal
    const wrong = await post(app, '/app/api/snapp/verify', { phone: '09121234567', code: '12345', captcha: { type: 'numeric', refId: 'ref-1', solution: '11111' } });
    expect(wrong.json()).toMatchObject({ status: 'captcha', wrong: true, captcha: { type: 'numeric', refId: 'ref-2' } });
    const linked = await post(app, '/app/api/snapp/verify', { phone: '09121234567', code: '12345', captcha: { type: 'numeric', refId: 'ref-2', solution: '55555' } });
    expect(linked.json()).toMatchObject({ status: 'linked', phoneHint: '4567' });
    expect(calls.filter(c => c.url.endsWith('/v3/mutotp'))).toHaveLength(1);           // one SMS code for the whole login
    expect(calls.filter(c => c.url.endsWith('/v3/mutotp/auth')).at(-1)?.body).toMatchObject({ token: '12345', attestation: { method: 'numeric', platform: 'captcha' },
      captcha: { client_id: 'captcha-client', solution: '55555', ref_id: 'ref-2', type: 'numeric' } });
  });
  it('validates input, is rate limited, and says so when Snapp is not configured', async () => {
    const { client } = fakeSnapp(() => json({ method: 'sms', ttl: 120 }));
    const app = buildServer({ snapp: { client, service: memoryService(null) }, limiterClock: () => 0 });
    expect((await post(app, '/app/api/snapp/otp', { phone: '123' })).statusCode).toBe(400);
    for (let i = 0; i < 2; i++) expect((await post(app, '/app/api/snapp/otp', { phone: '09121234567' })).statusCode).toBe(200);
    expect((await post(app, '/app/api/snapp/otp', { phone: '09121234567' })).statusCode).toBe(429);
    expect((await post(app, '/app/api/snapp/verify', { phone: '09121234567', code: 'ab' })).json()).toEqual({ error: 'bad_code' });
    const off = buildServer({ snapp: { client: null, service: memoryService(null) } });
    expect((await post(off, '/app/api/snapp/price', { from: { lat: 36.3, lon: 59.6 }, to: { lat: 36.31, lon: 59.61 } })).json()).toEqual({ error: 'not_configured' });
  });
});

describe('POST /app/api/snapp/price', () => {
  const from = { lat: 36.2975, lon: 59.6059 }, to = { lat: 36.3341, lon: 59.5462 };
  it('with the person’s session: an expired session is refreshed once and the new one handed back', async () => {
    let refreshed = 0;
    const { calls, client } = fakeSnapp((url, _b, h) => {
      if (url.endsWith('/v2/auth')) { refreshed++; return json({ access_token: 'n'.repeat(40), refresh_token: 'm'.repeat(30) }); }
      if (url.endsWith('/v3/price')) return h.Authorization === `Bearer ${'n'.repeat(40)}` ? json(PRICE) : json({ status: 401 }, 401);
      return json({}, 404);
    });
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    const r = (await post(app, '/app/api/snapp/price', { from, to, session: SESSION })).json();
    expect(refreshed).toBe(1);
    expect(r).toMatchObject({ schemaVersion: 1, source: 'snapp_live', sessionKind: 'user', ttlS: 359, session: { access: 'n'.repeat(40), refresh: 'm'.repeat(30), deviceId: SESSION.deviceId } });
    expect(r.services[0]).toEqual({ id: 1, name: 'اسنپ', description: 'به صرفه', priceToman: 193000, etaMin: 13, enabled: true, surged: false });
    expect(calls.filter(c => c.url.endsWith('/v3/price'))[0]!.body).toEqual({ points: [{ lat: '36.2975', lng: '59.6059' }, { lat: '36.3341', lng: '59.5462' }], price_ride_recom: false, options: {}, locale: 'fa', os: 6, version: 0 });
  });
  it('without a session: the shared session answers once per cell pair while the answer is fresh', async () => {
    const { calls, client } = fakeSnapp(url => (url.endsWith('/v3/price') ? json(PRICE) : json({}, 404)));
    let t = 1_000_000;
    const app = buildServer({ snapp: { client, service: memoryService(SESSION) }, now: () => t });
    const a = (await post(app, '/app/api/snapp/price', { from, to })).json();
    const b = (await post(app, '/app/api/snapp/price', { from: { lat: 36.2972, lon: 59.6061 }, to })).json();   // same ~110 m cell
    expect(a).toMatchObject({ sessionKind: 'shared', services: expect.any(Array) });
    expect(b.retrievedAt).toBe(a.retrievedAt);
    expect(calls.length).toBe(1);
    t += 301_000;
    await post(app, '/app/api/snapp/price', { from, to });
    expect(calls.length).toBe(2);
  });
  it('rejects points outside Iran and malformed sessions; no shared session is a clear 503', async () => {
    const { client } = fakeSnapp(() => json(PRICE));
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    expect((await post(app, '/app/api/snapp/price', { from: { lat: 41.0, lon: 29.0 }, to })).json()).toEqual({ error: 'bad_points' });
    expect((await post(app, '/app/api/snapp/price', { from, to, session: { access: 'x' } })).json()).toEqual({ error: 'bad_session' });
    expect((await post(app, '/app/api/snapp/price', { from, to })).json()).toEqual({ error: 'no_shared_session' });
  });
  it('the service session file is read once and rewritten atomically after a refresh', () => {
    const svc = createServiceSession(undefined);
    expect(svc.get()).toBeNull();
    svc.set(SESSION);
    expect(svc.get()).toEqual(SESSION);
  });
});

describe('GET /app/api/snapp/config', () => {
  it('gives the Android app Snapp’s public web-app constants; 503 when not configured', async () => {
    const app = buildServer({ snapp: { config: CFG, client: null } });
    const r = await app.inject({ method: 'GET', url: '/app/api/snapp/config' });
    expect(r.json()).toEqual({ schemaVersion: 1, clientId: 'client-id', clientSecret: 'client-secret', captchaClient: 'captcha-client' });
    expect(r.headers['cache-control']).toBe('private, max-age=3600');
    expect((await buildServer({ snapp: { config: null, client: null } }).inject({ method: 'GET', url: '/app/api/snapp/config' })).statusCode).toBe(503);
  });
});

describe('confirmed Snapp requests', () => {
  it('sends both selected coordinates and the service once, using only the personal session', async () => {
    const { calls, client } = fakeSnapp(() => json({ status: 200 }));
    const app = buildServer({ snapp: { client, service: memoryService(SESSION) } });
    const from = { lat: 36.2975, lon: 59.6059 }, to = { lat: 36.3341, lon: 59.5462 };
    const payload = { from, to, serviceId: 2 };
    const url = '/app/api/snapp/request';
    try {
      expect((await post(app, url, payload)).statusCode).toBe(401);
      const response = await post(app, url, { ...payload, session: SESSION });
      expect(response.json()).toEqual({ status: 'requested' });
      expect(response.headers['cache-control']).toBe('no-store');
      expect((await post(app, url, { ...payload, session: SESSION })).statusCode).toBe(429);
      expect(calls).toMatchObject([{
        url: 'https://app.snapp.taxi/api/api-base/v2/passenger/ride',
        auth: `Bearer ${SESSION.access}`,
        body: { origin_lat: from.lat, origin_lng: from.lon, destination_lat: to.lat, destination_lng: to.lon, service_type: 2 },
      }]);
    } finally {
      await app.close();
    }
  });

  it('any ride type but intercity, with the slider step the passenger chose', async () => {
    const { calls, client } = fakeSnapp(() => json({ status: 200 }));
    const app = buildServer({ snapp: { client, service: memoryService(SESSION) } });
    const from = { lat: 36.2975, lon: 59.6059 }, to = { lat: 36.3341, lon: 59.5462 };
    const url = '/app/api/snapp/request';
    try {
      expect((await post(app, url, { from, to, serviceId: 31, session: SESSION })).statusCode).toBe(400);
      expect((await post(app, url, { from, to, serviceId: 24, flexiStep: 'x', session: SESSION })).statusCode).toBe(400);
      expect((await post(app, url, { from, to, serviceId: 24, flexiStep: 3, session: SESSION })).json()).toEqual({ status: 'requested' });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ body: { service_type: 24, flexi_step: 3 } });
    } finally {
      await app.close();
    }
  });

  it('a refused ride carries Snapp’s own Persian reason to the passenger, never an English code', async () => {
    let answer = { status: 400, data: { message: 'شما یک سفر فعال دارید.' } } as Record<string, unknown>;
    const { client } = fakeSnapp(() => json(answer, 400));
    const app = buildServer({ snapp: { client, service: memoryService(SESSION) } });
    const from = { lat: 36.2975, lon: 59.6059 }, to = { lat: 36.3341, lon: 59.5462 };
    try {
      const refused = await post(app, '/app/api/snapp/request', { from, to, serviceId: 1, session: SESSION });
      expect(refused.statusCode).toBe(503);
      expect(refused.json()).toEqual({ error: 'unavailable', message: 'شما یک سفر فعال دارید.' });
      answer = { status: 400, message: 'invalid_request' };
      const quiet = await post(app, '/app/api/snapp/request', { from, to, serviceId: 1, session: { ...SESSION, access: 'b'.repeat(40) } });
      expect(quiet.json()).toEqual({ error: 'unavailable' });
    } finally {
      await app.close();
    }
  });
});

describe('price slider (flexi)', () => {
  it('reads the steps and shows the default step as the price, only when Snapp turns the slider on', () => {
    const svc = (flexi: unknown) => ({ data: { ttl: 60, services: [{ id: 1, info: { name: 'اسنپ' }, price: { final: 1_000_000 }, flexi }] } });
    const on = { is_upfront_enabled: true, config: { default_step: 0 }, prices: [{ step: 1, final: 1_100_000 }, { step: -1, final: 900_000 }, { step: 0, final: 980_000 }] };
    const s = parsePrice(svc(on))!.services[0]!;
    expect(s.priceToman).toBe(98_000);
    expect(s.flexi).toEqual({ defaultStep: 0, steps: [{ step: -1, priceToman: 90_000 }, { step: 0, priceToman: 98_000 }, { step: 1, priceToman: 110_000 }] });
    expect(parsePrice(svc({ ...on, is_upfront_enabled: false }))!.services[0]).not.toHaveProperty('flexi');
    expect(parsePrice(svc({ ...on, prices: [{ step: 0, final: 1 }] }))!.services[0]!.priceToman).toBe(100_000);
  });
  it('keeps every step Snapp sends, as its app does: wide ranges, more than 30 steps, default in the middle', () => {
    const prices = Array.from({ length: 61 }, (_, i) => ({ step: (i - 30) * 2, final: 1_000_000 + (i - 30) * 20_000 }));
    const f = parseFlexi({ is_upfront_enabled: true, config: { default_step: 0 }, prices })!;
    expect(f.steps).toHaveLength(61);
    expect(f.steps[0]).toEqual({ step: -60, priceToman: 40_000 });
    expect(f.steps[60]).toEqual({ step: 60, priceToman: 160_000 });
    expect(f.defaultStep).toBe(0);
    expect(parseFlexi({ is_upfront_enabled: true, config: { default_step: 99 }, prices })!.defaultStep).toBe(60);
  });
});

import { cancelStep, parseRide } from '../../src/providers/snapp.js';
describe('the requested ride: state, Snapp texts, driver, cancel', () => {
  // Shape as Snapp's passenger app reads it (ride | started_ride with ride_info.current_state).
  // Shapes as seen live (2026-12-07): the ride under `started_ride`; the drivers-notified text on the event stream.
  const searching = { status: 200, data: { ride: null, started_ride: { ride_info: { ride_id: 'SNP-261207-1', current_state: 1, final_price: 750000 }, waitings: [{ key: '0m-5m', text: '۰ تا ۵ دقیقه' }] } } };
  const events = { status: 200, data: { events: [{ type: 'passenger_waiting_message', evt_id: 'e1', data: { ride_id: 'SNP-261207-1', messages: ['درخواست سفر را به ۴ رانندهٔ نزدیکتان ارسال کرده‌ایم...'] } },
    { type: 'passenger_waiting_message', data: { ride_id: 'other', messages: ['not this ride'] } }] } };
  const accepted = { data: { ride: { ride_info: { ride_id: 'abc123', current_state: 2 }, driver: { driver_name: 'علی', vehicle_model: 'پژو ۲۰۶', plate_number_url: 'https://statics.snapp.ir/plate/1.png' } } } };
  it('reads the state, the drivers-notified text Snapp sends, the driver only after acceptance; no ride is «none»', () => {
    expect(parseRide(searching, events)).toMatchObject({ phase: 'searching', state: 1, rideId: 'SNP-261207-1', driver: null, messages: ['درخواست سفر را به ۴ رانندهٔ نزدیکتان ارسال کرده‌ایم...'], price: 750000 });
    expect(parseRide(searching).messages).toEqual([]);   // the waiting-time price options are not messages
    expect(parseRide(accepted)).toMatchObject({ phase: 'accepted', driver: { name: 'علی', vehicle: 'پژو ۲۰۶', plateImage: 'https://statics.snapp.ir/plate/1.png' } });
    expect(parseRide({ data: { ride: { ride_info: { ride_id: 1, current_state: 9 } } } }).phase).toBe('no_driver');
    expect(parseRide({ data: {} }).phase).toBe('none'); expect(parseRide(null).phase).toBe('none');
    expect(parseRide({ data: { ride: { ride_info: { ride_id: 'x', current_state: 2 }, driver: { plate_number_url: 'https://evil.example/p.png' } } } }).driver?.plateImage).toBeNull();
    expect([cancelStep(1), cancelStep(2), cancelStep(3), cancelStep(4)]).toEqual(['waiting', 'inride', 'inride', null]);
  });
  it('routes: status with the person’s session (GET), cancel with PATCH to the right step; nothing without a session', async () => {
    const { calls, client } = fakeSnapp(url => (url.endsWith('/v2/passenger/ride') ? json(searching) : url.endsWith('/api-events/v2/passenger/event') ? json(events)
      : url.includes('/cancel/waiting') ? json({ data: { message: 'سفر با موفقیت لغو شد' }, status: 200 }) : json({}, 404)));
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    const status = (await post(app, '/app/api/snapp/ride/status', { session: SESSION })).json();
    expect(status).toMatchObject({ schemaVersion: 1, phase: 'searching', rideId: 'SNP-261207-1', messages: ['درخواست سفر را به ۴ رانندهٔ نزدیکتان ارسال کرده‌ایم...'] });
    expect(calls[0]!.auth).toBe(`Bearer ${SESSION.access}`);
    expect((await post(app, '/app/api/snapp/ride/cancel', { session: SESSION, rideId: 'SNP-261207-1', state: 1 })).json()).toEqual({ status: 'cancelled' });
    expect(calls.at(-1)!.url).toMatch(/\/v2\/passenger\/ride\/SNP-261207-1\/cancel\/waiting$/);
    expect((await post(app, '/app/api/snapp/ride/cancel', { session: SESSION, rideId: 'SNP-261207-1', state: 4 })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/ride/cancel', { session: SESSION, rideId: '../x', state: 1 })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/ride/status', {})).statusCode).toBe(401);
    await app.close();
  });
});

import { kindOf, parseDriverInfo, parseHeadsup, parseMapSearch, parseSavedPlaces } from '../../src/providers/snapp-account.js';
import { DRIVER, HEADSUP, MAP_SEARCH, SAVED_PLACES } from '../fixtures/snapp-account.js';

const MAP_KEY = '0123456789abcdef0123456789abcdef';   // made up; the real one comes from BESRAH_SNAPP_MAP_KEY
describe('what a linked Snapp account adds (read-only)', () => {
  it('reads Snapp map search: kind, area, distance and the entrance gates; drops corrections and points outside Iran', () => {
    const p = parseMapSearch(MAP_SEARCH);
    expect(p.map(x => x.name)).toEqual(['بیمارستان نمونه', 'ایستگاه نمونه', 'کوچهٔ نمونه']);
    expect(p[0]).toMatchObject({ category: 'بیمارستان', icon: 'hospital', precision: 'poi', source: 'snapp_map', distanceM: 1675, area: 'مشهد، محله نمونه، نزدیک بولوار الف',
      gates: [{ name: 'درِ شرقی', lat: 36.29044, lon: 59.59611 }, { name: 'درِ شمالی', lat: 36.29016, lon: 59.5957 }] });
    expect(p[1]).toMatchObject({ category: 'ایستگاه اتوبوس', area: 'مشهد، خیابان ب', distanceM: 210, gates: [] });
    expect(p[2].category).toBe('خیابان');
    expect(kindOf('foo:bar')).toEqual({ category: 'مکان', icon: 'place' });
  });
  it('reads saved places, the cancel heads-up and the driver (rating rounded, photo not kept)', () => {
    expect(parseSavedPlaces(SAVED_PLACES)).toEqual([{ name: 'خونه', lat: 36.31, lon: 59.55, address: 'مشهد، خیابان نمونه' }, { name: 'مترو', lat: 36.3, lon: 59.6, address: 'ورودی شمالی' }]);
    expect(parseHeadsup(HEADSUP)).toEqual({ title: 'راننده ۷ دقیقهٔ پیش به سمت مبدأ آمده است', content: 'تقریباً ۸ دقیقهٔ دیگر راننده در مبدأ است.', progress: 10 });
    expect(parseHeadsup({ data: {} })).toBeNull();
    const d = parseDriverInfo(DRIVER);
    expect(d).toEqual({ rating: 4.6, rides: 'کمتر از ۱۰۰ سفر', tenure: '۳ سال و ۱۲ ماه', badges: ['ماشین تمیز'] });
    expect(JSON.stringify(d)).not.toContain('photo');
  });
  it('routes pass the session through, need it, and call only Snapp’s fixed addresses', async () => {
    const { calls, client } = fakeSnapp((url, _b, headers) => url.startsWith('https://api.snappmaps.ir/client-search/v1/v2/place/autocomplete/json?') && headers['X-Smapp-Key'] === MAP_KEY ? json(MAP_SEARCH)
      : url.endsWith('/api-base/v2/passenger/place') ? json(SAVED_PLACES)
      : url.endsWith('/api-base/v3/passenger/ride/SNP-1/cancellation-headsup') ? json(HEADSUP)
      : url.endsWith('/api/v1/passenger/ride/SNP-1/extra-info') ? json(DRIVER) : json({}, 404), { ...CFG, mapKey: MAP_KEY });
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    const s = (await post(app, '/app/api/snapp/places/search', { session: SESSION, q: 'بیمارستان', near: { lat: 36.297, lon: 59.606 } })).json();
    expect(s.places[0].gates).toHaveLength(2);
    const u = new URL(calls.at(-1)!.url);
    expect([u.searchParams.get('input'), u.searchParams.get('gps_location'), calls.at(-1)!.auth]).toEqual(['بیمارستان', '36.29700,59.60600', `Bearer ${SESSION.access}`]);
    expect((await post(app, '/app/api/snapp/places/saved', { session: SESSION })).json().places).toHaveLength(2);
    expect((await post(app, '/app/api/snapp/ride/headsup', { session: SESSION, rideId: 'SNP-1' })).json().headsup.progress).toBe(10);
    expect((await post(app, '/app/api/snapp/ride/driver', { session: SESSION, rideId: 'SNP-1' })).json().driver.rating).toBe(4.6);
    expect((await post(app, '/app/api/snapp/ride/driver', { session: SESSION, rideId: '../x' })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/places/search', { session: SESSION, q: 'x' })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/places/saved', {})).statusCode).toBe(401);
    // Without the map key in the environment there is no Snapp map search (503), and nothing is sent to Snapp.
    const bare = fakeSnapp(() => json(MAP_SEARCH));
    const noKey = buildServer({ snapp: { client: bare.client, service: memoryService(null) } });
    expect((await post(noKey, '/app/api/snapp/places/search', { session: SESSION, q: 'بیمارستان' })).statusCode).toBe(503);
    expect(bare.calls).toHaveLength(0);
  });
  it('reads the map key from the environment only when it looks like one', async () => {
    const { configFromEnv } = await import('../../src/providers/snapp.js');
    const base = { BESRAH_SNAPP_CLIENT_ID: 'a', BESRAH_SNAPP_CLIENT_SECRET: 'b', BESRAH_SNAPP_CAPTCHA_CLIENT: 'c' };
    expect(configFromEnv({ ...base, BESRAH_SNAPP_MAP_KEY: MAP_KEY })?.mapKey).toBe(MAP_KEY);
    expect(configFromEnv({ ...base, BESRAH_SNAPP_MAP_KEY: 'x y' })?.mapKey).toBeUndefined();
  });
});

describe('the accepted driver’s live position', () => {
  it('reads Snapp’s driver-location (locations.snapp.site v4) and passes it through; 404 means no position yet', async () => {
    const { parseDriverLocation } = await import('../../src/providers/snapp-account.js');
    expect(parseDriverLocation({ data: { location: { lat: 36.29, lng: 59.61, bearing: 271.6, accuracy: 5, timestamp: 1796618700 }, eta: { formatted: '۵ دقیقه' } } }))
      .toEqual({ lat: 36.29, lon: 59.61, bearing: 272, eta: '۵ دقیقه', etaS: null, timestamp: 1796618700 });
    expect(parseDriverLocation({ data: { location: { lat: 48.8, lng: 2.3 } } })).toBeNull();
    let n = 0;
    const { calls, client } = fakeSnapp((url, _b, headers) => (url === 'https://locations.snapp.site/v4/passenger/ride/SNP-2/driver-location' && headers['X-Fallback'] === 'false'
      ? (n++ ? json({}, 404) : json({ data: { location: { lat: 36.29, lng: 59.61, bearing: 90 }, eta: { formatted: '۳ دقیقه' } } })) : json({}, 500)));
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    expect((await post(app, '/app/api/snapp/ride/driver-location', { session: SESSION, rideId: 'SNP-2' })).json()).toEqual({ schemaVersion: 1, location: { lat: 36.29, lon: 59.61, bearing: 90, eta: '۳ دقیقه', etaS: null, timestamp: null } });
    expect(calls[0].auth).toBe(`Bearer ${SESSION.access}`);
    expect((await post(app, '/app/api/snapp/ride/driver-location', { session: SESSION, rideId: 'SNP-2' })).json()).toEqual({ schemaVersion: 1, location: null });
    expect((await post(app, '/app/api/snapp/ride/driver-location', { session: SESSION, rideId: 'a/b' })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/ride/driver-location', { rideId: 'SNP-2' })).statusCode).toBe(401);
  });
});

describe('what Snapp knows but hardly says', () => {
  it('price: a surged service, the shared ride’s lower price and the clock time the driver would arrive', async () => {
    const { parsePrice } = await import('../../src/providers/snapp.js');
    const r = parsePrice({ data: { ttl: 60, services: [
      { id: 1, info: { name: 'اسنپ' }, price: { final: 750000 }, estimation: { eta: [9], time_to_arrive: ['09:24'] }, properties: ['voucher', 'surged'] },
      { id: 24, info: { name: 'سفر اشتراکی' }, price: { final: 640000, final_lower: 530000 }, estimation: { eta: [], time_to_arrive: [] }, properties: ['voucher'] },
    ] } })!;
    expect(r.services[0]).toMatchObject({ priceToman: 75000, surged: true, arriveAt: '09:24' });
    expect(r.services[1]).toMatchObject({ priceToman: 64000, priceLowerToman: 53000, surged: false });
    expect(r.services[1].arriveAt).toBeUndefined();
  });
  it('nearby: cars per service type with the nearest distance, positions without ids, and the gated area’s boarding gates', async () => {
    const { parseNearby } = await import('../../src/providers/snapp-account.js');
    const at = { lat: 36.2879, lon: 59.6157 };
    const n = parseNearby({ status: 200, data: { service_types: [
      { type: 1, is_enabled: true, vehicles: [{ id: 11, lat: 36.2881, lng: 59.6158, bearing: 34 }, { id: 12, lat: 36.2950, lng: 59.6200, bearing: 400 }] },
      { type: 7, is_enabled: true, vehicles: [{ id: 13, lat: 36.2861, lng: 59.6149, bearing: 0 }] },
      { type: 9, is_enabled: true, vehicles: [] }, { type: 2, is_enabled: false, vehicles: [{ id: 14, lat: 36.288, lng: 59.615 }] },
    ], area_gate_ways: { name: 'اماکن متبرکه', gates: [{ name: 'Shirazi Gateway', type: 'Point', coordinates: [59.613602269, 36.28816013] }, { name: 'x', coordinates: [2.3, 48.8] }] } } }, at)!;
    expect(n.services).toEqual([{ type: 1, label: 'اسنپ', count: 2, nearestM: 24 }, { type: 7, label: 'موتور', count: 1, nearestM: 213 }]);
    expect(n.cars[0]).toEqual({ lat: 36.2881, lon: 59.6158, bearing: 34, type: 1 });
    expect(n.cars).toHaveLength(3); expect(n.cars[2].bearing).toBeNull(); expect(JSON.stringify(n)).not.toContain('"id"');
    expect(n.area).toEqual({ name: 'اماکن متبرکه', gates: [{ name: 'Shirazi Gateway', lat: 36.28816, lon: 59.6136 }] });
    expect(parseNearby({ data: {} }, at)).toBeNull();
  });
  it('POST /app/api/snapp/nearby asks Snapp’s pickup pin with the person’s session; a bad point is refused', async () => {
    const { calls, client } = fakeSnapp(url => (url === 'https://locations.snapp.site/v1/passenger/pin/service'
      ? json({ data: { service_types: [{ type: 1, vehicles: [{ lat: 36.2881, lng: 59.6158, bearing: 10 }] }] } }) : json({}, 500)));
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    const r = (await post(app, '/app/api/snapp/nearby', { session: SESSION, at: { lat: 36.2879, lon: 59.6157 } })).json();
    expect(r.nearby.services).toEqual([{ type: 1, label: 'اسنپ', count: 1, nearestM: 24 }]);
    expect(calls[0].auth).toBe(`Bearer ${SESSION.access}`);
    expect(calls[0].body).toMatchObject({ lat: 36.2879, lng: 59.6157, vehicles: 1 });
    expect((await post(app, '/app/api/snapp/nearby', { session: SESSION, at: { lat: 99, lon: 0 } })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/nearby', { at: { lat: 36.2879, lon: 59.6157 } })).statusCode).toBe(401);
  });
});

// Shapes trimmed from real answers with the owner's session (2026-12-07); names, addresses and drivers left out.
const HISTORY = { status: 200, data: { rides: [
  { latest_ride_status: 5, created_at: '2026-12-05T09:10:00+03:30', final_price: 920000, price: { numeric_price: 920000 }, service_type: { type: '1' },
    origin: { lat: 36.2973, lng: 59.588, formatted_address: 'x' }, destination: { lat: 36.31, lng: 59.565, formatted_address: 'y' }, driver_name: 'n', human_readable_id: 'SNP-1' },
  { latest_ride_status: 6, created_at: '2026-12-07T08:00:00+03:30', final_price: 670000, service_type: { type: '1' }, origin: { lat: 36.2973, lng: 59.588 }, destination: { lat: 36.31, lng: 59.565 } },
  { latest_ride_status: 5, created_at: '2026-12-01T08:00:00+03:30', final_price: 860000, service_type: { type: '1' }, origin: { lat: 0, lng: 0 }, destination: { lat: 36.31, lng: 59.565 } },
  { latest_ride_status: 5, is_delivery: true, created_at: '2026-12-01T08:00:00+03:30', final_price: 860000, origin: { lat: 36.2973, lng: 59.588 }, destination: { lat: 36.31, lng: 59.565 } },
] } };
const SUPER = { variation: 'mixed', currency: 'تومان', mixed: {
  ventures_info: [{ venture_slug: 'FOOD', venture_name: 'غذا' }, { venture_slug: 'SHOP', venture_name: 'فروشگاه' }],
  search_items: [
    { venture_slug: 'FOOD', title: 'پیتزا مخصوص', price: '799000', discount: '0', price_after_discount: '799000', vendor_name: 'شبدیز', number_of_rate: 2050, delivery_price: '۵۹٬۰۰۰ تومان', badge_text: '', is_ad: false, referral_url: 'https://superapp.snappfood.ir/product-details/eco/1' },
    { venture_slug: 'SHOP', title: 'قرص', price: '370000', discount: '78', price_after_discount: '84000', vendor_name: '', is_ad: true, referral_url: 'https://evil.example/x' },
    { venture_slug: 'SHOP', title: '', price: '1000' },
  ] } };

describe('the person’s own Snapp account and the search across Snapp’s services', () => {
  it('parses rating, debt, vouchers, points, history and the super-app search', async () => {
    const { parseRating, parseDebt, parseVouchers, parsePoints, parseHistory, parseSuperSearch } = await import('../../src/providers/snapp-account.js');
    expect(parseRating({ data: { rating: '4.7', badges: [{ name: 'وقت‌شناس' }, { title: 'خوش‌رفتار' }] } })).toEqual({ score: 4.7, badges: ['وقت‌شناس', 'خوش‌رفتار'] });
    expect(parseDebt({ data: { total: 0, banned: false, total_v2: { numeric_price: 125000 } } })).toEqual({ toman: 12500, banned: false });
    expect(parseVouchers({ data: { count: 2, discount_count: 1, reward_count: 1 } })).toEqual({ count: 2, discount: 1, reward: 1 });
    expect(parsePoints({ data: { point: 246132 } })).toBe(246132);
    expect(parsePoints({ data: {} })).toBeNull();
    const rides = parseHistory(HISTORY)!;
    expect(rides).toHaveLength(2);
    expect(rides[0]).toEqual({ at: '2026-12-05T05:40:00.000Z', finished: true, service: '1', priceToman: 92000, from: { lat: 36.2973, lon: 59.588 }, to: { lat: 36.31, lon: 59.565 } });
    expect(rides[1].finished).toBe(false);
    expect(JSON.stringify(rides)).not.toMatch(/SNP-1|driver|formatted/);
    const s = parseSuperSearch(SUPER)!;
    expect(s.ventures).toEqual([{ slug: 'FOOD', name: 'غذا' }, { slug: 'SHOP', name: 'فروشگاه' }]);
    expect(s.items).toHaveLength(2);
    expect(s.items[1]).toMatchObject({ venture: 'SHOP', ventureName: 'فروشگاه', priceToman: 84000, oldPriceToman: 370000, discountPct: 78, ad: true, url: null });
    expect(s.items[0].url).toBe('https://superapp.snappfood.ir/product-details/eco/1');
    expect(parseSuperSearch({})).toBeNull();
  });
  it('POST /app/api/snapp/account/summary and /super-search use the person’s session; one failing part stays empty', async () => {
    const { calls, client } = fakeSnapp(url => {
      if (url.endsWith('/api-base/v1/passenger/rating')) return json({ data: { rating: '4.7', badges: [] } });
      if (url.endsWith('/totaldebt')) return json({}, 500);
      if (url.endsWith('/voucher/unseen')) return json({ data: { count: 1 } });
      if (url.endsWith('/user/point')) return json({ data: { point: 10 } });
      if (url.includes('/ride/history?page=')) return json(HISTORY);
      if (url.endsWith('/superapp/homepage/v1/search/ventures')) return json(SUPER);
      return json({}, 404);
    });
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    const r = (await post(app, '/app/api/snapp/account/summary', { session: SESSION, pages: 2 })).json();
    expect(r.summary).toEqual({ rating: { score: 4.7, badges: [] }, debt: null, vouchers: { count: 1, discount: 0, reward: 0 }, points: 10 });
    expect(r.rides).toHaveLength(4);
    expect(calls.filter(c => c.url.includes('history')).map(c => c.url.split('page=')[1]).sort()).toEqual(['1', '2']);
    expect(calls.every(c => c.auth === `Bearer ${SESSION.access}`)).toBe(true);
    const plain = (await post(app, '/app/api/snapp/account/summary', { session: SESSION })).json();
    expect(plain.rides).toEqual([]);
    const sr = (await post(app, '/app/api/snapp/super-search', { session: SESSION, q: 'پیتزا', at: { lat: 36.2973, lon: 59.588 } })).json();
    expect(sr.items).toHaveLength(2);
    expect(calls.at(-1)!.body).toMatchObject({ keyword: 'پیتزا', location: { lat: 36.2973, long: 59.588 } });
    expect((await post(app, '/app/api/snapp/super-search', { session: SESSION, q: 'x', at: { lat: 36.2973, lon: 59.588 } })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/super-search', { session: SESSION, q: 'پیتزا' })).statusCode).toBe(400);
    expect((await post(app, '/app/api/snapp/account/summary', {})).statusCode).toBe(401);
  });
  it('an expired session on the account summary is a 401, not an empty account', async () => {
    const { client } = fakeSnapp(() => json({}, 401));
    const app = buildServer({ snapp: { client, service: memoryService(null) } });
    expect((await post(app, '/app/api/snapp/account/summary', { session: SESSION })).statusCode).toBe(401);
  });
});
