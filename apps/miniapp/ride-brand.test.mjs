// Ways of travelling in their own marks, opening Snapp/Tapsi on a trip, the bus's own arrival on a bus leg, a bus stop's
// live arrivals, and asking Snapp and Tapsi at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { brandMark, geoIntentLink, openRideApp, tapsiTripLink } from './ui/ride-brand.js';
import { createBusStopPanel, arrivalTime } from './ui/bus-stop.js';
import { timeline, busArrivalText, clockAt, createTripView } from './views/trip.js';
import { createStore } from './store.js';
import { installFoodDom, flushView, findAll, button } from './test-support/food-dom.mjs';

const from = { lat: 36.297312, lon: 59.588 }, to = { lat: 36.31, lon: 59.565 };

test('marks: operator logos for Snapp, Tapsi, metro and bus; icons for the car and walking', t => {
  installFoodDom(t);
  for (const [kind, logo] of [['snapp', 'snapp'], ['tapsi', 'tapsi'], ['metro', 'metro-mashhad'], ['bus', 'bus-mashhad']]) {
    const m = brandMark(kind);
    assert.match(m.className, new RegExp(`ride-mark--${kind}`));
    assert.equal(findAll(m, n => n.tagName === 'img')[0].getAttribute('src'), `assets/brands/${logo}.png`);
  }
  assert.equal(findAll(brandMark('car'), n => n.tagName === 'img').length, 0);
  assert.ok(findAll(brandMark('car'), n => n.className.includes('hms-car_fill')).length);
});

test('opening Snapp: straight into the app inside Besrah Android, the geo intent on an Android browser, the web app elsewhere', t => {
  installFoodDom(t);
  const opened = [];
  const open = u => opened.push(u);
  const calls = [];
  globalThis.window.BesrahNative = { openRideApp: (...a) => { calls.push(a); return true; } };
  assert.equal(openRideApp('snapp', { from, to, label: 'حرم' }, { open }), 'app');
  assert.deepEqual(calls, [['snapp', to.lat, to.lon, 'حرم']]);
  assert.deepEqual(opened, []);
  // the app is not installed: the link takes over
  globalThis.window.BesrahNative = { openRideApp: () => false };
  globalThis.navigator.userAgent = 'Mozilla/5.0 (Linux; Android 14) Telegram';
  assert.equal(openRideApp('snapp', { to, label: 'حرم (ورودی)' }, { open }), 'intent');
  assert.equal(opened.at(-1), geoIntentLink('snapp', to, 'حرم (ورودی)'));
  assert.match(opened.at(-1), /^intent:36\.310000,59\.565000\?q=36\.310000%2C59\.565000\(%D8%AD%D8%B1%D9%85%20%D9%88%D8%B1%D9%88%D8%AF%DB%8C\)#/);
  assert.match(opened.at(-1), /#Intent;scheme=geo;package=cab\.snapp\.passenger;S\.browser_fallback_url=https%3A%2F%2Fapp\.snapp\.taxi%2F;end$/);
  delete globalThis.window.BesrahNative;
  globalThis.navigator.userAgent = 'Mozilla/5.0 (X11; Linux x86_64)';
  assert.equal(openRideApp('snapp', { to }, { open }), 'web');
  assert.equal(opened.at(-1), 'https://app.snapp.taxi/');
  // Tapsi: its own page with the whole trip (longitude first), never a destination-only point
  globalThis.window.BesrahNative = { openRideApp: () => assert.fail('Tapsi gets the whole trip link') };
  assert.equal(openRideApp('tapsi', { from, to }, { open }), 'web_trip');
  assert.equal(opened.at(-1), tapsiTripLink(from, to));
  assert.equal(decodeURIComponent(opened.at(-1)), 'https://app.tapsi.cab/preview?origin=[59.588,36.297312]&destinations=[[59.565,36.31]]');
});

const busTrip = basis => ({ leaveAt: '16:50', legs: [
  { type: 'walk', from: 'مبدأ', to: 'ایستگاه الف', durationS: 300, distanceM: 380, basis: 'routed', straightLineM: 300 },
  { type: 'bus', line: '38', toward: 'پایانه', from: 'الف', to: 'ب', stops: 9, station: 4053, waitS: 600, waitAtStopS: 300, waitBasis: basis, durationS: 1500, basis: 'assumption' },
  { type: 'walk', from: 'ایستگاه ب', to: 'مقصد', durationS: 240, distanceM: 300, basis: 'routed', straightLineM: 250 }] });

test('bus leg: when the bus reaches the boarding stop, from the leave time, the walk and the wait; and when each leg starts', () => {
  const o = busTrip('live'), at = timeline(o);
  assert.deepEqual(at.map(a => clockAt(a.start)), ['۱۶:۵۰', '۱۶:۵۵', '۱۷:۲۵']);
  assert.equal(clockAt(at[1].busAt), '۱۷:۰۰');
  assert.equal(busArrivalText(o.legs[1], at[1]), 'اتوبوس حدود ساعت ۱۷:۰۰ به ایستگاه می‌رسد (زندهٔ سامانهٔ شهرداری)');
  assert.match(busArrivalText({ waitBasis: 'next_estimate' }, at[1]), /اتوبوس بعدی حدود ساعت ۱۷:۰۰ می‌رسد \(تخمینی\)/);
  assert.match(busArrivalText({ waitBasis: 'estimate' }, at[1]), /گزارش نشده؛ حدود ساعت ۱۷:۰۰ حساب شده \(میانگین شهری\)/);
  // an unknown leave time or wait stops the clock: no invented times
  assert.equal(busArrivalText(o.legs[1], timeline({ ...o, leaveAt: null })[1]), null);
  const noWait = { ...o, legs: [o.legs[0], { ...o.legs[1], waitAtStopS: undefined }, o.legs[2]] };
  assert.deepEqual(timeline(noWait).map(a => a.start === null), [false, false, true]);
  assert.equal(clockAt(timeline({ leaveAt: '23:50', legs: [{ type: 'walk', durationS: 1200 }, { type: 'walk', durationS: 60 }] })[1].start), '۰۰:۱۰');
});

test('bus stop: live arrivals roll in, unknown ones say so, refresh every 30 s while open, stop when closed', async t => {
  installFoodDom(t);
  let n = 0;
  const answers = [
    { status: 'ok', arrivals: [{ line: '38', destination: 'پایانه زکریا', etaMin: 6, state: 'live', bus: { ageS: 20 } }, { line: '85', destination: null, etaMin: null, state: 'no_bus', bus: null }] },
    { status: 'ok', arrivals: [{ line: '38', destination: 'پایانه زکریا', etaMin: 0, state: 'live', bus: { ageS: 90 } }] },
  ];
  const api = { busEta: async station => { assert.equal(station, 4053); return answers[Math.min(n++, 1)]; } };
  const timers = [];
  const planned = [];
  const panel = createBusStopPanel({ api, stop: { number: 4053, name: 'ایستگاه چهارراه شهدا', lat: 36.29, lon: 59.6 }, onPlan: (s, k) => planned.push(k),
    setTimer: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimer: () => {} });
  await flushView();
  const text = () => panel.el.textContent;
  assert.match(text(), /ایستگاه چهارراه شهدا/); assert.match(text(), /شمارهٔ ۴۰۵۳/);
  assert.match(text(), /۳۸به پایانه زکریاموقعیت اتوبوس چند ثانیه پیش۶ دقیقه/);
  assert.match(text(), /۸۵خط ۸۵گزارش نشده/);
  assert.equal(timers.at(-1).ms, 30_000);
  await timers.at(-1).f(); await flushView();
  assert.match(text(), /در حال رسیدن/); assert.doesNotMatch(text(), /۸۵/);
  assert.ok(findAll(panel.el, x => x.className.includes('is-now')).length);
  await button(panel.el, 'مسیر تا این ایستگاه').dispatch('click');
  assert.deepEqual(planned, ['to']);
  panel.close();
  const before = n;
  await timers.at(-1).f();
  assert.equal(n, before, 'nothing is asked after closing');
  assert.equal(arrivalTime({ state: 'stale' }), 'موقعیت قدیمی');
});

test('trip: a bus leg names its boarding stop (opens its live arrivals) and when the bus comes; Snapp and Tapsi side by side, and both at once', async t => {
  installFoodDom(t);
  const store = createStore((() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })());
  store.setSnappSession({ access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' }, '4567');
  const bus = { id: 'b', kind: 'bus', title: 'اتوبوس خط 38', leaveAt: '16:50', leaveEpoch: 1, arriveAt: '17:30', arriveEpoch: 2, totalS: 2400, ...busTrip('live'), ifMissed: null, notes: [] };
  const sheets = [];
  const sheet = { open: (el, o) => sheets.push({ el, o }), close() {} };
  const api = {
    async places() { return { places: [], geocoder: 'ok' }; },
    async trip() { return { status: 'ok', options: [bus], decision: null, disclaimers: [] }; },
    async snappPrice() { return { schemaVersion: 1, sessionKind: 'user', retrievedAt: '2026-12-07T10:00:00Z', ttlS: 60, services: [{ id: 1, name: 'اسنپ', priceToman: 193000, enabled: true }] }; },
    async tapsiPrice() { return { schemaVersion: 1, retrievedAt: '2026-12-07T10:00:00Z', services: [{ key: 'STANDARD', name: 'تپسی عادی', group: 'car', enabled: true, priceToman: 205000, priceHighToman: 266000 }] }; },
    snappRequest: async () => ({ status: 'requested' }),
    busEta: async () => ({ status: 'ok', arrivals: [] }),
  };
  const opened = [];
  globalThis.window.Telegram = { WebApp: { openLink: u => opened.push(u) } };
  const view = createTripView({ actions: { back() {}, go() {} }, store, sheet, state: { get: () => ({ stations: [{ name: 'کوثر', lat: 36.3, lon: 59.6, lines: [1] }, { name: 'شریعتی', lat: 36.29, lon: 59.61, lines: [1, 2] }], order: ['کوثر', 'شریعتی'] }) }, api });
  view.onShow({});
  const selects = findAll(view.el, n => n.tagName === 'select');
  await selects[0].dispatch('change', '1:کوثر'); await selects[1].dispatch('change', '1:شریعتی');
  const search = findAll(view.el, n => n.tagName === 'button' && /مسیر/.test(n.textContent) && !/جابه/.test(n.textContent)).at(-1);
  await search.dispatch('click'); await flushView(); await flushView(); await flushView();
  const out = view.el.textContent;
  assert.match(out, /اتوبوس حدود ساعت ۱۷:۰۰ به ایستگاه می‌رسد \(زندهٔ سامانهٔ شهرداری\)/);
  assert.match(out, /پیاده شدن: ب، ۹ ایستگاه بعد/);
  await button(view.el, 'سوار شدن: الف (شمارهٔ ۴۰۵۳)').dispatch('click'); await flushView();
  assert.match(sheets.at(-1).el.textContent, /ایستگاه اتوبوس · شمارهٔ ۴۰۵۳/);
  sheets.at(-1).o.onClosed();   // closing the sheet stops the stop's refresh
  // the rides section: both brands, their prices, and both at once
  assert.match(out, /تاکسی اینترنتی/);
  assert.match(out, /از خود اسنپ و تپسی گرفته شده/);
  const rows = findAll(view.el, n => n.className.includes('rpk__row'));
  assert.ok(rows.some(n => /اسنپ/.test(n.textContent)) && rows.some(n => /تپسی/.test(n.textContent)), 'one list with both brands');
  await button(view.el, 'با هم').dispatch('click'); await flushView();
  assert.match(decodeURIComponent(opened.at(-1)), /^https:\/\/app\.tapsi\.cab\/preview\?origin=\[59\.6,36\.3\]&destinations=\[\[59\.61,36\.29\]\]$/);
  const req = sheets.at(-1).el.textContent;
  assert.match(req, /درخواست اسنپ/); assert.match(req, /تپسی هم با همین مبدأ و مقصد باز شد/); assert.match(req, /دیگری را لغو کنید/);
});

test('a sent ride leaves its sheet for a fixed panel over the map: nothing can swipe it away, no second ride starts, «بستن» only when it is over', async t => {
  installFoodDom(t);
  const store = createStore((() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })());
  store.setSnappSession({ access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' }, '4567');
  const car = { id: 'c', kind: 'car', title: 'با خودرو', leaveAt: '16:00', leaveEpoch: 1, arriveAt: '16:10', arriveEpoch: 2, totalS: 600, ifMissed: null, notes: [], legs: [{ type: 'car', durationS: 600, distanceM: 2150, basis: 'routed', traffic: 'provider_traffic', path: '_zp|E_bdjJ?od@?od@' }] };
  const sheets = [];
  const sheet = { open: (el, o) => { sheets.push({ el, o }); sheet.isOpen = true; }, close() { if (!sheet.isOpen) return; sheet.isOpen = false; sheets.at(-1).o?.onClosed?.(); }, isOpen: false };
  let status = { phase: 'searching', rideId: 'r1', state: 1, messages: [] }, requests = 0;
  const api = {
    async places() { return { places: [], geocoder: 'ok' }; },
    async trip() { return { status: 'ok', options: [car], decision: null, disclaimers: [] }; },
    async snappPrice() { return { schemaVersion: 1, sessionKind: 'user', retrievedAt: '2026-12-07T10:00:00Z', ttlS: 60, services: [{ id: 1, name: 'اسنپ', priceToman: 193000, enabled: true }] }; },
    snappRequestAvailable: true,
    snappRequest: async () => { requests++; return { status: 'requested' }; },
    snappRideStatus: async () => status,
    snappDriverLocation: async () => ({ location: { lat: 36.31, lon: 59.62, bearing: 90, eta: '۹ دقیقه', etaS: 540 } }),
  };
  const view = createTripView({ actions: { back() {}, go() {} }, store, sheet, state: { get: () => ({ stations: [{ name: 'کوثر', lat: 36.3, lon: 59.6, lines: [1] }, { name: 'شریعتی', lat: 36.29, lon: 59.61, lines: [1, 2] }], order: ['کوثر', 'شریعتی'] }) }, api });
  view.onShow({});
  const selects = findAll(view.el, n => n.tagName === 'select');
  await selects[0].dispatch('change', '1:کوثر'); await selects[1].dispatch('change', '1:شریعتی');
  for (let i = 0; i < 4; i++) await flushView();
  const cta = findAll(view.el, n => n.tagName === 'button' && n.className.includes('rpk__cta'))[0];
  assert.ok(cta, 'a request button');
  const dock = findAll(view.el, n => n.className === 'tp-ride')[0];
  const card = findAll(view.el, n => n.tagName === 'bottom-sheet')[0];
  assert.equal(dock.hidden, true, 'no ride: no panel');
  await cta.dispatch('click'); for (let i = 0; i < 4; i++) await flushView();
  assert.equal(requests, 1);
  // sent: the sheet closed by itself and the status is in the panel; the trip card stepped aside
  assert.equal(sheet.isOpen, false, 'the sheet is gone');
  assert.equal(dock.hidden, false); assert.equal(card.hidden, true);
  assert.ok(view.el.className.includes('is-riding'));
  assert.match(dock.textContent, /پیدا کردن راننده/);
  const done = findAll(dock, n => n.className.includes('tp-ride__done'))[0];
  assert.equal(done.hidden, true, 'no «بستن» while the ride runs');
  // asking for another ride does nothing while this one runs
  await cta.dispatch('click'); await flushView();
  assert.equal(requests, 1); assert.equal(sheets.length, 1);
  // a driver accepts: Snapp's 9 minutes in the card, with its clock time
  status = { phase: 'accepted', rideId: 'r1', state: 2, driver: { name: 'رضا', vehicle: 'پژو', plateImage: null }, messages: [] };
  await new Promise(r => setTimeout(r, 4300)); for (let i = 0; i < 4; i++) await flushView();
  assert.match(dock.textContent, /راننده ۹ دقیقهٔ دیگر می‌رسد/);
  // the ride ends: its last status stays, and «بستن» brings the trip card back
  status = { phase: 'cancelled', rideId: 'r1', state: 6, messages: [] };
  await new Promise(r => setTimeout(r, 4300)); await new Promise(r => setTimeout(r, 1600)); await flushView();
  assert.equal(done.hidden, false, 'over: «بستن» appears');
  await done.dispatch('click');
  assert.equal(dock.hidden, true); assert.equal(card.hidden, false);
  view.onHide?.();
});
