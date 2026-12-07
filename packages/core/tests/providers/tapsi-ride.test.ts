import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server.js';
import { createTapsiRideClient, parseCancelReasons, parseRide, plateText, TapsiLoginError, type TapsiRideClient } from '../../src/providers/tapsi-ride.js';
import { parsePreview, TapsiError, type TapsiSession } from '../../src/providers/tapsi.js';

const jwt = (c: string) => `${c.repeat(12)}.${c.repeat(12)}.${c.repeat(12)}`;
const SESSION: TapsiSession = { accessToken: jwt('a'), refreshToken: jwt('r') };
const FRESH: TapsiSession = { accessToken: jwt('b'), refreshToken: jwt('s') };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const TRIP = { from: { lat: 36.33885, lon: 59.52185 }, to: { lat: 36.3297, lon: 59.5374 } };
const RIDE = '6b16e1e6a26a62333f9d92bf', BATCH = '014db2e9-dabf-4121-9af5-440c2760a835';
// The live answers of the test ride of 2026-12-07 (trimmed).
const PREVIEW = { result: 'OK', data: { token: 'preview-token', ttl: 60, tabs: [{ key: 'CAR', title: 'ماشین', items: [
  { service: { key: 'STANDARD', isAvailable: true, subtitle: 'پایان سفر: ۱۹:۰۷', defaultPriceStep: 0, prices: [{ type: 'CERTAIN', passengerShare: 77000 }, { type: 'CERTAIN', passengerShare: 85000 }, { type: 'CERTAIN', passengerShare: 93000 }] } },
  { service: { key: 'WAIT_AND_SHARE', isAvailable: true, subtitle: 'تا ۱۵ دقیقه صبر کنید', defaultPriceStep: 0, prices: [{ type: 'CERTAIN', passengerShare: 54000 }] } },
] }] } };
const REQUESTED = { rideRequest: { id: RIDE, service: 'STANDARD', origin: { location: { latitude: 36.33885, longitude: 59.52185 }, address: 'شمال وکیل آباد، بلوار سید رضی' },
  destinations: [{ location: { latitude: 36.3297, longitude: 59.5374 }, address: 'بلوار امامت' }], requestTime: '1796661734221', status: 'FINDING_DRIVER', waitingTime: 0, paymentMethod: 'CASH',
  passengerShare: 77000, fare: 77000, discount: 0, code: 'TP30-4H5IJ8GBLU', statusDetails: { title: 'در حال جستجوی سفیر...', description: 'در حال پیدا کردن نزدیک‌ترین سفیر برای شما هستیم' },
  requestExpiresAt: '1796662034221', serviceOptions: { needTrunk: false, silentMode: false }, tags: [], batchId: BATCH } };
// An accepted ride, in the shape of the sample ride inside Tapsi's own web app.
const ACCEPTED = { result: 'OK', data: { ride: { id: RIDE, status: 'DRIVER_ASSIGNED', passengerShare: 77000, code: 'TP30-4H5IJ8GBLU', serviceKey: 'STANDARD', driverArrivalEstimation: 4,
  statusInfo: { text: 'سفیر در راه است' },
  driver: { profile: { firstName: 'علی', lastName: 'رضایی', pictureUrl: null, phoneNumber: '+989121234567' }, location: { latitude: 36.337, longitude: 59.52, bearing: 344.6 },
    vehicle: { type: 'CAR', color: 'سفید', model: 'پراید', plateNumber: { type: 'NORMAL', payload: { firstPart: '۱۵', secondPart: '۱۱۶', letter: 'ت', provinceCode: '۱۲' } } } } } } };

type Call = { url: string; method: string; body: string | null; headers: Record<string, string> };
function fakeFetch(routes: Array<[RegExp, string, (c: Call) => Response]>) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const c = { url: String(url), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : null, headers: (init?.headers ?? {}) as Record<string, string> };
    calls.push(c);
    const hit = routes.find(([re, m]) => re.test(c.url) && m === c.method);
    if (!hit) throw new Error(`unexpected ${c.method} ${c.url}`);
    return hit[2](c);
  }) as typeof fetch;
  return { f, calls };
}

describe('Tapsi ride answers', () => {
  it('reads a request, an accepted ride (driver, car, plate, phone, arrival) and the end states', () => {
    expect(parseRide(REQUESTED)).toMatchObject({ rideId: RIDE, phase: 'searching', priceToman: 77000, code: 'TP30-4H5IJ8GBLU', statusText: 'در حال پیدا کردن نزدیک‌ترین سفیر برای شما هستیم', driver: null, expiresAt: new Date(1796662034221).toISOString() });
    const a = parseRide(ACCEPTED)!;
    expect(a.phase).toBe('accepted');
    expect(a.driver).toEqual({ name: 'علی رضایی', phone: '09121234567', vehicle: 'پراید سفید', plate: '۱۵ ت ۱۱۶ - ایران ۱۲', plateParts: { first: '۱۵', letter: 'ت', second: '۱۱۶', province: '۱۲', moto: false }, photo: null, lat: 36.337, lon: 59.52, bearing: 344.6 });
    const withPhoto = parseRide({ data: { ride: { ...ACCEPTED.data.ride, driver: { ...ACCEPTED.data.ride.driver, profile: { ...ACCEPTED.data.ride.driver.profile, pictureUrl: 'https://cdn.tapsi.cab/p/1.jpg' } } } } })!;
    expect(withPhoto.driver!.photo).toBe('https://cdn.tapsi.cab/p/1.jpg');
    const elsewhere = parseRide({ data: { ride: { ...ACCEPTED.data.ride, driver: { ...ACCEPTED.data.ride.driver, profile: { ...ACCEPTED.data.ride.driver.profile, pictureUrl: 'https://evil.example/p.jpg' } } } } })!;
    expect(elsewhere.driver!.photo).toBeNull();
    expect(a.driverEtaMin).toBe(4);
    expect(a.statusText).toBe('سفیر در راه است');
    for (const [s, p] of [['DRIVER_ARRIVED', 'arrived'], ['ON_BOARD', 'boarded'], ['FINISHED', 'finished'], ['CANCELED', 'cancelled'], ['DRIVER_NOT_FOUND', 'no_driver'], ['SOMETHING_NEW', 'unknown']])
      expect(parseRide({ data: { ride: { id: RIDE, status: s } } })!.phase).toBe(p);
    expect(parseRide({ data: { ride: { id: 'x', status: 'FINISHED' } } })).toBeNull();
    expect(plateText({ type: 'MOTORCYCLE', payload: { number: '۱۲۳۴۵۶۷۸' } })).toBe('۱۲۳۴۵۶۷۸');
  });
  it('cancel reasons and Tapsi\'s warning', () => {
    expect(parseCancelReasons({ reasons: [{ key: 'DRIVER_LATE', title: 'راننده دیر کرد' }, { id: 'CHANGED_MIND', text: 'منصرف شدم' }, { key: 'bad key!', title: 'x' }], cancellationWarning: { title: 'هزینهٔ لغو', description: '۱۰٬۰۰۰ تومان از حساب شما کم می‌شود' } }))
      .toEqual({ reasons: [{ key: 'DRIVER_LATE', text: 'راننده دیر کرد' }, { key: 'CHANGED_MIND', text: 'منصرف شدم' }], warning: 'هزینهٔ لغو — ۱۰٬۰۰۰ تومان از حساب شما کم می‌شود' });
    expect(parseCancelReasons(null)).toEqual({ reasons: [], warning: null });
  });
  it('the preview now carries every step of Tapsi\'s price slider and the default step', () => {
    expect(parsePreview(PREVIEW)!.services[0]).toMatchObject({ steps: 3, stepPrices: [77000, 85000, 93000], defaultStep: 0 });
    expect(parsePreview(PREVIEW)!.services[1]).toMatchObject({ steps: 1, stepPrices: [54000] });
  });
});

describe('Tapsi client (as the live test ride went)', () => {
  it('request: a fresh preview for the token, then multi-request with the service and price step; the batch is kept', async () => {
    const { f, calls } = fakeFetch([
      [/v3\.1\/ride\/preview$/, 'POST', () => json(PREVIEW)],
      [/v3\/ride-request\/multi-request$/, 'POST', () => json(REQUESTED)],
    ]);
    const c = createTapsiRideClient({ fetch: f });
    const r = await c.request(SESSION, TRIP.from, TRIP.to, 'STANDARD', 2);
    expect(r).toEqual({ rideId: RIDE, batchId: BATCH, phase: 'searching', priceToman: 77000, code: 'TP30-4H5IJ8GBLU', statusText: 'در حال پیدا کردن نزدیک‌ترین سفیر برای شما هستیم', expiresAt: new Date(1796662034221).toISOString() });
    const sent = JSON.parse(calls[1].body!);
    expect(sent).toEqual({ origin: { latitude: 36.33885, longitude: 59.52185 }, destinations: [{ latitude: 36.3297, longitude: 59.5374 }], serviceKeys: ['STANDARD'], previewToken: 'preview-token', rider: null, waitingTime: 0, gateway: 'CAB', serviceOptions: { needTrunk: false, silentMode: false }, priceStep: 2 });
    expect(calls[1].headers['x-authorization']).toBe(SESSION.accessToken);
    // a step the service does not have, or a service not on offer now, is refused before anything is requested
    await expect(c.request(SESSION, TRIP.from, TRIP.to, 'WAIT_AND_SHARE', 1)).rejects.toMatchObject({ message: 'bad_step' });
    await expect(c.request(SESSION, TRIP.from, TRIP.to, 'PLUS', 0)).rejects.toMatchObject({ message: 'service_unavailable' });
    expect(calls.filter(x => /multi-request/.test(x.url))).toHaveLength(1);
  });
  it('cancel while searching withdraws the batch (falls back to the old call); after a driver: reasons, then DELETE with the reason', async () => {
    const { f, calls } = fakeFetch([
      [/request-batch\//, 'DELETE', () => json({})],
      [/v2\.1\/ride\/request\//, 'DELETE', () => json({ result: 'OK' })],
      [/active-ride\/.*\/cancelReasons$/, 'GET', () => json({ reasons: [{ key: 'DRIVER_LATE', title: 'راننده دیر کرد' }], cancellationWarning: null })],
      [/v2\/ride\/[a-f0-9]{24}$/, 'DELETE', () => json({ result: 'OK' })],
      [/v2\.3\/ride\//, 'GET', c => (c.url.endsWith(RIDE) ? json(ACCEPTED) : json({ result: 'ERR', data: { code: 'RIDE_NOT_FOUND' } }, 406))],
    ]);
    const c = createTapsiRideClient({ fetch: f });
    await c.cancelSearch(SESSION, BATCH, RIDE);
    expect(calls.at(-1)!.url).toMatch(new RegExp(`request-batch/${BATCH}$`));
    await c.cancelSearch(SESSION, null, RIDE);
    expect(calls.at(-1)!.url).toMatch(new RegExp(`v2\\.1/ride/request/${RIDE}$`));
    expect((await c.cancelReasons(SESSION, RIDE)).reasons).toEqual([{ key: 'DRIVER_LATE', text: 'راننده دیر کرد' }]);
    await c.cancelRide(SESSION, RIDE, 'DRIVER_LATE');
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({ cancellationReason: 'DRIVER_LATE' });
    expect((await c.ride(SESSION, RIDE))!.phase).toBe('accepted');
    expect(await c.ride(SESSION, 'aaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();   // withdrawn before any driver: Tapsi says 406
  });
  it('sign-in: number -> SMS code -> the OIDC code exchanged for the two tokens', async () => {
    const steps: string[] = [];
    const { f, calls } = fakeFetch([
      [/sso-user\/auth$/, 'POST', c => {
        const b = JSON.parse(c.body!); steps.push(b.selected_step_key);
        if (b.selected_step_key === 'START') return json({ session_id: 'sess-123456', default_next_step_key: 'PROMPT_FOR_PHONE_NUMBER', next_step_keys_requiring_captcha: [] });
        if (b.selected_step_key === 'PROMPT_FOR_PHONE_NUMBER') return json({ session_id: 'sess-123456', last_step_succeeded: true });
        if (b.selected_step_key === 'PROMPT_FOR_SMS_CODE') { expect(b.phone_number).toBe('09121234567'); return json({ session_id: 'sess-123456', last_step_succeeded: true, sms_code_resend_allowed_after_seconds: 120, next_step_keys_requiring_captcha: [] }); }
        if (b.sms_code === '11111') return json({ error_keys: ['WRONG_SMS_CODE'], next_step_keys_requiring_captcha: [] });
        return json({ last_step_succeeded: true, redirect_url: 'https://app.tapsi.cab/?code=oidc-code&state=x' });
      }],
      [/sso\/token$/, 'POST', () => new Response('{"result":"OK","data":{}}', { status: 200, headers: [['set-cookie', `accessToken=${FRESH.accessToken}; Path=/; HttpOnly`], ['set-cookie', `refreshToken=${FRESH.refreshToken}; Path=/; HttpOnly`]] })],
    ]);
    const c = createTapsiRideClient({ fetch: f });
    expect(await c.sendCode('09121234567')).toEqual({ status: 'code_sent', loginId: 'sess-123456', resendAfterS: 120, captcha: null });
    expect(steps).toEqual(['START', 'PROMPT_FOR_PHONE_NUMBER', 'PROMPT_FOR_SMS_CODE']);
    await expect(c.verify('sess-123456', '11111')).rejects.toBeInstanceOf(TapsiLoginError);
    expect(await c.verify('sess-123456', '22222')).toEqual({ status: 'ok', session: FRESH });
    const exchange = new URLSearchParams(calls.at(-1)!.body!);
    expect(Object.fromEntries(exchange)).toMatchObject({ grant_type: 'authorization_code', code: 'oidc-code', redirect_uri: 'https://app.tapsi.cab', client_id: 'tapsi.cab.passenger' });
    // a resend reuses the sign-in session (no new START)
    await c.sendCode('09121234567', 'sess-123456');
    expect(steps.filter(s => s === 'START')).toHaveLength(1);
  });
});

describe('Tapsi ride routes', () => {
  const fake = (over: Partial<TapsiRideClient> = {}): TapsiRideClient & { seen: unknown[][] } => {
    const seen: unknown[][] = [];
    return {
      seen,
      sendCode: async (phone, id) => { seen.push(['otp', phone, id]); return { status: 'code_sent', loginId: 'sess-123456', resendAfterS: 120, captcha: null }; },
      verify: async (id, code, cap) => { seen.push(['verify', id, code, cap]); return { status: 'ok', session: FRESH }; },
      request: async (s, from, to, key, step) => { seen.push(['request', s.accessToken === SESSION.accessToken, key, step]); return { rideId: RIDE, batchId: BATCH, phase: 'searching', priceToman: 77000, code: 'TP30', statusText: null, expiresAt: null }; },
      ride: async () => parseRide(ACCEPTED),
      cancelSearch: async (s, b, r) => { seen.push(['cancelSearch', b, r]); },
      cancelReasons: async () => ({ reasons: [{ key: 'DRIVER_LATE', text: 'راننده دیر کرد' }], warning: null }),
      cancelRide: async (s, r, reason) => { seen.push(['cancelRide', r, reason]); },
      refresh: async () => FRESH,
      ...over,
    };
  };
  const post = (app: ReturnType<typeof buildServer>, url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });

  it('sign-in routes check the number and code; the session goes back to the device only', async () => {
    const client = fake(), app = buildServer({ tapsiRide: { client } });
    expect((await post(app, '/app/api/tapsi/otp', { phone: '0912' })).statusCode).toBe(400);
    expect((await post(app, '/app/api/tapsi/otp', { phone: '09121234567' })).json()).toMatchObject({ status: 'code_sent', loginId: 'sess-123456' });
    expect((await post(app, '/app/api/tapsi/verify', { loginId: 'sess-123456', code: 'abc' })).statusCode).toBe(400);
    const ok = await post(app, '/app/api/tapsi/verify', { loginId: 'sess-123456', code: '12345' });
    expect(ok.json()).toEqual({ schemaVersion: 1, status: 'ok', session: FRESH });
    expect(ok.headers['cache-control']).toBe('no-store');
    await app.close();
    const wrong = buildServer({ tapsiRide: { client: fake({ verify: async () => { throw new TapsiLoginError('wrong_code'); } }) } });
    expect((await post(wrong, '/app/api/tapsi/verify', { loginId: 'sess-123456', code: '12345' })).json()).toEqual({ error: 'wrong_code' });
    await wrong.close();
  });
  it('request / status / cancel need the person\'s session; an expired session is refreshed once and handed back', async () => {
    let first = true;
    const client = fake({ request: async (s, f, t, key, step) => { if (first) { first = false; throw new TapsiError('unauthorized'); } return { rideId: RIDE, batchId: BATCH, phase: 'searching', priceToman: 77000, code: null, statusText: null, expiresAt: null }; } });
    const app = buildServer({ tapsiRide: { client } });
    expect((await post(app, '/app/api/tapsi/request', { ...TRIP, service: 'STANDARD' })).json()).toEqual({ error: 'bad_session' });
    expect((await post(app, '/app/api/tapsi/request', { ...TRIP, service: 'standard!', session: SESSION })).json()).toEqual({ error: 'bad_service' });
    const r = await post(app, '/app/api/tapsi/request', { ...TRIP, service: 'STANDARD', priceStep: 1, session: SESSION });
    expect(r.json()).toMatchObject({ rideId: RIDE, batchId: BATCH, phase: 'searching', session: FRESH });
    const st = await post(app, '/app/api/tapsi/ride/status', { session: SESSION, rideId: RIDE });
    expect(st.json().ride).toMatchObject({ phase: 'accepted', driver: { name: 'علی رضایی' } });
    expect((await post(app, '/app/api/tapsi/ride/cancel', { session: SESSION, rideId: RIDE, phase: 'boarded' })).statusCode).toBe(400);
    expect((await post(app, '/app/api/tapsi/ride/cancel', { session: SESSION, rideId: RIDE, batchId: BATCH, phase: 'searching' })).json()).toMatchObject({ status: 'cancelled' });
    expect((await post(app, '/app/api/tapsi/ride/cancel-reasons', { session: SESSION, rideId: RIDE })).json().reasons).toHaveLength(1);
    expect((await post(app, '/app/api/tapsi/ride/cancel', { session: SESSION, rideId: RIDE, phase: 'accepted', reason: 'DRIVER_LATE' })).json()).toMatchObject({ status: 'cancelled' });
    expect(client.seen.filter(x => x[0] !== 'request')).toEqual([['cancelSearch', BATCH, RIDE], ['cancelRide', RIDE, 'DRIVER_LATE']]);
    await app.close();
  });
});
