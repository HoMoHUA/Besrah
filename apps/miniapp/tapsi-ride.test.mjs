// The person's own Tapsi: sign-in, a request with Tapsi's price-offer steps, the ride (driver, plate, phone), cancelling free
// while searching and with Tapsi's reasons after a driver took it, and «اسنپ و تپسی با هم» withdrawing the slower request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from './store.js';
import { createTapsiLinkCard, createTapsiRequest, tapsiTracker } from './ui/tapsi-ride.js';
import { createRideTogether } from './ui/ride-together.js';
import { tapsiPriceBlock } from './ui/tapsi-link.js';
import { installFoodDom, flushView, findAll, button } from './test-support/food-dom.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const jwt = c => `${c.repeat(12)}.${c.repeat(12)}.${c.repeat(12)}`;
const SESSION = { accessToken: jwt('a'), refreshToken: jwt('r') };
const RIDE = '6b16e1e6a26a62333f9d92bf', BATCH = '014db2e9-dabf-4121-9af5-440c2760a835';
const from = { lat: 36.33885, lon: 59.52185 }, to = { lat: 36.3297, lon: 59.5374 };
const PRICE = { schemaVersion: 1, source: 'tapsi_live', sessionKind: 'user', retrievedAt: new Date().toISOString(), ttlS: 60, services: [
  { key: 'STANDARD', name: 'تپسی عادی', group: 'car', enabled: true, priceToman: 77000, priceHighToman: 93000, subtitle: 'پایان سفر: ۱۹:۰۷', steps: 3, stepPrices: [77000, 85000, 93000], defaultStep: 0 },
  { key: 'WAIT_AND_SHARE', name: 'باهمسفر', group: 'car', enabled: true, priceToman: 54000, priceHighToman: null, subtitle: 'تا ۱۵ دقیقه صبر کنید', steps: 1, stepPrices: [54000], defaultStep: 0 }] };
const linked = () => { const store = createStore(memoryStorage()); store.setTapsiSession(SESSION, '4567'); return store; };
const ACCEPTED = { rideId: RIDE, phase: 'accepted', status: 'DRIVER_ASSIGNED', statusText: 'سفیر در راه است', priceToman: 85000, driverEtaMin: 4,
  driver: { name: 'علی رضایی', phone: '09121234567', vehicle: 'پراید سفید', plate: '۱۵ ت ۱۱۶ - ایران ۱۲', lat: 36.337, lon: 59.52, bearing: 10 } };

test('«حساب تپسی»: number, SMS code, and the session stays on this device', async t => {
  installFoodDom(t);
  const calls = [];
  const store = createStore(memoryStorage());
  const api = {
    tapsiOtp: async (phone, loginId) => { calls.push(['otp', phone, loginId]); return { schemaVersion: 1, status: 'code_sent', loginId: 'sess-123456', resendAfterS: 120, captcha: null }; },
    tapsiVerify: async (loginId, code) => { calls.push(['verify', loginId, code]); return { schemaVersion: 1, status: 'ok', session: SESSION }; },
  };
  const card = createTapsiLinkCard({ api, store });
  const phone = findAll(card.el, n => n.tagName === 'input')[0];
  await phone.dispatch('input', '۰۹۱۲۱۲۳۴۵۶۷');
  await button(card.el, 'دریافت کد پیامک').dispatch('click'); await flushView();
  assert.match(card.el.textContent, /کد پیامک تپسی برای شما فرستاده شد/);
  assert.match(card.el.textContent, /کد تازه \(۱۲۰ ثانیه\)/);
  const code = findAll(card.el, n => n.tagName === 'input')[0];
  code.value = '12345';
  await button(card.el, 'ورود به تپسی').dispatch('click'); await flushView();
  assert.deepEqual(calls, [['otp', '09121234567', null], ['verify', 'sess-123456', '12345']]);
  assert.deepEqual(store.tapsiSession(), SESSION);
  assert.match(card.el.textContent, /وصل است \(شمارهٔ …۴۵۶۷\)/);
  await button(card.el, 'قطع اتصال').dispatch('click');
  assert.equal(store.tapsiSession(), null);
});

test('price block: «درخواست» per service only with a linked account', t => {
  installFoodDom(t);
  const asked = [];
  const block = tapsiPriceBlock(PRICE, { onRequest: s => asked.push(s.key) });
  button(block, 'درخواست تپسی عادی').dispatch('click');
  button(block, 'درخواست تپسی باهمسفر').dispatch('click');
  assert.deepEqual(asked, ['STANDARD', 'WAIT_AND_SHARE']);
  assert.match(block.textContent, /با حساب تپسی شما/);
  const open = tapsiPriceBlock({ ...PRICE, sessionKind: 'shared' });
  assert.equal(findAll(open, n => n.tagName === 'button' && /^درخواست/.test(n.textContent)).length, 0);
  assert.match(open.textContent, /حساب تپسی را در پروفایل وصل کنید/);
});

test('request: Tapsi\'s price-offer step goes with the request; while searching «لغو درخواست» withdraws it for free', async t => {
  installFoodDom(t);
  const store = linked(), sent = [], cancels = [];
  let status = { schemaVersion: 1, ride: { rideId: RIDE, phase: 'searching', status: 'FINDING_DRIVER', priceToman: 85000, driver: null } };
  const api = {
    tapsiPrice: async (f, tt, signal, session) => { assert.deepEqual(session, SESSION); return PRICE; },
    tapsiRequest: async (...a) => { sent.push(a); return { schemaVersion: 1, rideId: RIDE, batchId: BATCH, phase: 'searching', priceToman: 85000, code: 'TP30-4H5IJ8GBLU', statusText: null }; },
    tapsiRideStatus: async () => status,
    tapsiRideCancel: async (...a) => { cancels.push(a); return { schemaVersion: 1, status: 'cancelled' }; },
  };
  const r = createTapsiRequest({ api, store, service: PRICE.services[0], from, to });
  await r.quote();
  assert.match(r.el.textContent, /۷۷٬۰۰۰ تومان/);
  const range = findAll(r.el, n => n.tagName === 'input' && n.getAttribute('type') === 'range')[0];
  assert.ok(range, 'the price slider is shown');
  await range.dispatch('input', String(Number(range.value) + 1));
  assert.match(r.el.textContent, /۸۵٬۰۰۰ تومان/); assert.match(r.el.textContent, /راننده زودتر پیدا می‌شود/);
  assert.doesNotMatch(r.el.textContent, /36\.|۳۶٫/, 'no coordinates on the sheet');
  const confirm = findAll(r.el, n => n.tagName === 'button' && n.classList?.contains?.('rpk__cta'))[0];
  confirm.removeAttribute('disabled');
  await confirm.dispatch('click'); await flushView(); await flushView();
  assert.deepEqual(sent[0].slice(1), [from, to, 'STANDARD', 1]);
  assert.match(r.el.textContent, /کد سفر TP30-4H5IJ8GBLU/);
  assert.match(r.el.textContent, /تپسی در حال پیدا کردن راننده است/);
  await button(r.el, 'لغو درخواست').dispatch('click'); await flushView();
  assert.deepEqual(cancels[0].slice(1), [RIDE, BATCH, 'searching', null]);
  assert.match(r.el.textContent, /سفر لغو شد/);
  r.close();
});

test('a driver took the ride: name, car, plate, call button; cancel shows Tapsi\'s warning and reasons, then cancels with the chosen one', async t => {
  installFoodDom(t);
  const store = linked(), cancels = [], timers = [];
  const api = {
    tapsiRideStatus: async () => ({ schemaVersion: 1, ride: ACCEPTED }),
    tapsiCancelReasons: async () => ({ schemaVersion: 1, reasons: [{ key: 'DRIVER_LATE', text: 'راننده دیر کرد' }, { key: 'CHANGED_MIND', text: 'منصرف شدم' }], warning: 'هزینهٔ لغو — ۱۰٬۰۰۰ تومان' }),
    tapsiRideCancel: async (...a) => { cancels.push(a); return { schemaVersion: 1, status: 'cancelled' }; },
  };
  const seen = [];
  const tr = tapsiTracker({ api, store, ride: { rideId: RIDE, batchId: BATCH, phase: 'searching' }, setTimer: (f) => { timers.push(f); return timers.length; }, clearTimer() {}, onPhase: p => seen.push(p) });
  tr.start(); await flushView(); await flushView();
  const text = tr.el.textContent;
  assert.match(text, /راننده پیدا شد و در راه است/);
  assert.match(text, /علی رضایی/); assert.match(text, /پراید سفید/); assert.match(text, /پلاک/);
  assert.match(text, /راننده ۴ دقیقهٔ دیگر می‌رسد/); assert.match(text, /۸۵٬۰۰۰ تومان/);
  assert.equal(findAll(tr.el, n => n.tagName === 'a')[0].getAttribute('href'), 'tel:09121234567');
  assert.deepEqual(seen, ['searching', 'accepted']);
  await button(tr.el, 'لغو سفر (پس از پذیرش راننده ممکن است هزینه داشته باشد)').dispatch('click'); await flushView();
  assert.match(tr.el.textContent, /هزینهٔ لغو — ۱۰٬۰۰۰ تومان/); assert.match(tr.el.textContent, /منصرف شدم/);
  assert.equal(cancels.length, 0, 'the first tap only asks');
  const radios = findAll(tr.el, n => n.tagName === 'input');
  await radios[1].dispatch('change');
  await button(tr.el, 'بله، سفر لغو شود').dispatch('click'); await flushView();
  assert.deepEqual(cancels[0].slice(1), [RIDE, BATCH, 'accepted', 'CHANGED_MIND']);
  assert.match(tr.el.textContent, /سفر لغو شد/);
});

test('«اسنپ و تپسی با هم»: one confirm sends both; when Tapsi finds a driver, Snapp\'s still-searching request is withdrawn', async t => {
  installFoodDom(t);
  const store = linked();
  store.setSnappSession({ access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' }, '1234');
  const log = [];
  let tapsiPhase = 'searching';
  const api = {
    snappRequestAvailable: true,
    snappPrice: async () => ({ schemaVersion: 1, retrievedAt: new Date().toISOString(), ttlS: 60, services: [{ id: 1, name: 'اسنپ', priceToman: 90000, enabled: true }] }),
    snappRequest: async () => { log.push('snapp:request'); return { status: 'requested' }; },
    snappRideStatus: async () => ({ phase: 'searching', rideId: 'snapp-ride-1', state: 1, messages: [] }),
    snappRideCancel: async (s, id) => { log.push(`snapp:cancel:${id}`); return { ok: true }; },
    tapsiPrice: async () => PRICE,
    tapsiRequest: async () => { log.push('tapsi:request'); return { schemaVersion: 1, rideId: RIDE, batchId: BATCH, phase: 'searching', priceToman: 77000 }; },
    tapsiRideStatus: async () => ({ schemaVersion: 1, ride: tapsiPhase === 'accepted' ? ACCEPTED : { rideId: RIDE, phase: 'searching', status: 'FINDING_DRIVER' } }),
    tapsiRideCancel: async () => { log.push('tapsi:cancel'); return { schemaVersion: 1, status: 'cancelled' }; },
  };
  const both = createRideTogether({ api, store, snappService: { id: 1, name: 'اسنپ' }, tapsiService: PRICE.services[0], from, to, fromName: 'خانه', toName: 'کار' });
  await both.quote();
  const go = button(both.el, 'تأیید و ارسال به اسنپ و تپسی');
  assert.equal(go.disabled, false);
  go.removeAttribute('disabled');
  await go.dispatch('click'); await flushView(); await flushView(); await flushView();
  assert.deepEqual(log.slice(0, 2).sort(), ['snapp:request', 'tapsi:request']);
  assert.match(both.el.textContent, /هر دو درخواست ثبت شد/);
  // Tapsi finds a driver on its next poll
  tapsiPhase = 'accepted';
  both.parts.tapsi.tracker.stop(); both.parts.tapsi.tracker.start();
  await flushView(); await flushView(); await flushView(); await flushView();
  assert.ok(log.includes('snapp:cancel:snapp-ride-1'), log.join(','));
  assert.ok(!log.includes('tapsi:cancel'));
  assert.match(both.el.textContent, /تپسی راننده پیدا کرد؛ درخواست اسنپ بدون هزینه لغو شد/);
  both.close();
});
