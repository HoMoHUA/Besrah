import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, sanitizeSettings, SETTINGS } from './store.js';
import { environment, guides, checks, createDeviceCare } from './ui/device-care.js';
import { createRidePicker } from './ui/ride-picker.js';
import { installFoodDom, findAll, flushView } from './test-support/food-dom.mjs';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

test('settings: defaults, only known keys and allowed values, kept across reloads', () => {
  assert.deepEqual(sanitizeSettings({ mapCars: 'yes', rideFirst: 'uber', rideBoost: 1, junk: 1 }), { ...Object.fromEntries(Object.entries(SETTINGS).map(([k, v]) => [k, v.def])), rideBoost: 1 });
  const storage = mem();
  const a = createStore(storage);
  a.setSetting('rideFirst', 'tapsi'); a.setSetting('mapCars', false); a.setSetting('motion', 'wild');
  const b = createStore(storage);
  assert.equal(b.setting('rideFirst'), 'tapsi');
  assert.equal(b.setting('mapCars'), false);
  assert.equal(b.setting('motion'), 'auto');
  b.resetSettings();
  assert.equal(createStore(storage).setting('rideFirst'), 'cheapest');
});

test('the live-trip notification follows its setting', () => {
  const calls = [];
  globalThis.window = { BesrahNative: { startTrip: j => { calls.push(j); return true; }, endTrip() {} } };
  try {
    const s = createStore(mem());
    const now = 1_800_000_000, trip = { kind: 'metro', title: 'مترو', leaveEpoch: now + 60, arriveEpoch: now + 900, ride: null };
    s.startActiveTrip(trip, now);
    assert.equal(calls.length, 1);
    s.setSetting('liveTrip', false);
    s.startActiveTrip(trip, now);
    assert.equal(calls.length, 1, 'no native notification when turned off');
  } finally { delete globalThis.window; }
});

const SNAPP = { services: [{ id: 1, name: 'اسنپ کلاسیک', enabled: true, priceToman: 120000, flexi: { defaultStep: 0, steps: [{ step: 0, priceToman: 120000 }, { step: 1, priceToman: 130000 }, { step: 2, priceToman: 140000 }] } }] };
const TAPSI = { services: [{ key: 'NORMAL', name: 'تپسی کلاسیک', group: 'car', enabled: true, priceToman: 100000, stepPrices: [100000, 110000, 120000], defaultStep: 0 }] };

test('ride picker: the first selection follows «rideFirst», the price offer starts one step up with «rideBoost»', t => {
  installFoodDom(t);
  const state1 = {};
  createRidePicker({ snapp: SNAPP, tapsi: TAPSI, state: state1, onRequest() {}, onOpenApp() {} });
  assert.equal(state1.id, 'tapsi:NORMAL', 'cheapest first by default');
  assert.equal(state1.index, 0);
  const state2 = {};
  createRidePicker({ snapp: SNAPP, tapsi: TAPSI, state: state2, prefer: 'snapp', boost: 1, onRequest() {}, onOpenApp() {} });
  assert.equal(state2.id, 'snapp:1');
  assert.equal(state2.index, 1);
});

const HUAWEI_APP = (over = {}) => ({ BesrahNative: {
  version: () => 9,
  deviceInfo: () => JSON.stringify({ maker: 'HUAWEI', brand: 'HUAWEI', model: 'ALN-AL00', sdk: 31, android: '12', harmony: true, harmonyVersion: '4.2.0', emui: '', notifications: false, battery: false, location: true, locationOn: true, navigation: 2, launchScreen: true, ...over }),
  opened: [], openSystem(w) { this.opened.push(w); return true; }, asked: 0, askNotifications() { this.asked++; }, keepScreenOn() {},
} });

test('device care: a Huawei phone in the Besrah app reads its state and opens the right system screens', async () => {
  const w = HUAWEI_APP();
  const env = environment({ w, nav: { userAgent: 'Mozilla/5.0 (Linux; Android 12; ALN-AL00) wv' } });
  assert.equal(env.where, 'app'); assert.equal(env.huawei, true); assert.equal(env.harmony, true);
  assert.equal(env.system, 'HarmonyOS 4.2.0');
  assert.match(guides(env).launch[0], /راه‌اندازی برنامه/);
  const store = createStore(mem());
  const list = await checks(env, { store, w, nav: {} });
  const by = Object.fromEntries(list.map(c => [c.id, c]));
  assert.deepEqual(list.map(c => c.id), ['notifications', 'battery', 'launch', 'lock', 'location', 'gestures']);
  assert.equal(by.notifications.state, 'todo'); by.notifications.action.run(); assert.equal(w.BesrahNative.asked, 1);
  assert.equal(by.battery.state, 'todo'); by.battery.action.run();
  by.launch.action.run(); by.gestures.action.run();
  assert.deepEqual(w.BesrahNative.opened, ['battery', 'launch', 'navigation']);
  assert.equal(by.location.state, 'ok');
  assert.match(by.gestures.note, /حرکات/);
  by.launch.confirm.run();
  assert.equal((await checks(env, { store, w, nav: {} })).find(c => c.id === 'launch').state, 'ok');
});

test('device care: Telegram on a Huawei phone gets the guides, without app-only buttons', async () => {
  const w = { Telegram: { WebApp: { initData: 'x' } } };
  const env = environment({ w, nav: { userAgent: 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00; HMSCore 6.13) Telegram-Android' } });
  assert.equal(env.where, 'telegram'); assert.equal(env.huawei, true);
  const list = await checks(env, { store: createStore(mem()), w, nav: { permissions: { query: async () => ({ state: 'prompt' }) } } });
  assert.ok(list.every(c => !c.action || c.id === 'notifications'));
  assert.match(guides(env).launch[0], /تلگرام/);
});

test('device care card: counts what is left and opens the steps of a row', async t => {
  installFoodDom(t);
  const w = { ...HUAWEI_APP(), addEventListener() {}, document: { addEventListener() {}, hidden: false } };
  const care = createDeviceCare({ store: createStore(mem()), w, nav: { userAgent: 'x' } });
  for (let i = 0; i < 4; i++) await flushView();
  assert.match(care.el.textContent, /۳ مورد مانده/);
  assert.match(care.el.textContent, /HarmonyOS 4\.2\.0/);
  const row = findAll(care.el, n => n.className?.includes?.('care__row'))[2];
  row.listeners.get('click')();
  for (let i = 0; i < 4; i++) await flushView();
  assert.match(care.el.textContent, /مدیریت خودکار/);
});
