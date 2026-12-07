// The person's own Snapp account (rating, debt, codes, points, past rides), «usual price» and the search across Snapp's services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnappInsights, usualPrice, spending, metres } from './snapp-insights.js';
import { parseHistory, parseSuperSearch, parseRating, parseDebt, withDeviceSnapp } from './snapp-device.js';
import { snappAccountBlock, snappUsualBlock, snappSuperResults } from './ui/snapp-link.js';
import { installFoodDom } from './test-support/food-dom.mjs';

const text = n => (n?.textContent ?? '');
const HISTORY = { data: { rides: [
  { latest_ride_status: 5, created_at: '2026-12-05T09:10:00+03:30', final_price: 920000, service_type: { type: '1' }, origin: { lat: 36.2973, lng: 59.588 }, destination: { lat: 36.31, lng: 59.565 }, driver_name: 'n' },
  { latest_ride_status: 6, created_at: '2026-12-07T08:00:00+03:30', final_price: 670000, service_type: { type: '1' }, origin: { lat: 36.2973, lng: 59.588 }, destination: { lat: 36.31, lng: 59.565 } },
  { latest_ride_status: 5, created_at: '2026-12-01T08:00:00+03:30', final_price: 860000, service_type: { type: '1' }, origin: { lat: 36.2975, lng: 59.5882 }, destination: { lat: 36.3101, lng: 59.5652 } },
  { latest_ride_status: 5, created_at: '2026-10-01T08:00:00+03:30', final_price: 1000000, service_type: { type: '2' }, origin: { lat: 36.2973, lng: 59.588 }, destination: { lat: 36.31, lng: 59.565 } },
  { latest_ride_status: 5, is_delivery: true, created_at: '2026-12-01T08:00:00+03:30', final_price: 1, origin: { lat: 36.2973, lng: 59.588 }, destination: { lat: 36.31, lng: 59.565 } },
] } };
const SUPER = { mixed: { ventures_info: [{ venture_slug: 'FOOD', venture_name: 'غذا' }, { venture_slug: 'EXPRESS', venture_name: 'سوپرمارکت' }],
  search_items: [
    { venture_slug: 'FOOD', title: 'پیتزا مخصوص', price: '799000', price_after_discount: '799000', vendor_name: 'شبدیز', delivery_price: '۵۹٬۰۰۰ تومان', referral_url: 'https://superapp.snappfood.ir/p/1' },
    { venture_slug: 'EXPRESS', title: 'پنیر پیتزا', price: '400000', discount: '10', price_after_discount: '360000', vendor_name: 'پاژ', delivery_price: '34500', badge_text: 'کالابرگ', referral_url: 'https://snapp.market/x' },
    { venture_slug: 'EXPRESS', title: 'خمیر پیتزا', price: '90000', is_ad: true, referral_url: 'javascript:alert(1)' },
  ] } };

test('device parsers: past rides without names or drivers, prices in toman, deliveries and bad points left out', () => {
  const rides = parseHistory(HISTORY);
  assert.equal(rides.length, 4);
  assert.deepEqual(rides[0], { at: '2026-12-05T05:40:00.000Z', finished: true, service: '1', priceToman: 92000, from: { lat: 36.2973, lon: 59.588 }, to: { lat: 36.31, lon: 59.565 } });
  assert.doesNotMatch(JSON.stringify(rides), /driver|"n"/);
  assert.deepEqual(parseRating({ data: { rating: '4.7', badges: [{ name: 'وقت‌شناس' }] } }), { score: 4.7, badges: ['وقت‌شناس'] });
  assert.deepEqual(parseDebt({ data: { total: 50000, banned: true } }), { toman: 5000, banned: true });
  const s = parseSuperSearch(SUPER);
  assert.equal(s.items.length, 3);
  assert.equal(s.items[2].url, null);
  assert.deepEqual([s.items[1].priceToman, s.items[1].oldPriceToman, s.items[1].discountPct], [360000, 400000, 10]);
});

test('usual price: same pickup and drop-off (about 450 m), same service, finished rides only; spending over 30 days', () => {
  const rides = parseHistory(HISTORY);
  assert.ok(metres({ lat: 36.2973, lon: 59.588 }, { lat: 36.2975, lon: 59.5882 }) < 40);
  const u = usualPrice(rides, { lat: 36.2972, lon: 59.5881 }, { lat: 36.3099, lon: 59.565 }, { service: '1' });
  assert.deepEqual(u, { count: 2, medianToman: 89000, lowToman: 86000, highToman: 92000, lastToman: 92000, lastAt: '2026-12-05T05:40:00.000Z' });
  assert.equal(usualPrice(rides, { lat: 36.2972, lon: 59.5881 }, { lat: 36.35, lon: 59.5 }), null);
  assert.equal(usualPrice(rides, { lat: 36.2972, lon: 59.5881 }, { lat: 36.3099, lon: 59.565 }).count, 3);   // any service
  assert.deepEqual(spending(rides, Date.parse('2026-12-07T12:00:00Z')), { count: 2, toman: 178000, cancelled: 1 });
});

test('account block, usual-price line and the grouped Snapp search results', t => {
  installFoodDom(t);
  const acct = snappAccountBlock({ status: 'ok', summary: { rating: { score: 4.7, badges: ['وقت‌شناس'] }, debt: { toman: 12500, banned: true }, vouchers: { count: 1 }, points: 246132 } },
    { spend: { count: 2, toman: 178000, cancelled: 1 } });
  for (const re of [/۴٫۷ از ۵|۴\.۷ از ۵/, /«وقت‌شناس»/, /۱۲٬۵۰۰ تومان/, /سفر تازه ثبت نمی‌کند/, /۱ کد/, /۲۴۶٬۱۳۲/, /۲ سفر، ۱۷۸٬۰۰۰ تومان/, /۱ درخواست لغوشده/]) assert.match(text(acct), re);
  assert.match(text(snappAccountBlock({ status: 'loading' })), /می‌پرسیم/);
  const usual = { count: 3, medianToman: 89000, lowToman: 86000, highToman: 92000 };
  assert.match(text(snappUsualBlock(usual, 110000)), /معمولاً برای همین مسیر ۸۹٬۰۰۰ تومان پرداخته‌اید \(۳ سفر قبلی\)/);
  assert.match(text(snappUsualBlock(usual, 110000)), /۲۴٪ گران‌تر از همیشه/);
  assert.match(text(snappUsualBlock(usual, 90000)), /همان حدود همیشه/);
  assert.match(text(snappUsualBlock(usual, 70000)), /۲۱٪ ارزان‌تر/);
  assert.equal(snappUsualBlock(null, 1), null);
  const opened = [];
  const res = snappSuperResults(parseSuperSearch(SUPER), { onOpen: u => opened.push(u), query: 'پیتزا' });
  assert.match(text(res), /۳ نتیجه از ۲ سرویس اسنپ؛ ارزان‌ترین: ۹۰٬۰۰۰ تومان در سوپرمارکت/);
  assert.match(text(res), /تبلیغ/); assert.match(text(res), /کالابرگ/); assert.match(text(res), /ارسال ۳۴٬۵۰۰ تومان/);
  assert.match(text(snappSuperResults({ items: [] }, { query: 'x' })), /برای «x» چیزی پیدا نشد/);
});

test('insights are asked once per 30 minutes, again for another account, and not without a session', async () => {
  let session = { access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: 'd1' }, calls = 0, t = 0;
  const api = { async snappAccountSummary(s, pages) { calls++; assert.equal(pages, 4); return { schemaVersion: 1, summary: { points: calls }, rides: [] }; } };
  const ins = createSnappInsights({ api, store: { snappSession: () => session }, now: () => t });
  const [a, b] = await Promise.all([ins.load(), ins.load()]);
  assert.equal(calls, 1); assert.equal(a, b);
  t += 10 * 60000; await ins.load(); assert.equal(calls, 1);
  t += 25 * 60000; await ins.load(); assert.equal(calls, 2);
  session = { ...session, deviceId: 'd2' }; assert.equal((await ins.load()).summary.points, 3);
  session = null; assert.equal(await ins.load(), null);
});

test('Android app (bridge 7): the account and the Snapp search go from the phone to Snapp, never through the server', async t => {
  installFoodDom(t);
  const sent = [];
  const answer = (key, body, extra) => {
    if (key === 'rating') return [200, { data: { rating: '4.9', badges: [] } }];
    if (key === 'debt') return [200, { data: { total: 0, banned: false } }];
    if (key === 'vouchers') return [200, { data: { count: 0 } }];
    if (key === 'points') return [200, { data: { point: 5 } }];
    if (key === 'history') return [200, extra === '1' ? HISTORY : { data: { rides: [] } }];
    if (key === 'super-search') return [200, SUPER];
    return [0, null];
  };
  const native = { version: () => 7, snappRequest(id, key, body, bearer, extra) { const b = body ? JSON.parse(body) : null; sent.push({ key, body: b, bearer, extra }); const [status, res] = answer(key, b, extra); setImmediate(() => globalThis.window.__besrahSnappDone(id, status, res ? JSON.stringify(res) : '')); } };
  const server = { snappAccountSummary: () => assert.fail('must stay on the device'), snappSuperSearch: () => assert.fail('must stay on the device') };
  const api = withDeviceSnapp(server, native);
  const session = { access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: 'd' };
  const d = await api.snappAccountSummary(session, 2);
  assert.deepEqual(d.summary, { rating: { score: 4.9, badges: [] }, debt: { toman: 0, banned: false }, vouchers: { count: 0, discount: 0, reward: 0 }, points: 5 });
  assert.equal(d.rides.length, 4);
  assert.deepEqual(sent.filter(s => s.key === 'history').map(s => s.extra), ['1', '2']);
  const s = await api.snappSuperSearch(session, 'پیتزا', { lat: 36.3, lon: 59.6 });
  assert.equal(s.items.length, 3);
  assert.deepEqual(sent.at(-1).body.location, { lat: 36.3, long: 59.6 });
  assert.ok(sent.every(x => x.bearer === session.access));
  // An older app (bridge 6) still asks through the server.
  let viaServer = 0;
  await withDeviceSnapp({ async snappAccountSummary() { viaServer++; return { schemaVersion: 1, summary: {}, rides: [] }; } }, { ...native, version: () => 6 }).snappAccountSummary(session, 1);
  assert.equal(viaServer, 1);
});
