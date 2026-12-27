// Snapp in the Mini App (F4): the person's own Snapp login (session kept on this device only) and live ride prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, validSnappSession } from './store.js';
import { createApi } from './api.js';
import { createSnappLinkCard, snappPriceBlock } from './ui/snapp-link.js';
import { createTripView } from './views/trip.js';
import { installFoodDom, byClass, flushView, findAll, button } from './test-support/food-dom.mjs';

const SESSION = { access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' };
const PRICE = { schemaVersion: 1, source: 'snapp_live', sessionKind: 'shared', retrievedAt: '2026-11-20T10:00:00Z', ttlS: 300, services: [
  { id: 1, name: 'اسنپ', description: 'به صرفه', priceToman: 193000, etaMin: 13, enabled: true },
  { id: 24, name: 'سفر اشتراکی', description: '', priceToman: null, etaMin: null, enabled: false },
  { id: 2, name: 'اسنپ اکوپلاس', description: 'راحت', priceToman: 257000, etaMin: 9, enabled: true }] };
const memoryStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const text = n => n.textContent.replace(/\s+/g, ' ');

test('the session is kept on this device only after validation, and «قطع اتصال» removes it', () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  assert.equal(store.snappLink(), null);
  store.setSnappSession({ access: 'short' }, '4567');
  assert.equal(store.snappSession(), null, 'a malformed session is ignored');
  store.setSnappSession(SESSION, '4567');
  assert.deepEqual(store.snappSession(), SESSION);
  assert.equal(store.snappLink().phoneHint, '4567');
  assert.equal(storage.getItem('besrah:snapp-session:v1'), null);
  assert.equal(createStore(storage).snappSession(), null);
  store.setSnappSession(null);
  assert.equal(createStore(storage).snappLink(), null);
  assert.equal(validSnappSession(SESSION), true);
});

test('api: number, code and session go in POST bodies, never in URLs; answers are checked', async () => {
  const seen = [];
  const reply = { 'api/snapp/otp': { status: 'sent', ttlS: 120 }, 'api/snapp/verify': { status: 'linked', session: SESSION, phoneHint: '4567' }, 'api/snapp/price': PRICE };
  const api = createApi({ fetch: async (url, init) => { seen.push([url, init.method, JSON.parse(init.body)]); return { ok: true, status: 200, json: async () => reply[url] }; } });
  await api.snappOtp('09121234567');
  await api.snappVerify('09121234567', '12345');
  await api.snappPrice({ lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 }, SESSION);
  assert.deepEqual(seen.map(s => [s[0], s[1]]), [['api/snapp/otp', 'POST'], ['api/snapp/verify', 'POST'], ['api/snapp/price', 'POST']]);
  assert.deepEqual(seen[2][2].session, SESSION);
  await assert.rejects(createApi({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 'linked', session: { access: 'x' } }) }) }).snappVerify('09121234567', '1'), e => e.kind === 'server');
});

test('Profile card: number -> captcha when Snapp asks -> SMS code -> linked; then «قطع اتصال»', async t => {
  installFoodDom(t);
  const calls = [];
  const api = {
    async snappOtp(phone, captcha) { calls.push(['otp', phone, captcha?.solution ?? null]); return captcha ? { status: 'sent', ttlS: 120 } : { status: 'captcha', captcha: { type: 'numeric', image: 'data:image/png;base64,AA', refId: 'ref-1' } }; },
    async snappVerify(phone, code) { calls.push(['verify', phone, code]); return { status: 'linked', session: SESSION, phoneHint: '4567' }; },
  };
  const store = createStore(memoryStorage());
  const card = createSnappLinkCard({ api, store });
  const inputs = () => findAll(card.el, n => n.tagName === 'input');
  assert.match(text(card.el), /نشست اسنپ فقط روی همین دستگاه می‌ماند/);
  inputs()[0].value = '09121234567';
  await button(card.el, 'دریافت کد پیامک').dispatch('click'); await flushView();
  assert.ok(findAll(card.el, n => n.tagName === 'img').length === 1, 'the captcha image is shown');
  inputs()[0].value = '48213';
  await button(card.el, 'ادامه').dispatch('click'); await flushView();
  assert.match(text(card.el), /کد پیامک اسنپ برای شما فرستاده شد/);
  inputs()[0].value = '12345';
  await button(card.el, 'ورود به اسنپ').dispatch('click'); await flushView();
  assert.deepEqual(calls, [['otp', '09121234567', null], ['otp', '09121234567', '48213'], ['verify', '09121234567', '12345']]);
  assert.deepEqual(store.snappSession(), SESSION);
  assert.match(text(card.el), /وصل است \(شمارهٔ …۴۵۶۷\)/);
  await button(card.el, 'قطع اتصال').dispatch('click');
  assert.equal(store.snappSession(), null);
});

test('Profile card: a captcha asked at the code check is answered with the same code, never a new SMS code', async t => {
  // The loop the owner hit on 2026-11-20 from the web: code -> captcha -> new code -> captcha ...
  installFoodDom(t);
  const calls = [];
  const challenge = refId => ({ status: 'captcha', captcha: { type: 'numeric', image: 'data:image/png;base64,AA', refId } });
  const api = {
    async snappOtp(phone, captcha) { calls.push(['otp', captcha?.solution ?? null]); return { status: 'sent', ttlS: 120 }; },
    async snappVerify(phone, code, captcha) {
      calls.push(['verify', code, captcha?.solution ?? null]);
      if (!captcha) return challenge('ref-1');
      if (captcha.solution !== '55555') return { ...challenge('ref-2'), wrong: true };
      return { status: 'linked', session: SESSION, phoneHint: '4567' };
    },
  };
  const store = createStore(memoryStorage());
  const card = createSnappLinkCard({ api, store });
  const inputs = () => findAll(card.el, n => n.tagName === 'input');
  inputs()[0].value = '09121234567';
  await button(card.el, 'دریافت کد پیامک').dispatch('click'); await flushView();
  inputs()[0].value = '12345';
  await button(card.el, 'ورود به اسنپ').dispatch('click'); await flushView();
  assert.match(text(card.el), /اسنپ برای تأیید کد، یک تصویر امنیتی خواسته است/);
  await button(card.el, 'انصراف').dispatch('click'); await flushView();
  assert.ok(button(card.el, 'کد تازه'), '«انصراف» goes back to the code screen, not to the number');
  inputs()[0].value = '12345';
  await button(card.el, 'ورود به اسنپ').dispatch('click'); await flushView();
  inputs()[0].value = '11111';
  await button(card.el, 'ورود به اسنپ').dispatch('click'); await flushView();
  assert.match(text(card.el), /پاسخ تصویر درست نبود/);
  inputs()[0].value = '55555';
  await button(card.el, 'ورود به اسنپ').dispatch('click'); await flushView();
  assert.deepEqual(calls, [['otp', null], ['verify', '12345', null], ['verify', '12345', null], ['verify', '12345', '11111'], ['verify', '12345', '55555']]);
  assert.equal(calls.filter(c => c[0] === 'otp').length, 1, 'one SMS code for the whole login');
  assert.deepEqual(store.snappSession(), SESSION);
});

test('price block: bookable services only, in tomans, with where the price came from', t => {
  installFoodDom(t);
  const shared = snappPriceBlock(PRICE);
  assert.match(text(shared), /اسنپ\s*۱۹۳٬۰۰۰ تومان/);
  assert.doesNotMatch(text(shared), /سفر اشتراکی/);
  assert.match(text(shared), /استعلام عمومی/);
  assert.match(text(snappPriceBlock({ ...PRICE, sessionKind: 'user' })), /با حساب اسنپ شما/);
  assert.equal(snappPriceBlock({ ...PRICE, services: [] }), null);
});

test('trip: the same trip asks Snapp too; a rotated session replaces the stored one; an expired link is removed and said so', async t => {
  installFoodDom(t);
  const storage = memoryStorage(), store = createStore(storage);
  store.setSnappSession(SESSION, '4567');
  const rotated = { ...SESSION, access: 'n'.repeat(40) };
  let mode = 'ok';
  const api = {
    async places() { return { places: [], geocoder: 'ok' }; },
    async trip() { return { status: 'ok', options: [], decision: null, disclaimers: [] }; },
    async snappPrice(from, to, session) {
      assert.deepEqual(session, store.snappSession());
      if (mode === 'expired') throw Object.assign(new Error('x'), { kind: 'unauthenticated', status: 401 });
      return { ...PRICE, sessionKind: 'user', session: rotated };
    },
  };
  const view = createTripView({ actions: { back() {}, go() {} }, store, state: { get: () => ({ stations: [{ name: 'کوثر', lat: 36.3, lon: 59.6, lines: [1] }, { name: 'شریعتی', lat: 36.29, lon: 59.61, lines: [1, 2] }], order: ['کوثر', 'شریعتی'] }) }, api });
  view.onShow({});
  const selects = findAll(view.el, n => n.tagName === 'select');
  await selects[0].dispatch('change', '1:کوثر'); await selects[1].dispatch('change', '1:شریعتی');
  const search = findAll(view.el, n => n.tagName === 'button' && /مسیر/.test(n.textContent) && !/جابه/.test(n.textContent)).at(-1);
  await search.dispatch('click'); await flushView(); await flushView();
  assert.match(text(view.el), /تاکسی اینترنتی/);
  assert.match(text(view.el), /با حساب اسنپ شما/);
  assert.deepEqual(store.snappSession(), rotated);
  mode = 'expired';
  await selects[1].dispatch('change', '1:شریعتی'); await flushView(); await flushView();   // choosing again asks again
  assert.equal(store.snappSession(), null);
  assert.match(text(view.el), /اتصال حساب اسنپ منقضی شد/);
});

test('cheapest search: the asked trip, then pickups with the destination fixed, then drop-offs with the best pickup', async () => {
  const { cheapestSnapp } = await import('./snapp-search.js');
  const from = { lat: 36.30, lon: 59.60 }, to = { lat: 36.33, lon: 59.55 };
  const origins = [{ lat: 36.3001, lon: 59.6, walkM: 40, street: 'الف' }, { lat: 36.3003, lon: 59.6, walkM: 70, street: 'ب' }];
  const destinations = [{ lat: 36.3301, lon: 59.55, walkM: 30, street: 'ج' }, { lat: 36.3304, lon: 59.55, walkM: 90, street: 'د' }];
  const table = new Map([['36.3>36.33', 200000], ['36.3001>36.33', 195000], ['36.3003>36.33', 188000], ['36.3003>36.3301', 191000], ['36.3003>36.3304', 181000]]);
  const asked = [];
  const ask = async (a, b) => { asked.push(`${a.lat}>${b.lat}`); const p = table.get(`${a.lat}>${b.lat}`); return { services: [{ id: 1, enabled: true, priceToman: p }] }; };
  const r = await cheapestSnapp({ from, to, origins, destinations, ask, sleep: async () => {} });
  assert.deepEqual(asked, ['36.3>36.33', '36.3001>36.33', '36.3003>36.33', '36.3003>36.3301', '36.3003>36.3304']);
  assert.equal(r.base.price, 200000);
  assert.deepEqual({ price: r.best.price, saving: r.best.saving, pickup: r.best.pickup.street, dropoff: r.best.dropoff.street }, { price: 181000, saving: 19000, pickup: 'ب', dropoff: 'د' });
  // A rate limit stops the sweep (no hammering); what was found so far stands.
  let n = 0;
  const limited = await cheapestSnapp({ from, to, origins, destinations, sleep: async () => {}, ask: async () => { if (++n > 1) throw Object.assign(new Error('x'), { kind: 'rate_limited', status: 429 }); return { services: [{ id: 1, enabled: true, priceToman: 200000 }] }; } });
  assert.equal(limited.tried.length, 1);
  assert.equal(limited.best.saving, 0);
});

test('price block: «کمترین قیمت ممکن» button, progress, and the cheaper points with streets and walking distance', t => {
  installFoodDom(t);
  const user = { ...PRICE, sessionKind: 'user' };
  let clicked = 0;
  const idle = snappPriceBlock(user, { onFind: () => clicked++, search: { status: 'idle' } });
  byClass(idle, 'snapp-find').listeners.get('click')();
  assert.equal(clicked, 1);
  assert.match(text(snappPriceBlock(user, { onFind() {}, search: { status: 'running', step: 3, total: 13 } })), /۳ از ۱۳/);
  const done = snappPriceBlock(user, { onFind() {}, search: { status: 'done', result: { tried: new Array(13), best: { price: 181000, saving: 19000, pickup: { street: 'ب', walkM: 72 }, dropoff: null } } } });
  assert.match(text(done), /۱۸۱٬۰۰۰ تومان/); assert.match(text(done), /۱۹٬۰۰۰ تومان ارزان‌تر/);
  assert.match(text(done), /سوار شوید از «ب»/); assert.match(text(done), /حدود ۷۰ متر پیاده از مبدأ/);
  assert.match(text(snappPriceBlock(user, { onFind() {}, search: { status: 'running', step: 5, total: 13, low: 170000 } })), /ارزان‌ترین تا الان: ۱۷۰٬۰۰۰ تومان/);
  const none = snappPriceBlock(user, { onFind() {}, search: { status: 'done', result: { tried: new Array(13), best: { price: 200000, saving: 0, pickup: null, dropoff: null } } } });
  assert.match(text(none), /همین مبدأ و مقصد ارزان‌ترین است/);
});

test('in the Android app the phone talks to Snapp itself: captcha, code, session refresh and price, never via the server', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const CFG = { schemaVersion: 1, clientId: 'client-id-x', clientSecret: 'client-secret-x', captchaClient: '00000000-0000-4000-8000-000000000000' };
  const sent = [];
  const answer = (key, body, bearer, extra) => {
    if (key === 'otp') return body.captcha ? [200, { method: 'sms', ttl: 120 }] : [403, { status: 2001 }];
    if (key === 'captcha') return [200, { data: { image: 'data:image/png;base64,AA', ref_id: 'ref-9' } }];
    if (key === 'verify') return [200, { access_token: 'x'.repeat(40), refresh_token: 'y'.repeat(30) }];
    if (key === 'refresh') return [200, { access_token: 'n'.repeat(40), refresh_token: 'm'.repeat(30) }];
    if (key === 'price') return bearer === 'n'.repeat(40) ? [200, { data: { ttl: 300, services: [{ id: 1, enabled: true, price: { final: 1810000 }, info: { name: 'اسنپ' }, estimation: { eta: [7] } }] } }] : [401, null];
    return [0, null];
  };
  const native = { snappRequest(id, key, body, bearer, extra) { const b = body ? JSON.parse(body) : null; sent.push({ key, body: b, bearer, extra }); const [status, res] = answer(key, b, bearer, extra); setImmediate(() => globalThis.window.__besrahSnappDone(id, status, res ? JSON.stringify(res) : '')); } };
  let serverCalls = 0;
  const api = withDeviceSnapp({ async snappConfig() { return CFG; }, async snappOtp() { serverCalls++; }, async snappVerify() { serverCalls++; }, async snappPrice() { serverCalls++; } }, native);
  const c = await api.snappOtp('09121234567');
  assert.deepEqual(c, { status: 'captcha', wrong: false, captcha: { type: 'numeric', image: 'data:image/png;base64,AA', refId: 'ref-9' } });
  assert.equal(sent.find(s => s.key === 'captcha').extra, 'numeric/00000000-0000-4000-8000-000000000000');
  assert.deepEqual(await api.snappOtp('09121234567', { type: 'numeric', refId: 'ref-9', solution: '4821' }), { status: 'sent', ttlS: 120 });
  const linked = await api.snappVerify('09121234567', '12345');
  assert.equal(linked.status, 'linked');
  assert.match(linked.session.deviceId, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ ...sent.find(s => s.key === 'verify').body, device_id: 'x' }, { attestation: { method: 'skip', platform: 'skip' }, grant_type: 'sms', client_id: 'client-id-x', client_secret: 'client-secret-x', cellphone: '+989121234567', token: '12345', referrer: 'pwa', device_id: 'x' });
  const price = await api.snappPrice({ lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 }, linked.session);
  assert.equal(price.viaDevice, true);
  assert.equal(price.services[0].priceToman, 181000);
  assert.equal(price.session.access, 'n'.repeat(40), 'the refreshed session goes back to the device');
  await assert.rejects(api.snappPrice({ lat: 36.3, lon: 59.6 }, { lat: 36.31, lon: 59.61 }, null), e => e.reason === 'no_shared_session');
  assert.equal(serverCalls, 0, 'nothing went through Besrah’s server');
});

test('Android app: when Snapp wants a captcha for the code check, a fresh one comes first and goes with the same code', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const CFG = { schemaVersion: 1, clientId: 'client-id-x', clientSecret: 'client-secret-x', captchaClient: '00000000-0000-4000-8000-000000000000' };
  const sent = [];
  const answer = (key, body) => {
    if (key === 'otp') return [200, { method: 'sms', ttl: 120, captcha_type: 'numeric' }];
    if (key === 'captcha') return [200, { data: { image: 'data:image/png;base64,AA', ref_id: `ref-${sent.filter(s => s.key === 'captcha').length}` } }];
    if (key === 'verify') return body.captcha ? [200, { access_token: 'x'.repeat(40), refresh_token: 'y'.repeat(30) }] : [403, { status: 2001 }];
    return [0, null];
  };
  const native = { snappRequest(id, key, body, bearer, extra) { const b = body ? JSON.parse(body) : null; sent.push({ key, body: b, extra }); const [status, res] = answer(key, b); setImmediate(() => globalThis.window.__besrahSnappDone(id, status, res ? JSON.stringify(res) : '')); } };
  const api = withDeviceSnapp({ async snappConfig() { return CFG; } }, native);
  assert.deepEqual(await api.snappOtp('09121234567'), { status: 'sent', ttlS: 120 });
  const ask = await api.snappVerify('09121234567', '12345');
  assert.deepEqual(ask, { status: 'captcha', wrong: false, captcha: { type: 'numeric', image: 'data:image/png;base64,AA', refId: 'ref-1' } });
  assert.equal(sent.filter(s => s.key === 'verify').length, 0, 'no code attempt spent on a sure refusal');
  const linked = await api.snappVerify('09121234567', '12345', { type: 'numeric', refId: 'ref-1', solution: '48213' });
  assert.equal(linked.status, 'linked');
  assert.deepEqual(sent.find(s => s.key === 'verify').body.attestation, { method: 'numeric', platform: 'captcha' });
  assert.deepEqual(sent.find(s => s.key === 'verify').body.captcha, { client_id: '00000000-0000-4000-8000-000000000000', solution: '48213', ref_id: 'ref-1', type: 'numeric' });
  assert.equal(sent.filter(s => s.key === 'otp').length, 1);
});

test('Android sends a confirmed ride from the device and older bridges never relay it', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const server = { snappRequest: () => assert.fail('personal Android session must stay on the device') };
  const from = { lat: 36.297, lon: 59.606 }, to = { lat: 36.31, lon: 59.62 };
  const session = { access: 'personal-access' };
  let nativeCalls = 0;
  const native = {
    version: () => 3,
    snappRequest(id, key, body, bearer) {
      nativeCalls++;
      assert.equal(key, 'ride');
      assert.equal(bearer, session.access);
      assert.deepEqual(JSON.parse(body), { origin_lat: from.lat, origin_lng: from.lon, destination_lat: to.lat, destination_lng: to.lon,
        service_type: 2, preferences: {}, is_paid_by_recipient: false });
      window.__besrahSnappDone(id, 200, '{}');
    },
  };
  assert.deepEqual(await withDeviceSnapp(server, native).snappRequest(from, to, 2, session), { status: 'requested' });
  const old = withDeviceSnapp(server, { ...native, version: () => 2 });
  assert.equal(old.snappRequestAvailable, false);
  await assert.rejects(old.snappRequest(from, to, 2, session));
  assert.equal(nativeCalls, 1);
});

test('every ride type but intercity has a request button; the price slider sets the step sent with the request', async t => {
  installFoodDom(t);
  const { createSnappRequest } = await import('./ui/snapp-link.js');
  const { parsePrice } = await import('./snapp-device.js');
  const data = parsePrice({ data: { ttl: 60, services: [
    { id: 1, info: { name: 'اسنپ' }, price: { final: 1_000_000 }, flexi: { is_upfront_enabled: true, config: { default_step: 0 },
      prices: [{ step: -1, final: 900_000 }, { step: 0, final: 1_000_000 }, { step: 1, final: 1_150_000 }] } },
    { id: 24, info: { name: 'اشتراکی' }, price: { final: 600_000 } },
    { id: 31, info: { name: 'بین‌شهری' }, price: { final: 9_000_000 } },
  ] } });
  const block = snappPriceBlock({ ...data, retrievedAt: new Date().toISOString(), sessionKind: 'user' }, { onRequest: () => {} });
  assert.ok(button(block, 'درخواست اشتراکی'), 'the shared ride can be requested');
  assert.equal(findAll(block, n => n.tagName === 'button' && /بین‌شهری/.test(n.textContent)).length, 0);

  const sent = [];
  const api = {
    snappRequestAvailable: true,
    snappPrice: async () => ({ ...data, retrievedAt: new Date().toISOString() }),
    snappRequest: async (...args) => { sent.push(args); return { status: 'requested' }; },
  };
  const store = { snappSession: () => ({ access: 'a', refresh: 'r', deviceId: 'd' }), setSnappSession() {} };
  const from = { lat: 36.29, lon: 59.6 }, to = { lat: 36.31, lon: 59.62 };
  const request = createSnappRequest({ api, store, service: data.services[0], from, to, onClose() {} });
  await request.quote();
  const range = findAll(request.el, n => n.tagName === 'input')[0];
  assert.ok(range, 'the slider is shown');
  assert.match(request.el.textContent, /۱۰۰٬۰۰۰ تومان/);
  await range.dispatch('input', '2');
  assert.match(request.el.textContent, /۱۱۵٬۰۰۰ تومان/);
  assert.match(request.el.textContent, /بیشتر/);
  assert.doesNotMatch(request.el.textContent, /۳۶٫|36\.29/, 'no coordinates on the sheet');
  const confirm = button(request.el, 'درخواست اسنپ');
  assert.equal(confirm.disabled, false, 'the quote enabled the button');
  confirm.removeAttribute('disabled'); // the test DOM does not mirror the property onto the attribute as a browser does
  await confirm.dispatch('click');
  assert.deepEqual(sent[0].slice(2), [1, store.snappSession(), 1]);
});

test('Android: the slider step and other ride types go with the request from the device', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const bodies = [];
  const native = { version: () => 3, snappRequest(id, key, body) { bodies.push(JSON.parse(body)); window.__besrahSnappDone(id, 200, '{}'); } };
  const snapp = withDeviceSnapp({}, native);
  const from = { lat: 36.297, lon: 59.606 }, to = { lat: 36.31, lon: 59.62 };
  await snapp.snappRequest(from, to, 24, { access: 'x' }, -1);
  assert.equal(bodies[0].service_type, 24);
  assert.equal(bodies[0].flexi_step, -1);
  await assert.rejects(snapp.snappRequest(from, to, 31, { access: 'x' }));
  assert.equal(bodies.length, 1);
});

test('the slider has every step Snapp sends: the lowest price is the lowest of Snapp, not its default', async t => {
  installFoodDom(t);
  const { parseFlexi } = await import('./snapp-device.js');
  const prices = Array.from({ length: 41 }, (_, i) => ({ step: (i - 20) * 5, final: 1_000_000 + (i - 20) * 10_000 }));
  const f = parseFlexi({ is_upfront_enabled: true, config: { default_step: 0 }, prices });
  assert.equal(f.steps.length, 41);
  assert.deepEqual(f.steps[0], { step: -100, priceToman: 80_000 });
  assert.equal(f.defaultStep, 0);
  assert.equal(parseFlexi({ is_upfront_enabled: true, config: { default_step: -500 }, prices }).defaultStep, -100);
});

test('after a request the ride state is followed: searching with Snapp’s text, the driver, cancel; polling stops at the end', async t => {
  installFoodDom(t);
  const { rideTracker } = await import('./ui/snapp-link.js');
  const { parseRide } = await import('./snapp-device.js');
  const answers = [
    { phase: 'none', state: null, rideId: null, driver: null, messages: [] },
    parseRide({ data: { started_ride: { ride_info: { ride_id: 'r1', current_state: 1 } } } }, { data: { events: [{ type: 'passenger_waiting_message', data: { ride_id: 'r1', messages: ['درخواست سفر را به ۸ رانندهٔ نزدیکتان ارسال کرده‌ایم...'] } }] } }),
    parseRide({ data: { ride: { ride_info: { ride_id: 'r1', current_state: 2 }, driver: { driver_name: 'رضا', vehicle_model: 'سمند' } } } }),
  ];
  const cancels = [];
  const api = { snappRideStatus: async () => answers.shift() ?? answers.at(-1), snappRideCancel: async (_s, id, state) => { cancels.push([id, state]); return { status: 'cancelled' }; } };
  const store = { snappSession: () => ({ access: 'a'.repeat(40) }) };
  const queued = [];
  let clock = 0;
  const tr = rideTracker({ api, store, now: () => clock, setTimer: fn => { queued.push(fn); return queued.length; }, clearTimer: () => {} });
  const text = () => findAll(tr.el, () => true).map(n => n.textContent).join(' ');
  tr.start(); await flushView();
  assert.match(text(), /در حال ثبت درخواست/);
  clock = 65_000; await queued.shift()(); await flushView();
  assert.match(text(), /در جست‌وجوی راننده/); assert.match(text(), /به ۸ رانندهٔ نزدیکتان ارسال/); assert.match(text(), /۱:۰۵/); assert.match(text(), /اسنپ در حال پیدا کردن راننده/);
  const cancel = findAll(tr.el, n => n.tagName === 'button')[0];
  assert.equal(cancel.hidden, false);
  await queued.shift()(); await flushView();
  assert.match(text(), /راننده پیدا شد/); assert.match(text(), /رضا/); assert.match(text(), /سمند/);
  await cancel.dispatch('click'); await flushView();
  assert.deepEqual(cancels, [['r1', 2]]);
  assert.match(text(), /سفر لغو شد/);
  assert.equal(tr.last.phase, 'cancelled');
});

test('parseRide in the app reads Snapp’s ride the same way as the server', async () => {
  const { parseRide, cancelStep } = await import('./snapp-device.js');
  assert.deepEqual(parseRide({ data: { started_ride: { ride_info: { ride_id: 7, current_state: 4 } } } }), { phase: 'boarded', state: 4, rideId: '7', driver: null, messages: [], price: null });
  assert.equal(parseRide({}).phase, 'none');
  assert.equal(cancelStep(1), 'waiting'); assert.equal(cancelStep(2), 'inride'); assert.equal(cancelStep(5), null);
});

// ── What a linked account adds (read-only): Snapp map search with gates, saved places, cancel heads-up, driver rating. ──
const MAP_SEARCH = { predictions: [
  { name: 'بیمارستان نمونه', structured_formatting: { main_text: 'بیمارستان نمونه', secondary_text: 'مشهد، محله نمونه' }, type: 'amenity:hospital',
    location: { latitude: '36.2885', longitude: '59.5904' }, distance: 1675, gateways: [{ location: { latitude: 36.29044, longitude: 59.59611 }, name: 'درِ شرقی' }] },
  { name: 'غلط‌یاب', type: 'smapp:autocorrection', location: { latitude: '36.3', longitude: '59.6' } },
] };

test('Snapp account parsers in the app read the same as the server', async () => {
  const { parseMapSearch, parseSavedPlaces, parseHeadsup, parseDriverInfo } = await import('./snapp-device.js');
  assert.deepEqual(parseMapSearch(MAP_SEARCH), [{ name: 'بیمارستان نمونه', lat: 36.2885, lon: 59.5904, precision: 'poi', source: 'snapp_map', category: 'بیمارستان', icon: 'hospital',
    area: 'مشهد، محله نمونه', distanceM: 1675, gates: [{ name: 'درِ شرقی', lat: 36.29044, lon: 59.59611 }] }]);
  assert.deepEqual(parseSavedPlaces({ data: { places: [{ name: 'خونه', location: { lat: 36.31, lng: 59.55, formatted_address: 'مشهد' } }, { name: 'x', location: { lat: 48, lng: 2 } }] } }),
    [{ name: 'خونه', lat: 36.31, lon: 59.55, address: 'مشهد' }]);
  assert.deepEqual(parseHeadsup({ data: { progress_display: { title: 'راننده در راه است', content: 'لغو نکنید', progress: 10 } } }), { title: 'راننده در راه است', content: 'لغو نکنید', progress: 10 });
  assert.deepEqual(parseDriverInfo({ data: { driver_info: { rating: 4.56, age: '۳ سال', finish_rides: '', photo_url: 'x', driver_badge: { badges: [{ title: 'ماشین تمیز' }] } } } }),
    { rating: 4.6, rides: null, tenure: '۳ سال', badges: ['ماشین تمیز'] });
});

test('Android bridge 5 reads the account from the phone; older builds go through the server, session not kept', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const sent = [];
  const native = { version: () => 5, snappRequest(id, key, body, bearer, extra) {
    sent.push({ key, bearer, extra, body: body ? JSON.parse(body) : null });
    const res = key === 'map-search' ? MAP_SEARCH : key === 'saved-places' ? { data: { places: [] } } : key === 'ride-headsup' ? { data: { progress_display: { title: 't' } } } : { data: { driver_info: { rating: 5 } } };
    setImmediate(() => globalThis.window.__besrahSnappDone(id, 200, JSON.stringify(res))); } };
  const server = { snappPlaces: async () => ({ schemaVersion: 1, places: ['server'] }), snappConfig: async () => ({ clientId: 'c', clientSecret: 's', captchaClient: 'k', mapKey: '0123456789abcdef0123456789abcdef' }) };
  const device = withDeviceSnapp(server, native);
  const r = await device.snappPlaces(SESSION, 'بیمارستان', { lat: 36.297, lon: 59.606 });
  assert.equal(r.places[0].gates[0].name, 'درِ شرقی');
  const q = new URLSearchParams(sent[0].extra);
  assert.deepEqual([sent[0].key, sent[0].bearer, q.get('input'), q.get('gps_location')], ['map-search', SESSION.access, 'بیمارستان', '36.29700,59.60600']);
  assert.match(sent[0].extra, /^[A-Za-z0-9%._,=&+-]+$/);   // what the Java side accepts
  assert.deepEqual(sent[0].body, { mapKey: '0123456789abcdef0123456789abcdef' });   // from Besrah's config, not the code
  await assert.rejects(withDeviceSnapp({ ...server, snappConfig: async () => ({}) }, native).snappPlaces(SESSION, 'q'));
  assert.equal((await device.snappRideHeadsup(SESSION, 'SNP-1')).headsup.title, 't');
  assert.equal((await device.snappRideDriver(SESSION, 'SNP-1')).driver.rating, 5);
  await assert.rejects(device.snappRideDriver(SESSION, '../x'));
  assert.deepEqual((await withDeviceSnapp(server, { ...native, version: () => 4 }).snappPlaces(SESSION, 'q')).places, ['server']);
});

test('place search with a linked Snapp: Snapp’s results (with gates) join ours; a gate can be chosen as the point', async () => {
  const { mergePlaces } = await import('./views/trip.js');
  const station = { name: 'ایستگاه شریعتی', lat: 36.3, lon: 59.6, precision: 'station' };
  const ownDup = { name: 'بیمارستان نمونه', lat: 36.2886, lon: 59.5905, precision: 'poi' }, ownOther = { name: 'جای دیگر', lat: 36.35, lon: 59.5, precision: 'poi' };
  const snapp = [{ name: 'بیمارستان نمونه', lat: 36.2885, lon: 59.5904, precision: 'poi', source: 'snapp_map', gates: [] }];
  assert.deepEqual(mergePlaces(snapp, [station, ownDup, ownOther]).map(p => p.name), ['ایستگاه شریعتی', 'بیمارستان نمونه', 'جای دیگر']);
  assert.equal(mergePlaces(snapp, [ownDup])[0].source, 'snapp_map');
});

test('ride tracker: the accepted driver’s rating, and Snapp’s heads-up before cancelling (second tap cancels)', async t => {
  installFoodDom(t);
  const { rideTracker } = await import('./ui/snapp-link.js');
  const accepted = { phase: 'accepted', state: 2, rideId: 'r2', driver: { name: 'رضا', vehicle: 'سمند', plateImage: null }, messages: [], price: null };
  const cancels = [];
  const api = { snappRideStatus: async () => accepted, snappRideCancel: async (_s, id, st) => { cancels.push([id, st]); return { status: 'cancelled' }; },
    snappRideDriver: async () => ({ schemaVersion: 1, driver: { rating: 4.6, tenure: '۳ سال', rides: null, badges: ['ماشین تمیز'] } }),
    snappRideHeadsup: async () => ({ schemaVersion: 1, headsup: { title: 'راننده ۷ دقیقه پیش راه افتاده است', content: 'از لغو غیرضروری خودداری کنید.', progress: 10 } }) };
  const store = { snappSession: () => SESSION };
  const tr = rideTracker({ api, store, setTimer: () => 1, clearTimer: () => {} });
  const text = () => findAll(tr.el, () => true).map(n => n.textContent).join(' ');
  tr.start(); await flushView(); await flushView();
  assert.match(text(), /امتیاز ۴.۶ از ۵ · ۳ سال در اسنپ · ماشین تمیز/);
  const [cancel, keep] = findAll(tr.el, n => n.tagName === 'button');
  await cancel.dispatch('click'); await flushView();
  assert.deepEqual(cancels, []);
  assert.match(text(), /راننده ۷ دقیقه پیش راه افتاده است/); assert.equal(cancel.textContent, 'بله، سفر لغو شود'); assert.equal(keep.hidden, false);
  await keep.dispatch('click'); await flushView();
  assert.equal(keep.hidden, true); assert.match(cancel.textContent, /ممکن است هزینه داشته باشد/);
  await cancel.dispatch('click'); await flushView(); await cancel.dispatch('click'); await flushView();
  assert.deepEqual(cancels, [['r2', 2]]);
});

test('Snapp’s saved places: kind guessed from the name', async () => {
  const { guessKind } = await import('./views/places.js');
  assert.deepEqual(['خونهٔ ما', 'شرکت', 'دانشگاه فردوسی', 'مترو'].map(n => guessKind(n)), ['home', 'work', 'uni', 'other']);
  assert.equal(guessKind('خونه ۲', [{ kind: 'home' }]), 'other');
});

test('after a driver accepts, the tracker follows the driver’s position for the map and shows Snapp’s arrival time; stopping clears it', async t => {
  installFoodDom(t);
  const { rideTracker } = await import('./ui/snapp-link.js');
  const { parseDriverLocation } = await import('./snapp-device.js');
  assert.deepEqual(parseDriverLocation({ data: { location: { lat: 36.29, lng: 59.61, bearing: 271.6, timestamp: 1796618700 }, eta: { formatted: '۵ دقیقه' }, state: 2 } }),
    { lat: 36.29, lon: 59.61, bearing: 272, eta: '۵ دقیقه', etaS: null, timestamp: 1796618700 });
  assert.equal(parseDriverLocation({ data: { location: null } }), null);
  const phases = [
    { phase: 'searching', state: 1, rideId: 'r3', driver: null, messages: [] },
    { phase: 'accepted', state: 2, rideId: 'r3', driver: { name: 'رضا', vehicle: null, plateImage: null }, messages: [] },
    { phase: 'finished', state: 5, rideId: 'r3', driver: null, messages: [] },
  ];
  let asked = 0;
  const api = { snappRideStatus: async () => phases.shift(), snappDriverLocation: async (_s, id) => { asked++; assert.equal(id, 'r3'); return { schemaVersion: 1, location: { lat: 36.29, lon: 59.61, bearing: 90, eta: '۵ دقیقه' } }; } };
  const seen = [], queued = [];
  const tr = rideTracker({ api, store: { snappSession: () => SESSION }, setTimer: fn => { queued.push(fn); return 1; }, clearTimer: () => {}, onDriverLocation: l => seen.push(l) });
  const text = () => findAll(tr.el, () => true).map(n => n.textContent).join(' ');
  tr.start(); await flushView();
  assert.equal(asked, 0, 'no position while searching');
  await queued.shift()(); await flushView();
  assert.equal(asked, 1); assert.deepEqual(seen.at(-1), { lat: 36.29, lon: 59.61, bearing: 90, eta: '۵ دقیقه', phase: 'accepted', etaMin: 5 });
  assert.match(text(), /راننده ۵ دقیقهٔ دیگر می‌رسد/);
  assert.match(text(), /حدود ساعت/);
  await queued.shift()(); await flushView();
  assert.equal(seen.at(-1), null, 'the driver leaves the map when the ride ends');
});

test('the map and search speak Persian only: Latin-only names are left out or take their Persian alternative', async () => {
  const { persianPlaces, isPersian } = await import('./persian.js');
  assert.equal(isPersian('Bank Mellat'), false); assert.equal(isPersian('بانک ملت'), true);
  const out = persianPlaces([
    { name: 'Hotel dorsa', lat: 1, lon: 1 },
    { name: 'vam_resalat', alt: 'وام رسالت', lat: 1, lon: 1 },
    { name: 'بیمارستان امام رضا', area: 'Ahmadabad', category: 'بیمارستان', gates: [{ name: 'Gate A', lat: 1, lon: 1 }, { name: 'درِ اصلی', lat: 1, lon: 1 }], lat: 1, lon: 1 },
  ]);
  assert.deepEqual(out.map(p => p.name), ['وام رسالت', 'بیمارستان امام رضا']);
  assert.equal(out[1].area, ''); assert.equal(out[1].category, 'بیمارستان');
  assert.deepEqual(out[1].gates.map(g => g.name), ['ورودی ۱', 'درِ اصلی']);
});
