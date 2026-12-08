import test from 'node:test';
import assert from 'node:assert/strict';
import { installFoodDom, findAll, flushView } from './test-support/food-dom.mjs';

const POINT = { lat: 36.2881234, lon: 59.6157891, name: 'رستوران (نمونه)' };
const fakeSheet = () => { const s = { opened: [], closed: 0, open(el, o) { s.opened.push({ el, o }); s.isOpen = true; }, close() { s.closed++; s.isOpen = false; s.opened.at(-1)?.o?.onClosed?.(); }, isOpen: false }; return s; };
const btn = (root, text) => findAll(root, n => n.tagName === 'button' && n.textContent.includes(text))[0];

test('route choice: Besrah’s map, the phone’s map apps or Google Maps; Besrah’s map then asks origin or destination', async t => {
  installFoodDom(t);
  const { openRouteChoice } = await import('./ui/route-choice.js');
  const sheet = fakeSheet(), picked = [];
  const el = openRouteChoice({ sheet, point: POINT, onBesrah: (role, p) => picked.push([role, p.name]) });
  assert.equal(sheet.opened.length, 1);
  assert.match(el.textContent, /مسیریابی تا رستوران/);
  for (const label of ['در نقشهٔ بسراه', 'مسیریاب‌های گوشی', 'گوگل‌مپس']) assert.ok(btn(el, label), label);
  await btn(el, 'در نقشهٔ بسراه').dispatch('click');
  assert.ok(btn(el, 'مقصد سفر') && btn(el, 'مبدأ سفر'), 'the second question replaces the first in the same sheet');
  await btn(el, 'بازگشت').dispatch('click');
  assert.ok(btn(el, 'گوگل‌مپس'), 'back to the first question');
  await btn(el, 'در نقشهٔ بسراه').dispatch('click');
  await btn(el, 'مبدأ سفر').dispatch('click');
  assert.deepEqual(picked, [['from', POINT.name]]);
  assert.equal(sheet.closed, 1);
  // no sheet (an old host): straight to Besrah's map with the place as destination, as before
  const direct = [];
  openRouteChoice({ sheet: null, point: POINT, onBesrah: role => direct.push(role) });
  assert.deepEqual(direct, ['to']);
});

test('route choice outside Besrah: the Android app’s «open with» list, Telegram, browsers', async t => {
  installFoodDom(t);
  const { openRouteChoice } = await import('./ui/route-choice.js');
  const { geoUrl, googleMapsUrl, openInMapApps } = await import('./ui/open-url.js');
  assert.equal(geoUrl(POINT), 'geo:36.288123,59.615789?q=36.288123%2C59.615789(%D8%B1%D8%B3%D8%AA%D9%88%D8%B1%D8%A7%D9%86%20%D9%86%D9%85%D9%88%D9%86%D9%87)');
  assert.equal(googleMapsUrl(POINT), 'https://www.google.com/maps/dir/?api=1&destination=36.288123,59.615789');
  // Android app, bridge 10: the system chooser of map apps
  const nav = [];
  const app10 = { BesrahNative: { version: () => 10, openNavigation: (lat, lon, name) => { nav.push([lat, lon, name]); return true; }, openUrl: u => { nav.push(u); return true; } }, location: { href: '' } };
  let sheet = fakeSheet();
  let el = openRouteChoice({ sheet, point: POINT, win: app10 });
  await btn(el, 'مسیریاب‌های گوشی').dispatch('click');
  assert.deepEqual(nav, [[POINT.lat, POINT.lon, 'رستوران نمونه']]);
  sheet = fakeSheet(); el = openRouteChoice({ sheet, point: POINT, win: app10 });
  await btn(el, 'گوگل‌مپس').dispatch('click');
  assert.equal(nav.at(-1), googleMapsUrl(POINT), 'Google Maps through the bridge (its app takes the address)');
  // an older app (bridge 9): the page follows geo:, the shell hands it to Android
  const app9 = { BesrahNative: { version: () => 9 }, location: { href: '' } };
  assert.equal(openInMapApps(POINT, app9), true);
  assert.equal(app9.location.href, geoUrl(POINT));
  // Telegram on Android: through Besrah's open page in the real browser (Telegram opens only https)
  const links = [];
  const tg = { Telegram: { WebApp: { initData: 'x', openLink: u => links.push(u) } }, navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 13)' }, location: { href: 'https://besrah.arklyn.ir/app/' } };
  openInMapApps(POINT, tg);
  assert.equal(links[0], 'https://besrah.arklyn.ir/app/open/?g=36.288123,59.615789&n=%D8%B1%D8%B3%D8%AA%D9%88%D8%B1%D8%A7%D9%86%20%D9%86%D9%85%D9%88%D9%86%D9%87');
  // iPhone: Apple Maps
  const ios = { navigator: { userAgent: 'iPhone' }, location: { href: '' }, open: u => links.push(u) };
  openInMapApps(POINT, ios);
  assert.match(links.at(-1), /^https:\/\/maps\.apple\.com\/\?daddr=36\.288123,59\.615789/);
});

test('food vendor: the provider’s app first; the website only after saying a new login may be needed', async t => {
  installFoodDom(t);
  const { openVendor } = await import('./ui/vendor-open.js');
  const url = 'https://snappfood.ir/restaurant/menu/abc123';
  // bridge 10, app installed: straight into the app, nothing asked
  const calls = [];
  const inApp = { BesrahNative: { version: () => 10, openInApp: (p, u) => { calls.push(['app', p, u]); return true; }, openWeb: u => { calls.push(['web', u]); return true; } }, location: { href: '' } };
  let sheet = fakeSheet();
  assert.equal(openVendor('snappfood', url, { sheet, win: inApp }), true);
  assert.deepEqual(calls, [['app', 'snappfood', url]]);
  assert.equal(sheet.opened.length, 0);
  // bridge 10, the app cannot take it: a confirmation, then the browser
  const noApp = { BesrahNative: { ...inApp.BesrahNative, openInApp: (p, u) => { calls.push(['app', p, u]); return false; } }, location: { href: '' } };
  sheet = fakeSheet();
  openVendor('tapsifood', 'https://tapsi.food/vendor/xyz', { sheet, win: noApp });
  assert.equal(sheet.opened.length, 1);
  const ask = sheet.opened[0].el;
  assert.match(ask.textContent, /در مرورگر/); assert.match(ask.textContent, /دوباره وارد حساب تپسی‌فود/);
  assert.equal(calls.filter(c => c[0] === 'web').length, 0, 'nothing opens before the answer');
  await btn(ask, 'انصراف').dispatch('click');
  assert.equal(calls.filter(c => c[0] === 'web').length, 0);
  sheet = fakeSheet();
  openVendor('tapsifood', 'https://tapsi.food/vendor/xyz', { sheet, win: noApp });
  await btn(sheet.opened[0].el, 'باز کردن در وب').dispatch('click');
  assert.deepEqual(calls.at(-1), ['web', 'https://tapsi.food/vendor/xyz']);
  // installed, but the app does not take the vendor address: its first screen is offered beside the website
  const home = [];
  const noLink = { BesrahNative: { ...noApp.BesrahNative, hasApp: () => true, openAppHome: p => { home.push(p); return true; } }, location: { href: '' } };
  sheet = fakeSheet();
  openVendor('snappfood', url, { sheet, win: noLink });
  assert.match(sheet.opened[0].el.textContent, /مستقیم باز نمی‌کند/);
  await btn(sheet.opened[0].el, 'باز کردن اپ اسنپ‌فود').dispatch('click');
  assert.deepEqual(home, ['snappfood']);
  // an older app (bridge 9): the page follows the https address (the shell gives it to Android), never an intent: one
  const old = { BesrahNative: { version: () => 9 }, location: { href: '' } };
  openVendor('snappfood', url, { win: old });
  assert.equal(old.location.href, url);
  // a browser on Android keeps the intent: link with the website as Chrome's fallback
  const chrome = { navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 13)' }, location: { href: '' } };
  openVendor('snappfood', url, { win: chrome });
  assert.match(chrome.location.href, /^intent:\/\/snappfood\.ir\/restaurant\/menu\/abc123#Intent;scheme=https;package=com\.zoodfood\.android;/);
  // not a provider address: refused
  assert.equal(openVendor('snappfood', 'https://evil.example/x', { win: inApp }), false);
});

test('trip: a place handed over as the origin sets the origin and asks for the destination', async t => {
  installFoodDom(t);
  const { createTripView } = await import('./views/trip.js');
  const api = { async places() { return { places: [], geocoder: 'ok' }; }, async trip() { throw new Error('no trip before a destination'); } };
  const view = createTripView({ api, state: {}, actions: { go() {}, back() {}, pushView() {}, markView() {}, viewToken: () => null } });
  view.onShow({ from: { lat: 36.3, lon: 59.6, name: 'فروشگاه نمونه' } });
  await flushView();
  const text = view.el.textContent;
  assert.match(text, /فروشگاه نمونه/);
  assert.match(text, /به کجا می‌روید؟/, 'the destination step is next');
});
