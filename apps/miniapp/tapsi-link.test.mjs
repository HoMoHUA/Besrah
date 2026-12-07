import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRides, verdictText, tapsiLink, tapsiPriceBlock } from './ui/tapsi-link.js';
import { installFoodDom, findAll } from './test-support/food-dom.mjs';

const T = (key, name, price, extra = {}) => ({ key, name, group: 'car', enabled: price !== null, priceToman: price, priceHighToman: null, subtitle: null, ...extra });
const tapsi = { retrievedAt: '2026-12-07T12:30:00Z', services: [
  T('STANDARD', 'تپسی عادی', 89000, { subtitle: 'پایان سفر: ۱۵:۵۹', priceHighToman: 116000 }),
  T('WAIT_AND_SHARE', 'باهمسفر', 62000, { subtitle: 'تا ۱۵ دقیقه صبر کنید' }),
  T('PLUS', 'تپسی پلاس', null),
  T('TAPSI_MOTO', 'تپسی موتور', 123000, { group: 'moto' }),
  T('DELIVERY', 'ارسال بسته', 102000, { group: 'delivery' }),
] };
const S = (id, name, price) => ({ id, name, enabled: price !== null, priceToman: price });
const snapp = { services: [S(1, 'اسنپ', 75000), S(2, 'اسنپ اکوپلاس', 96000), S(18, 'اسنپ بایک', 40000), S(31, 'بین‌شهری', 30000)] };

test('Tapsi address: longitude first, JSON arrays, URL-encoded', () => {
  const u = tapsiLink({ lat: 36.2973, lon: 59.588 }, { lat: 36.31, lon: 59.565 });
  assert.equal(u, 'https://app.tapsi.cab/preview?origin=%5B59.588%2C36.2973%5D&destinations=%5B%5B59.565%2C36.31%5D%5D');
});

test('compare: like for like, and the cheapest car of either (bikes and intercity do not count)', () => {
  const c = compareRides(snapp, tapsi);
  assert.deepEqual(c.like, { snapp: 75000, tapsi: 89000, diff: 14000, cheaper: 'snapp' });
  assert.deepEqual({ provider: c.cheapest.provider, name: c.cheapest.name, price: c.cheapest.priceToman, note: c.cheapest.note }, { provider: 'tapsi', name: 'باهمسفر', price: 62000, note: 'تا ۱۵ دقیقه صبر کنید' });
  assert.equal(c.both, true);
  assert.match(verdictText(c), /^اسنپ ۱۴٬۰۰۰ تومان ارزان‌تر از تپسی عادی است\.$/);
  const t2 = { services: [T('STANDARD', 'تپسی عادی', 60000)] };
  assert.match(verdictText(compareRides(snapp, t2)), /^تپسی عادی ۱۵٬۰۰۰ تومان ارزان‌تر از اسنپ است\.$/);
  assert.match(verdictText(compareRides({ services: [S(1, 'اسنپ', 60000)] }, t2)), /یکسان/);
  // only one side: no verdict, no «cheapest of both»
  const only = compareRides(null, tapsi);
  assert.equal(only.like, null); assert.equal(only.both, false); assert.equal(verdictText(only), null);
  assert.equal(compareRides(null, null).cheapest, null);
});

test('price block: Tapsi cars and motorbike with prices, the verdict, the open button; no parcels', t => {
  installFoodDom(t);
  const opened = [];
  const block = tapsiPriceBlock(tapsi, { snapp, trip: { from: { lat: 36.2973, lon: 59.588 }, to: { lat: 36.31, lon: 59.565 } }, faTime: () => '۱۶:۰۰', onOpen: u => opened.push(u) });
  const text = block.textContent;
  assert.match(text, /قیمت لحظه‌ای تپسی/);
  assert.match(text, /تپسی عادی/); assert.match(text, /۸۹٬۰۰۰ تومان/); assert.match(text, /باهمسفر/); assert.match(text, /تپسی موتور/);
  assert.doesNotMatch(text, /ارسال بسته/); assert.doesNotMatch(text, /تپسی پلاس/);       // parcels and unavailable services are not listed
  assert.match(text, /اسنپ ۱۴٬۰۰۰ تومان ارزان‌تر/);
  assert.match(text, /ارزان‌ترین ماشین الان:.*تپسی باهمسفر ۶۲٬۰۰۰ تومان/);
  // Snapp's own service name already says «اسنپ»: it is not doubled
  assert.match(tapsiPriceBlock({ services: [T('STANDARD', 'تپسی عادی', 99000)] }, { snapp }).textContent, /ارزان‌ترین ماشین الان: اسنپ ۷۵٬۰۰۰ تومان/);
  assert.match(text, /تپسی عادی۸۹٬۰۰۰ تومانپایان سفر: ۱۵:۵۹پیشنهاد قیمت: تا ۱۱۶٬۰۰۰ تومان/);
  // a service without a price range in the preview: Tapsi gives its offer only once the request is live
  assert.match(text, /باهمسفر۶۲٬۰۰۰ تومانتا ۱۵ دقیقه صبر کنیدپیشنهاد قیمت: بعد از ثبت درخواست، در خود تپسی/);
  assert.match(text, /فقط وقتی درخواست فعال است/);
  assert.match(text, /دریافت ۱۶:۰۰/);
  assert.doesNotMatch(text, /حساب اسنپ را در پروفایل وصل کنید/);
  const open = findAll(block, n => n.tagName === 'button' && /باز کردن در تپسی/.test(n.textContent))[0];
  open.listeners.get('click')({});
  assert.equal(opened.length, 1); assert.match(opened[0], /^https:\/\/app\.tapsi\.cab\/preview\?origin=/);
});

test('price block without a Snapp price: Tapsi alone, with the hint to link Snapp; nothing when Tapsi has no price', t => {
  installFoodDom(t);
  const alone = tapsiPriceBlock(tapsi, { snapp: null });
  assert.match(alone.textContent, /حساب اسنپ را در پروفایل وصل کنید/);
  assert.doesNotMatch(alone.textContent, /ارزان‌تر از/);
  assert.equal(findAll(alone, n => n.tagName === 'button').length, 0);   // no trip given: no open button
  assert.equal(tapsiPriceBlock({ services: [T('STANDARD', 'تپسی عادی', null)] }, {}), null);
  assert.equal(tapsiPriceBlock(null, {}), null);
});

test('intercity services are listed but never compared with a city car', t => {
  installFoodDom(t);
  const far = { services: [T('INTER_CITY', 'تپسی بین‌شهری', 5646000), T('VIP_INTER_CITY', 'تپسی بین‌شهری (شرایط دلخواه)', 6865000)] };
  assert.equal(compareRides(snapp, far).like, null);
  assert.equal(compareRides(snapp, far).both, false);
  const block = tapsiPriceBlock(far, { snapp });
  assert.match(block.textContent, /تپسی بین‌شهری/); assert.match(block.textContent, /۵٬۶۴۶٬۰۰۰ تومان/);
  assert.doesNotMatch(block.textContent, /ارزان‌ترین ماشین/);
});
