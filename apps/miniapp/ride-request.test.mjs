import test from 'node:test';
import assert from 'node:assert/strict';
import { createRidePicker } from './ui/ride-picker.js';
import { installFoodDom, findAll, flushView } from './test-support/food-dom.mjs';

const SNAPP = { services: [{ id: 1, name: 'اسنپ کلاسیک', enabled: true, priceToman: 120000, flexi: { defaultStep: 0, steps: [{ step: 0, priceToman: 120000 }, { step: 1, priceToman: 130000 }, { step: 2, priceToman: 140000 }] } }] };

test('ride picker: one tap on «درخواست» asks once, however often the price offer was moved', async t => {
  installFoodDom(t);
  // The test DOM keeps one listener per event, a browser keeps every one: count the registrations instead.
  const proto = globalThis.Node.prototype, add = proto.addEventListener, clicks = new Map();
  proto.addEventListener = function (name, handler) { if (name === 'click') clicks.set(this, (clicks.get(this) ?? 0) + 1); return add.call(this, name, handler); };
  t.after(() => { proto.addEventListener = add; });
  const asked = [];
  const picker = createRidePicker({ snapp: SNAPP, state: {}, can: () => true, onRequest: (row, i) => asked.push([row.id, i]), onOpenApp() {} });
  const cta = findAll(picker.el, n => n.tagName === 'button' && n.className.includes('rpk__cta'))[0];
  const range = findAll(picker.el, n => n.tagName === 'input' && n.className.includes('psl__range'))[0];
  for (const v of ['1', '2', '1']) await range.dispatch('input', v);
  assert.equal(clicks.get(cta), 1, 'the button has a single click handler');
  await cta.dispatch('click');
  assert.deepEqual(asked, [['snapp:1', 1]], 'one request, with the step chosen last');
});

const FROM = { lat: 36.297, lon: 59.606 }, TO = { lat: 36.31, lon: 59.62 };
const cfgApi = { snappConfig: async () => ({ clientId: 'cid', clientSecret: 'sec', captchaClient: '00000000-0000-0000-0000-000000000000' }) };
// A fake Android bridge: answers each key from `answers` (a function or a list used in order), a little later as the phone does.
function fakeNative(answers) {
  const sent = [];
  const native = { version: () => 9, snappRequest(id, key, body, bearer) {
    sent.push({ key, body: body ? JSON.parse(body) : null, bearer });
    const a = answers[key]; const [status, res] = typeof a === 'function' ? a() : a.shift();
    setImmediate(() => globalThis.window.__besrahSnappDone(id, status, res ? JSON.stringify(res) : ''));
  } };
  return { native, sent };
}

test('Android: a second ride request while one is on its way is refused on the phone, never sent to Snapp', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const { native, sent } = fakeNative({ ride: () => [200, { status: 200, data: {} }] });
  let clock = 1_000_000;
  const snapp = withDeviceSnapp(cfgApi, native, { now: () => clock });
  const s = { access: 'a', refresh: 'r', deviceId: 'd' };
  const [one, two] = await Promise.allSettled([snapp.snappRequest(FROM, TO, 1, s), snapp.snappRequest(FROM, TO, 1, s)]);
  assert.equal(one.status, 'fulfilled');
  assert.equal(two.status, 'rejected'); assert.equal(two.reason.reason, 'in_flight');
  assert.equal(sent.filter(x => x.key === 'ride').length, 1);
  await assert.rejects(snapp.snappRequest(FROM, TO, 1, s), e => e.reason === 'in_flight', 'not again right after Snapp took one');
  clock += 21_000;
  await snapp.snappRequest(FROM, TO, 1, s);
  assert.equal(sent.filter(x => x.key === 'ride').length, 2);
});

test('Android: a stale access token is refreshed once and the ride asked again; the new session comes back', async t => {
  installFoodDom(t);
  const { withDeviceSnapp } = await import('./snapp-device.js');
  const { native, sent } = fakeNative({ ride: [[401, null], [200, { status: 200, data: { ride_id: 'R1' } }]], refresh: [[200, { access_token: 'a2', refresh_token: 'r2' }]] });
  const res = await withDeviceSnapp(cfgApi, native).snappRequest(FROM, TO, 1, { access: 'a1', refresh: 'r1', deviceId: 'd' });
  assert.deepEqual(res, { status: 'requested', session: { access: 'a2', refresh: 'r2', deviceId: 'd' } });
  assert.deepEqual(sent.map(x => [x.key, x.bearer]), [['ride', 'a1'], ['refresh', ''], ['ride', 'a2']]);
  assert.equal(sent[1].body.refresh_token, 'r1');
});

test('Android: Snapp’s own reason for refusing a ride reaches the sheet', async t => {
  installFoodDom(t);
  const { withDeviceSnapp, snappMessage } = await import('./snapp-device.js');
  const { requestFailText } = await import('./ui/snapp-link.js');
  const { native } = fakeNative({ ride: () => [400, { status: 400, data: { message: 'شما یک سفر فعال دارید.' } }] });
  const e = await withDeviceSnapp(cfgApi, native).snappRequest(FROM, TO, 1, { access: 'a', refresh: 'r', deviceId: 'd' }).catch(x => x);
  assert.equal(e.providerMessage, 'شما یک سفر فعال دارید.');
  assert.equal(requestFailText(e), 'اسنپ: شما یک سفر فعال دارید.');
  assert.equal(snappMessage({ message: 'invalid_request' }), null, 'English codes are not shown');
  assert.equal(snappMessage({ errors: [{ message: '<b>بدهی</b> دارید' }] }), 'بدهی دارید');
  assert.match(requestFailText({ kind: 'unauthenticated' }), /دوباره وارد اسنپ/);
  assert.match(requestFailText({ reason: 'no_answer' }), /پاسخی از اسنپ نرسید/);
});

test('trip: the result card is patched, not rebuilt: the ten-second cars refresh only swaps the cars card when its numbers change', async t => {
  installFoodDom(t);
  const { createTripView } = await import('./views/trip.js');
  const { createStore } = await import('./store.js');
  const intervals = [], realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
  globalThis.setInterval = (f, ms) => { const id = { f, ms, unref() {} }; intervals.push(id); return id; };
  globalThis.clearInterval = () => {};
  t.after(() => { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; });
  const store = createStore((() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })());
  store.setSnappSession({ access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' }, '4567');
  const car = { id: 'c', kind: 'car', title: 'با خودرو', leaveAt: '16:00', leaveEpoch: 1, arriveAt: '16:10', arriveEpoch: 2, totalS: 600, ifMissed: null, notes: [], legs: [{ type: 'car', durationS: 600, distanceM: 2150, basis: 'routed', traffic: 'provider_traffic', path: '_zp|E_bdjJ?od@?od@' }] };
  let cars = 3;
  const api = {
    async places() { return { places: [], geocoder: 'ok' }; },
    async trip() { return { status: 'ok', options: [car], decision: null, disclaimers: ['برآورد'] }; },
    async snappPrice() { return { schemaVersion: 1, sessionKind: 'user', retrievedAt: '2026-12-07T10:00:00Z', ttlS: 60, services: [{ id: 1, name: 'اسنپ', priceToman: 193000, enabled: true }] }; },
    async snappNearby() { return { nearby: { services: [{ type: 1, label: 'اسنپ', count: cars, nearestM: 300 }], area: null, cars: [] } }; },
    snappRequestAvailable: true, snappRequest: async () => ({ status: 'requested' }),
  };
  const sheet = { open() {}, close() {}, isOpen: false };
  const view = createTripView({ actions: { back() {}, go() {}, pushView() {}, markView() {}, viewToken: () => null }, store, sheet, state: { get: () => ({ stations: [{ name: 'کوثر', lat: 36.3, lon: 59.6, lines: [1] }, { name: 'شریعتی', lat: 36.29, lon: 59.61, lines: [1, 2] }], order: ['کوثر', 'شریعتی'] }) }, api });
  view.onShow({});
  const selects = findAll(view.el, n => n.tagName === 'select');
  await selects[0].dispatch('change', '1:کوثر'); await selects[1].dispatch('change', '1:شریعتی');
  for (let i = 0; i < 6; i++) await flushView();
  const out = findAll(view.el, n => n.className === 'tp-out')[0];
  const before = [...out.children];
  const card = before.find(n => n.className.includes('tp-card')), rides = before.find(n => n.className.includes('ride-section'));
  const near = () => out.children.find(n => n.className.includes('snapp-near'));
  assert.ok(card && rides && near(), 'route card, rides and cars around are shown');
  const firstNear = near();
  const refresh = intervals.find(i => i.ms === 10000 || i.ms === 30000);
  assert.ok(refresh, 'the cars are asked again on a timer');
  await refresh.f(); await flushView();
  assert.ok(out.children.includes(card) && out.children.includes(rides), 'same numbers: nothing rebuilt');
  assert.equal(near(), firstNear, 'same numbers: the cars card stays too');
  cars = 5;
  await refresh.f(); await flushView();
  assert.ok(out.children.includes(card) && out.children.includes(rides), 'the route card and the ride list stay the same nodes');
  assert.notEqual(near(), firstNear, 'only the cars card is new');
  assert.match(near().textContent, /۵ ماشین/);
});
