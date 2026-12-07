// The Tapsi-like ride list, its price slider, and the live ride views (searching, driver card, Iranian plate).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFoodDom, findAll, button } from './test-support/food-dom.mjs';

const SNAPP = { services: [
  { id: 1, name: 'اسنپ', enabled: true, priceToman: 100000, etaMin: 4, flexi: { defaultStep: 0, steps: [{ step: -1, priceToman: 90000 }, { step: 0, priceToman: 100000 }, { step: 1, priceToman: 115000 }] } },
  { id: 7, name: 'بایک', enabled: true, priceToman: 40000 },
  { id: 31, name: 'بین‌شهری', enabled: true, priceToman: 900000 },
  { id: 24, name: 'اشتراکی', enabled: false, priceToman: null },
] };
const TAPSI = { services: [
  { key: 'STANDARD', name: 'تپسی عادی', group: 'car', enabled: true, priceToman: 95000, stepPrices: [95000, 101000, 108000], defaultStep: 0, subtitle: 'پایان سفر: 14:20' },
  { key: 'INTER_CITY', name: 'بین شهری', group: 'car', enabled: true, priceToman: 999000 },
] };

test('ride rows: intercity and parcels left out, motorbikes on their own tab, cheapest first, slider steps per provider', async () => {
  const { rideRows } = await import('./ui/ride-picker.js');
  const rows = rideRows({ snapp: SNAPP, tapsi: TAPSI });
  assert.deepEqual(rows.map(r => r.id), ['snapp:7', 'tapsi:STANDARD', 'snapp:1', 'snapp:24']);
  assert.equal(rows[0].group, 'moto'); assert.equal(rows[0].name, 'اسنپ بایک');
  const snapp = rows.find(r => r.id === 'snapp:1');
  assert.deepEqual(snapp.prices, [90000, 100000, 115000]); assert.equal(snapp.base, 1); assert.equal(snapp.stepOf(2), 1);
  const tapsi = rows.find(r => r.id === 'tapsi:STANDARD');
  assert.equal(tapsi.stepOf(2), 2); assert.match(tapsi.sub, /۱۴:۲۰/);
  assert.equal(rows.at(-1).enabled, false, 'what cannot be ordered now goes last');
});

test('price slider: steps, the difference from the base price, and set() clamps', async t => {
  installFoodDom(t);
  const { priceSteps } = await import('./ui/price-steps.js');
  const seen = [];
  const s = priceSteps({ prices: [90000, 100000, 115000], index: 1, base: 1, onChange: (i, p) => seen.push([i, p]) });
  assert.match(s.el.textContent, /قیمت پایه/);
  const range = findAll(s.el, n => n.tagName === 'input')[0];
  await range.dispatch('input', '2');
  assert.deepEqual(seen, [[2, 115000]]); assert.match(s.el.textContent, /۱۵٬۰۰۰ تومان بیشتر/);
  s.set(-4); assert.equal(s.index, 0); assert.match(s.el.textContent, /کمتر/);
  s.set(99); assert.equal(s.price, 115000);
});

test('searching view: brand colour, a running clock, the provider\'s own lines first, and stop() ends the clock', async t => {
  installFoodDom(t);
  const { searchingView } = await import('./ui/ride-status.js');
  let clock = 0, ticks = null, cleared = false;
  const v = searchingView({ brand: 'tapsi', started: 0, now: () => clock, setTimer: f => { ticks = f; return 1; }, clearTimer: () => { cleared = true; } });
  assert.ok(v.el.className.includes('rst--tapsi'));
  assert.match(v.el.textContent, /تپسی در حال پیدا کردن راننده/); assert.match(v.el.textContent, /۰:۰۰/);
  clock = 65_000; ticks();
  assert.match(v.el.textContent, /۱:۰۵/);
  v.update({ messages: ['درخواست سفر را به ۸ رانندهٔ نزدیک ارسال کرده‌ایم'] });
  assert.match(v.el.textContent, /۸ رانندهٔ نزدیک/);
  v.stop(); assert.equal(cleared, true);
});

test('driver card: photo only from the provider, the Iranian plate in its order, arrival, price and a call link', async t => {
  installFoodDom(t);
  const { driverCard, plateView } = await import('./ui/ride-status.js');
  const card = driverCard({ brand: 'tapsi', etaMin: 4, priceToman: 85000, status: 'سفیر در راه است',
    driver: { name: 'علی رضایی', vehicle: 'پراید سفید', phone: '09121234567', photo: null, plateParts: { first: '۱۵', letter: 'ت', second: '۱۱۶', province: '۱۲', moto: false } } });
  assert.match(card.textContent, /راننده ۴ دقیقهٔ دیگر می‌رسد/); assert.match(card.textContent, /۸۵٬۰۰۰ تومان/);
  const boxes = findAll(card, n => n.className.includes('rst-plate__main'))[0];
  assert.deepEqual(findAll(boxes, n => n !== boxes && n.tagName === 'span').map(n => n.textContent), ['۱۵', 'ت', '۱۱۶'], 'left to right as on the car');
  assert.match(card.textContent, /ایران۱۲/);
  assert.equal(findAll(card, n => n.tagName === 'a')[0].getAttribute('href'), 'tel:09121234567');
  assert.match(driverCard({ brand: 'snapp', arrived: true, driver: { name: 'رضا', plateImage: 'https://x.snapp.ir/p.png' } }).textContent, /راننده رسیده است/);
  assert.equal(driverCard({ brand: 'snapp', driver: null }), null);
  assert.equal(plateView(null), null);
  assert.ok(plateView({ first: '۱۲۳', second: '۴۵۶۷۸', moto: true }).className.includes('rst-plate--moto'));
});
