// Snapp Pay in the Mini App (F6): the person's own Snapp Pay login (session on this device), account summary, search and
// in-store shops, asked from this device; only login and token refresh go through Jorin's server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, validSnappPaySession } from './store.js';
import { createApi } from './api.js';
import { createSnappPay, parseAccount, parseFilters, parseNearby, parseSearch } from './snapppay.js';
import { createSnappPayLinkCard, snappPayAccountBlock } from './ui/snapppay-link.js';
import { createShopView } from './views/shop.js';
import { installFoodDom, flushView, findAll, button } from './test-support/food-dom.mjs';

const SESSION = { access: 'A'.repeat(50), refresh: 'R'.repeat(40), expAt: null };
const memoryStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
const text = n => n.textContent.replace(/\s+/g, ' ');
// Shapes trimmed from Snapp Pay's real answers (2026-11-20); amounts in rials.
const HOME = { successful: true, response: { score: 3540, totalCredit: 200000000, totalDebt: 120572450, currentBalance: 79427550, installmentBalance: 79427550, postpaidBalance: 79427550,
  postpaidLimitedBalance: 27769000, postpaidLimitedUsage: 22231000, settleDeadline: '2026-11-26', contractEndDate: '2026-11-21', settleDateHasPassed: false, contractDateHasPassed: false,
  badDebtUser: false, walletStatus: 'ACTIVE', inStoreFeatureEnabled: true, analyticsId: 'u-analytics-1', universalAnalyticsId: 'f'.repeat(64) } };
const SEARCH = { successful: true, response: { items: [
  { type: 'BANNER', properties: { IMAGE_LINK: 'https://image.searchwise.ir/ads/1.jpg', REFERRAL_LINK: 'https://re.searchwise.ir/?puc=b' } },
  { type: 'PRODUCT', properties: { IMAGE_LINK: 'https://image.searchwise.ir/c/1.jpg', REFERRAL_LINK: 'https://re.searchwise.ir/?puc=p1', DISCOUNT: '17%', MERCHANT_NAME: 'هاکان شاپ', MERCHANT_NAME_EN: 'hakan-shop',
    OLD_PRODUCT_PRICE: '60880000', PRODUCT_PRICE: '50730000', PRODUCT_NAME: 'ساعت مچی الگانس مردانه', CASH_BACK: '10' }, flags: ['INSTALLMENT_PAYMENT_METHOD_TYPE', 'POSTPAID_PAYMENT_METHOD_TYPE'], available: true, ad: false, has_free_shipping: true, merchant_count: 3 }],
  merchant_items: [{ type: 'STORE', name: 'saatica', venture_name: 'saatica', properties: { MERCHANT_NAME: 'ساعتیکا', CASH_BACK: '7', REFERRAL_LINK: 'https://re.searchwise.ir/?puc=s1' }, tags: ['آنلاین,حضوری'], flags: [], categories: [{ display_name: 'مد و پوشاک' }], item_group_type: 'ONLINE' }],
  filters: { categories: [{ third_party_id: 'cat-watch', name: 'ساعت مچی' }, { third_party_id: 'cat-x', name: '' }], merchants: [{ third_party_id: 'm-hakan', name: 'هاکان شاپ' }], price: { min: 1200000, max: 90000000 } },
  has_next: true, session_id: 'sid-1', query_correction: { correction_type: 'NONE', searched_query: 'ساعت' } } };
const SUGGEST = { successful: true, response: { suggested_keywords: ['ساعت هوشمند', 'ساعت دیواری'], suggested_products: [{ type: 'PRODUCT', properties: { PRODUCT_NAME: 'ساعت اپل', PRODUCT_PRICE: '90000000', MERCHANT_NAME: 'دیجی' } }],
  suggested_merchants: [{ type: 'STORE', name: 'saatica', properties: { MERCHANT_NAME: 'ساعتیکا' } }] } };
const STORES = { successful: true, response: { has_next: false, stores: [
  { type: 'STORE', name: 'b-in store', properties: { MERCHANT_NAME: 'شعبه دور' }, tags: ['خرید حضوری'], flags: ['INSTALLMENT_PAYMENT_METHOD_TYPE'], categories: [{ display_name: 'مد و پوشاک', map_icon_color: '#F39277' }], item_group_type: 'IN_STORE',
    branches: [{ display_name: 'شعبه دو', city: 'مشهد', work_time: 'هر روز ۱۰ تا ۲۲', location: { latitude: 36.31, longitude: 59.61 }, address: 'نشانی دو', distance: 1500 }] },
  { type: 'STORE', name: 'a-in store', properties: { MERCHANT_NAME: 'ساعت رضا' }, tags: ['خرید حضوری'], flags: ['FINANCING_PAYMENT_METHOD_TYPE'], categories: [{ display_name: 'مد و پوشاک' }], item_group_type: 'IN_STORE',
    branches: [{ display_name: 'شعبه خیابان شیرازی - مشهد', city: 'مشهد', work_time: 'هر روز هفته 10 تا 22', location: { latitude: 36.2967834, longitude: 59.606694 }, address: 'مشهد، سراب، میدان شهدا', distance: 106 }] }] } };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Snapp Pay as the device sees it, plus Jorin's own two helpers (refresh and H3 cells). */
function setup({ session = SESSION, expireFirst = false, refreshFails = false } = {}) {
  const store = createStore(memoryStorage());
  if (session) store.setSnappPaySession(session, '4567');
  const calls = [], besrah = [];
  let expired = expireFirst;
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
    if (expired && init.headers?.Authorization === `Bearer ${'A'.repeat(50)}`) return json({ successful: false }, 401);
    if (url.endsWith('/wallet/credit/homepage')) return json(HOME);
    if (url.endsWith('/content/search')) return json(SEARCH);
    if (url.endsWith('/content/search/suggest')) return json(SUGGEST);
    if (url.includes('/map/store/list?')) return json(STORES);
    return json({ successful: false }, 404);
  };
  const api = {
    async snappPayRefresh(refresh) { besrah.push(['refresh', refresh]); if (refreshFails) throw Object.assign(new Error('x'), { status: 401 }); expired = false; return { access: 'B'.repeat(50), refresh: 'Q'.repeat(40), expAt: null }; },
    async geoCells(lat, lon, resolution, ring) { besrah.push(['cells', lat, lon, resolution, ring]); return { resolution: 7, cells: ['8743608e9ffffff', '8743608e8ffffff'] }; },
  };
  return { store, calls, besrah, sp: createSnappPay({ api, store, fetchImpl }) };
}

test('the Snapp Pay session is kept on this device only after validation, and «قطع اتصال» removes it', () => {
  const storage = memoryStorage(), store = createStore(storage);
  store.setSnappPaySession({ access: 'x', refresh: 'y' }, '4567');
  assert.equal(store.snappPaySession(), null, 'a malformed session is ignored');
  store.setSnappPaySession(SESSION, '4567');
  assert.deepEqual(store.snappPaySession(), SESSION);
  assert.equal(store.snappPayLink().phoneHint, '4567');
  assert.equal(storage.getItem('besrah:snapppay-session:v1'), null);
  assert.equal(createStore(storage).snappPaySession(), null);
  store.setSnappPaySession(null);
  assert.equal(storage.getItem('besrah:snapppay-session:v1'), null);
  assert.equal(validSnappPaySession(SESSION), true);
});

test('api: login, code, resend and refresh go to Jorin’s relay in POST bodies; Snapp Pay’s own message is kept', async () => {
  const sent = [];
  const api = createApi({ fetch: async (url, init) => {
    sent.push([url, init.method, JSON.parse(init.body)]);
    if (url === 'api/snapppay/login') return json({ status: 'sent', loginId: '11111111-2222-4333-8444-555555555555', expiresInS: 120, resendAfterS: 60, masked: '0912***4567' });
    if (url === 'api/snapppay/verify') return json({ error: 'wrong_code', message: 'کد وارد شده اشتباه است. ۲ تلاش باقی مانده.', remaining: 2 }, 422);
    return json({ error: 'rate_limited', retryAfterS: 55 }, 429);
  } });
  assert.equal((await api.snappPayLogin('09121234567')).masked, '0912***4567');
  await assert.rejects(api.snappPayVerify('11111111-2222-4333-8444-555555555555', '000000'), e => e.reason === 'wrong_code' && e.remaining === 2 && /۲ تلاش/.test(e.providerMessage));
  await assert.rejects(api.snappPayResend('11111111-2222-4333-8444-555555555555'), e => e.reason === 'rate_limited' && e.retryAfterS === 55);
  assert.ok(sent.every(([url, method]) => method === 'POST' && !url.includes('?')));
  assert.deepEqual(sent[0][2], { phone: '09121234567' });
});

test('account, search and in-store map are asked from this device with the person’s token; amounts become tomans', async () => {
  const { sp, calls, besrah } = setup();
  const a = await sp.account();
  assert.deepEqual({ score: a.score, balance: a.balanceToman, installment: a.installmentToman, postpaid: a.postpaidToman, snappOnly: a.snappOnlyToman, total: a.totalCreditToman, settle: a.settleDeadline },
    { score: 3540, balance: 7942755, installment: 7942755, postpaid: 7942755, snappOnly: 2776900, total: 20000000, settle: '2026-11-26' });
  assert.equal(calls[0].url, 'https://app.snapppay.ir/api/credit/api/v1/web/wallet/credit/homepage');
  assert.equal(calls[0].headers.Authorization, `Bearer ${'A'.repeat(50)}`);
  assert.equal(calls[0].headers['X-Parent-App'], 'snappPayPWA');
  assert.equal(calls[0].headers.locale, 'fa', 'the account summary refuses requests without it');
  const r = await sp.search('ساعت', { maxToman: 6000000 });
  const body = calls.find(c => c.url.endsWith('/content/search')).body;
  assert.deepEqual({ user: body.user_id, universal: body.universal_id, source: body.source, max: body.filters.price.max }, { user: 'u-analytics-1', universal: 'f'.repeat(64), source: 'SNAPP_PAY', max: 60000000 });
  assert.equal(r.products.length, 1, 'banners are not results');
  assert.deepEqual({ name: r.products[0].name, price: r.products[0].priceToman, old: r.products[0].oldPriceToman, cashback: r.products[0].cashback, ways: r.products[0].payWays }, { name: 'ساعت مچی الگانس مردانه', price: 5073000, old: 6088000, cashback: 10, ways: ['چهار قسط', 'پرداخت آخر ماه'] });
  assert.equal(r.stores[0].name, 'ساعتیکا');
  const near = await sp.nearby({ lat: 36.2975, lon: 59.6059 });
  assert.deepEqual(besrah.at(-1), ['cells', 36.2975, 59.6059, 7, 1]);
  assert.match(calls.at(-1).url, /hexagon_ids=8743608e9ffffff,8743608e8ffffff&latitude=36.2975&longitude=59.6059/);
  assert.deepEqual(near.branches.map(b => [b.name, b.distanceM]), [['ساعت رضا', 106], ['شعبه دور', 1500]], 'nearest first');
  assert.ok(calls.every(c => c.url.startsWith('https://app.snapppay.ir/')), 'nothing but Snapp Pay itself');
});

test('an expired token is refreshed once through Jorin and the new one replaces the stored one; a dead refresh unlinks', async () => {
  const ok = setup({ expireFirst: true });
  assert.equal((await ok.sp.account()).score, 3540);
  assert.deepEqual(ok.besrah[0], ['refresh', 'R'.repeat(40)]);
  assert.equal(ok.store.snappPaySession().access, 'B'.repeat(50));
  const dead = setup({ expireFirst: true, refreshFails: true });
  await assert.rejects(dead.sp.account(), e => e.kind === 'unauthenticated');
  assert.equal(dead.store.snappPaySession(), null);
});

test('parsers: unknown or broken fields stay unknown, never zero', () => {
  assert.equal(parseAccount({ score: 'x' }).score, null);
  assert.equal(parseAccount({}).balanceToman, null);
  assert.deepEqual(parseSearch({}).products, []);
  assert.deepEqual(parseNearby({ stores: [{ type: 'STORE', properties: { MERCHANT_NAME: 'x' }, branches: [{ location: {} }] }] }), []);
});

test('Profile card: number -> 6-digit code -> linked; Snapp Pay’s wording on a wrong code; «قطع اتصال»', async t => {
  installFoodDom(t);
  const calls = [];
  const api = {
    async snappPayLogin(phone) { calls.push(['login', phone]); return { status: 'sent', loginId: 'id-1', resendAfterS: 60, masked: '0912***4567' }; },
    async snappPayVerify(id, code) { calls.push(['verify', id, code]); if (code !== '123456') throw Object.assign(new Error('x'), { reason: 'wrong_code', providerMessage: 'کد وارد شده اشتباه است. ۲ تلاش باقی مانده.' }); return { status: 'linked', session: SESSION, phoneHint: '4567' }; },
  };
  const store = createStore(memoryStorage());
  const card = createSnappPayLinkCard({ api, store });
  const inputs = () => findAll(card.el, n => n.tagName === 'input');
  assert.match(text(card.el), /نشست اسنپ‌پی فقط روی همین دستگاه می‌ماند/);
  inputs()[0].value = '09121234567';
  await button(card.el, 'دریافت کد اسنپ‌پی').dispatch('click'); await flushView();
  assert.match(text(card.el), /کد اسنپ‌پی به ۰۹۱۲\*\*\*۴۵۶۷ فرستاده شد/);
  inputs()[0].value = '000000';
  await button(card.el, 'ورود به اسنپ‌پی').dispatch('click'); await flushView();
  assert.match(text(card.el), /۲ تلاش باقی مانده/);
  inputs()[0].value = '123456';
  await button(card.el, 'ورود به اسنپ‌پی').dispatch('click'); await flushView();
  assert.deepEqual(calls, [['login', '09121234567'], ['verify', 'id-1', '000000'], ['verify', 'id-1', '123456']]);
  assert.deepEqual(store.snappPaySession(), SESSION);
  assert.match(text(card.el), /وصل است \(شمارهٔ …۴۵۶۷\)/);
  await button(card.el, 'قطع اتصال').dispatch('click');
  assert.equal(store.snappPaySession(), null);
});

test('resend countdown preserves the OTP input through expiry', async t => {
  installFoodDom(t);
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  const api = { snappPayLogin: async () => ({ loginId: 'id-1', resendAfterS: 2 }) };
  const { el } = createSnappPayLinkCard({ api, store: createStore(memoryStorage()) });
  const input = () => findAll(el, n => n.tagName === 'input')[0];
  input().value = '09121234567';
  await button(el, 'دریافت کد اسنپ‌پی').dispatch('click');
  await flushView();
  const code = input();
  code.value = '12';
  t.mock.timers.tick(1000);
  assert.equal(input(), code);
  assert.equal(input().value, '12');
  assert.ok(button(el, 'کد تازه (۱)').disabled);
  code.value += '3456';
  t.mock.timers.tick(1000);
  assert.equal(input(), code);
  assert.equal(input().value, '123456');
  assert.equal(button(el, 'کد تازه').disabled, false);
});

test('account block: the three balances, score and the dates; a passed settlement date is said so', t => {
  installFoodDom(t);
  const a = parseAccount({ ...HOME.response, settleDateHasPassed: true });
  const out = text(snappPayAccountBlock(a));
  assert.match(out, /امتیاز ۳٬?۵۴۰/);
  assert.match(out, /۷٬۹۴۲٬۷۵۵ تومان/);
  assert.match(out, /چهار قسط/); assert.match(out, /پرداخت آخر ماه/); assert.match(out, /خدمات اسنپ \(فقط آخر ماه\)/); assert.match(out, /۲٬۷۷۶٬۹۰۰ تومان/);
  assert.match(out, /یک اعتبار مشترک/); assert.match(out, /خرید حضوری برای همه فعال است/);
  assert.match(out, /مهلت تسویه: .+\(گذشته است\)/);
});

test('خرید با جورین: not linked shows the Snapp Pay login and the curated catalog; linked shows credit, online results and in-store branches with «مسیر»', async t => {
  installFoodDom(t);
  const catalog = createApi({ fetch: async () => json({ total: 0, offset: 0, limit: 10, products: [], snapshot: null, notes: [] }) });
  const { sp, store } = setup({ session: null });
  const goes = [];
  const view = createShopView({ api: { ...catalog, snappPayLogin: async () => ({}) }, store, state: {}, snappPay: sp, actions: { go: (v, o) => goes.push([v, o]), back() {} } });
  view.onShow(); await flushView();
  assert.match(text(view.el), /دریافت کد اسنپ‌پی/);
  assert.equal(findAll(view.el, n => n.getAttribute?.('aria-pressed') === 'true').map(n => n.textContent).includes('کالاهای منتخب'), true);

  store.setSnappPaySession(SESSION, '4567'); await flushView(); await flushView();
  assert.match(text(view.el), /اعتبار اسنپ‌پی/);
  assert.match(text(view.el), /۷٬۹۴۲٬۷۵۵ تومان/);
  const input = findAll(view.el, n => n.tagName === 'input' && n.getAttribute?.('aria-label') === 'جست وجوی کالا')[0];
  input.value = 'ساعت'; input.dispatch('input');
  await new Promise(r => setTimeout(r, 650)); await flushView(); await flushView();
  assert.match(text(view.el), /ساعت مچی الگانس مردانه/);
  assert.match(text(view.el), /۵٬۰۷۳٬۰۰۰ تومان/);
  assert.match(text(view.el), /قسط اول خرید آنلاین در درگاه همان فروشگاه/);

  globalThis.navigator.geolocation = { getCurrentPosition: ok => ok({ coords: { latitude: 36.2975, longitude: 59.6059 } }) };
  input.value = ''; input.dispatch('input');
  await button(view.el, 'حضوری نزدیک من').dispatch('click'); await flushView();
  await button(view.el, 'فروشگاه‌های حضوری نزدیک من').dispatch('click'); await flushView(); await flushView(); await flushView();
  assert.match(text(view.el), /ساعت رضا/);
  assert.match(text(view.el), /۱۱۰ متر/);
  assert.match(text(view.el), /هر روز هفته ۱۰ تا ۲۲/);
  await button(view.el, 'مسیر').dispatch('click');
  assert.deepEqual(goes.at(-1), ['trip', { to: { lat: 36.2967834, lon: 59.606694, name: 'ساعت رضا، شعبه خیابان شیرازی - مشهد' } }]);
});

test('the shop issues a barcode through Jorin, shows only scan data, and removes the expired code', async t => {
  installFoodDom(t);
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  const store = createStore(memoryStorage());
  store.setSnappPaySession(SESSION, '4567');
  const calls = [];
  const image = 'data:image/svg+xml;base64,PHN2Zy8+';
  const api = { async snappPayBarcode(access) {
    calls.push(access);
    return { number: '00123456', image, expiresInMs: 2000 };
  } };
  const snappPay = createSnappPay({ store, api, fetchImpl: async () => json(HOME) });
  const view = createShopView({ actions: {}, store, api, snappPay });
  const barcode = findAll(view.el, n => n.className === 'spay-barcode')[0];
  assert.deepEqual(calls, []);
  await button(barcode, 'دریافت بارکد پرداخت').dispatch('click');
  assert.deepEqual(calls, [SESSION.access]);
  assert.equal(barcode.children.length, 4);   // picture, number, time left, and the after-scan status line
  assert.equal(findAll(barcode, n => n.tagName === 'img')[0].getAttribute('src'), image);
  assert.match(text(barcode), /00123456.*۲/);
  t.mock.timers.tick(1000);
  assert.match(text(barcode), /زمان باقی‌مانده ۰:۰۱/);
  t.mock.timers.tick(1000);
  assert.doesNotMatch(text(barcode), /00123456/);
  assert.equal(findAll(barcode, n => n.tagName === 'img').length, 0);
  assert.ok(button(barcode, 'دریافت بارکد تازه'));
  await button(barcode, 'دریافت بارکد تازه').dispatch('click');
  assert.match(text(barcode), /00123456/);
  view.onHide();
  assert.doesNotMatch(text(barcode), /00123456/);
});

test('barcode refreshes an unauthorized access token once and preserves the official result', async () => {
  const store = createStore(memoryStorage());
  store.setSnappPaySession(SESSION, '4567');
  const calls = [];
  const renewed = { access: 'B'.repeat(50), refresh: 'C'.repeat(40), expAt: null };
  const result = { number: '00123456', image: 'test image', expiresInMs: 30000 };
  const api = {
    async snappPayBarcode(access) {
      calls.push(access);
      if (access === SESSION.access) throw Object.assign(new Error('unauthorized'), { status: 401 });
      return result;
    },
    async snappPayRefresh(refresh) { calls.push(refresh); return renewed; },
  };
  const snappPay = createSnappPay({ store, api });
  assert.deepEqual(await snappPay.barcode(), result);
  assert.deepEqual(calls, [SESSION.access, SESSION.refresh, renewed.access]);
});

test('search options: Snapp Pay’s own sort values, a price range in rials, category and seller filters; the answer lists the filters it offers', async () => {
  const { sp, calls } = setup();
  const r = await sp.search('ساعت', { sort: 'cheapest', minToman: 2000000, maxToman: 6000000, categories: [{ id: 'cat-watch', name: 'ساعت مچی' }, 'cat-watch'], merchants: ['m-hakan'] });
  const body = calls.find(c => c.url.endsWith('/content/search')).body;
  assert.equal(body.sort_type, 'CHEAPEST');
  assert.deepEqual(body.filters, { is_available: true, price: { min: 20000000, max: 60000000 }, categories: ['cat-watch'], merchants: ['m-hakan'] }, 'rials, duplicates dropped');
  assert.deepEqual(r.filters, { categories: [{ id: 'cat-watch', name: 'ساعت مچی' }], merchants: [{ id: 'm-hakan', name: 'هاکان شاپ' }], priceToman: { min: 120000, max: 9000000 } });
  await sp.search('ساعت', { sort: 'bogus' });
  assert.equal(calls.filter(c => c.url.endsWith('/content/search')).at(-1).body.sort_type, 'SIMILAR', 'an unknown sort falls back to relevance');
  await sp.search('ساعت');
  const plain = calls.filter(c => c.url.endsWith('/content/search')).at(-1).body.filters;
  assert.deepEqual(plain, { is_available: true }, 'no filter keys when none are chosen');
  assert.equal(parseFilters(null).priceToman, null);
  assert.deepEqual(parseFilters({ price: { min: 5, max: 5 } }).priceToman, null, 'an empty range is not offered');
});

test('suggestions carry words, a few products and a few shops', async () => {
  const { sp } = setup();
  const s = await sp.suggest('ساعت');
  assert.deepEqual(s.words, ['ساعت هوشمند', 'ساعت دیواری']);
  assert.deepEqual([s.products[0].name, s.products[0].priceToman, s.shops[0].name], ['ساعت اپل', 9000000, 'ساعتیکا']);
});

test('خرید با جورین online search: sort, the answer’s own categories and sellers, and typed suggestions each re-run Snapp Pay’s search with that option', async t => {
  installFoodDom(t);
  const catalog = createApi({ fetch: async () => json({ total: 0, offset: 0, limit: 10, products: [], snapshot: null, notes: [] }) });
  const { sp, store, calls } = setup();
  const view = createShopView({ api: { ...catalog, snappPayLogin: async () => ({}) }, store, state: {}, snappPay: sp, actions: { go() {}, back() {} } });
  view.onShow(); await flushView(); await flushView();
  const input = findAll(view.el, n => n.tagName === 'input' && n.getAttribute?.('aria-label') === 'جست وجوی کالا')[0];
  input.value = 'ساعت'; input.dispatch('input');
  await new Promise(r => setTimeout(r, 700)); await flushView(); await flushView();
  const searches = () => calls.filter(c => c.url.endsWith('/content/search'));
  assert.ok(calls.some(c => c.url.endsWith('/content/search/suggest')), 'typing asks for suggestions');
  assert.match(text(view.el), /ساعت هوشمند/, 'suggested words are shown');
  assert.match(text(view.el), /ارزان ترین/); assert.match(text(view.el), /ساعت مچی/); assert.match(text(view.el), /هاکان شاپ/);
  const before = searches().length;
  await button(view.el, 'ارزان ترین').dispatch('click'); await flushView(); await flushView();
  assert.equal(searches().at(-1).body.sort_type, 'CHEAPEST'); assert.equal(searches().length, before + 1);
  await button(view.el, 'ساعت مچی').dispatch('click'); await flushView(); await flushView();
  assert.deepEqual(searches().at(-1).body.filters.categories, ['cat-watch']);
  assert.equal(searches().at(-1).body.sort_type, 'CHEAPEST', 'the sort stays when a category is chosen');
  assert.match(text(view.el), /ساعت مچی/, 'the offered categories stay so it can be switched or cleared');
  await button(view.el, 'ساعت مچی').dispatch('click'); await flushView(); await flushView();
  assert.equal(searches().at(-1).body.filters.categories, undefined, 'tapping again clears it');
  await button(view.el, 'هاکان شاپ').dispatch('click'); await flushView(); await flushView();
  assert.deepEqual(searches().at(-1).body.filters.merchants, ['m-hakan']);
});

test('credit: one pool; a purchase fits when its price is not more than the balance; four installments split the full price', async () => {
  const { installmentSplit, affordable, creditSnapshot, creditChanges } = await import('./snapppay.js');
  assert.deepEqual(installmentSplit(1000003), { first: 250003, rest: 250000, count: 4 });
  assert.equal(installmentSplit(0), null);
  const a = { balanceToman: 7942755, totalCreditToman: 20000000, debtToman: 12057245, score: 3540 };
  assert.equal(affordable(7942755, a), true); assert.equal(affordable(7942756, a), false); assert.equal(affordable(null, a), null);
  const s1 = creditSnapshot(a, new Date(2026, 10, 20)), s2 = creditSnapshot({ ...a, totalCreditToman: 25000000, score: 3600 }, new Date(2026, 11, 6));
  assert.equal(s1.d, '2026-11-20');
  assert.deepEqual(creditChanges([s1, s2]).map(c => [c.kind, c.from, c.to]), [['score', 3540, 3600], ['limit', 20000000, 25000000]]);
});

test('credit history stays on the device, one snapshot a day, and the card lists the changes', async t => {
  installFoodDom(t);
  const { createStore } = await import('./store.js');
  const m = new Map(), st = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const store = createStore(st);
  store.recordCredit({ d: '2026-11-20', total: 20000000, balance: 1, debt: 2, score: 3540 });
  store.recordCredit({ d: '2026-11-20', total: 20000000, balance: 5, debt: 2, score: 3540 });
  store.recordCredit({ d: '2026-12-06', total: 25000000, balance: 5, debt: 2, score: 3540 });
  const h2 = createStore(st).creditHistory();
  assert.equal(h2.length, 2); assert.equal(h2[0].balance, 5);
  const out = text(snappPayAccountBlock(parseAccount(HOME.response), { history: h2 }));
  assert.match(out, /سقف از ۲۰ میلیون به ۲۵ میلیون/);
});

test('a product without its own address buys through the same seller\'s shop; with none it offers the seller\'s other goods', async t => {
  installFoodDom(t);
  const { productLink, productCard } = await import('./ui/snapppay-cards.js');
  const stores = [{ name: 'ساعتیکا', venture: 'saatica', link: 'https://re.searchwise.ir/?puc=s1' }];
  assert.equal(productLink({ link: 'https://re.searchwise.ir/?puc=p1', merchant: 'x' }, stores), 'https://re.searchwise.ir/?puc=p1');
  assert.equal(productLink({ link: null, merchant: 'ساعتیکا' }, stores), 'https://re.searchwise.ir/?puc=s1');
  assert.equal(productLink({ link: null, merchant: 'ساعتی کا' }, stores), 'https://re.searchwise.ir/?puc=s1');
  assert.equal(productLink({ link: null, merchant: 'ناشناس' }, stores), null);
  const seen = [];
  const card = productCard({ name: 'کالا', priceToman: 1000, merchant: 'ناشناس', link: null }, { openLink() {}, stores, onSeller: n => seen.push(n) });
  const btn = findAll(card, n => n.tagName === 'button')[0];
  assert.ok(btn, 'a button for the seller\'s goods');
  btn.listeners?.get('click')?.() ?? btn.onclick?.();
  assert.deepEqual(seen, ['ناشناس']);
});

test('the Tapsi cars card states the count and the nearest distance', async t => {
  installFoodDom(t);
  const { tapsiNearbyBlock } = await import('./ui/snapp-link.js');
  const flat = n => n.textContent;
  assert.equal(tapsiNearbyBlock(null), null);
  const txt = flat(tapsiNearbyBlock({ count: 3, nearestM: 120, cars: [] }));
  assert.match(txt, /تپسی/); assert.match(txt, /۳ ماشین/); assert.match(txt, /۱۲۰ متر/);
  assert.match(flat(tapsiNearbyBlock({ count: 0, nearestM: null, cars: [] })), /دیده نمی‌شود/);
});

test('خرید با جورین: in-store shops only in the person\'s city, two-row shop strip, buyable products first', async t => {
  installFoodDom(t);
  let gpsCalls = 0; globalThis.navigator.geolocation = { getCurrentPosition: ok => { gpsCalls++; ok({ coords: { latitude: 36.2975, longitude: 59.6059 } }); } };
  const asked = [];
  const sp = {
    linked: () => true, account: async () => ({ balanceToman: 1e9 }), suggest: async () => ({ words: [] }),
    search: async () => ({ hasNext: false, sessionId: 's', corrected: null, filters: null,
      products: [{ name: 'بی‌نشانی', priceToman: 1000, merchant: 'ناشناس', link: null }, { name: 'بانشانی', priceToman: 2000, merchant: 'x', link: 'https://re.searchwise.ir/?puc=p' }],
      stores: [
        { name: 'آنلاین‌فقط', venture: 'a', inStore: false, link: 'https://re.searchwise.ir/?puc=a', channels: ['آنلاین'] },
        { name: 'حضوری‌مشهد', venture: 'm', inStore: true, link: null, channels: ['حضوری'] },
        { name: 'حضوری‌تهران', venture: 't', inStore: true, link: null, channels: ['حضوری'] },
        { name: 'هردو‌تهران', venture: 'b', inStore: true, link: 'https://re.searchwise.ir/?puc=b', channels: ['آنلاین', 'حضوری'] }] }),
    instore: async () => [],
    nearestBranch: async venture => { asked.push(venture); return venture === 'm' ? { distanceM: 2400 } : { distanceM: 900000 }; },
  };
  const store = createStore({ storage: new Map() });
  const view = createShopView({ api: {}, store, state: {}, snappPay: sp, actions: { go() {}, back() {} } });
  view.onShow(); await flushView();
  const input = findAll(view.el, n => n.tagName === 'input' && n.getAttribute?.('aria-label') === 'جست وجوی کالا')[0];
  input.value = 'اسپیکر'; input.dispatch('input');
  await new Promise(r => setTimeout(r, 650)); for (let i = 0; i < 6; i++) await flushView();
  assert.equal(gpsCalls, 0, 'online product search must not ask for position');
  const clickLabel = async label => { const n = findAll(view.el, n => n.tagName === 'button' && n.textContent === label)[0]; assert.ok(n, label); await n.dispatch('click'); await flushView(); };
  await clickLabel('حضوری نزدیک من');
  await clickLabel('فروشگاه‌های حضوری نزدیک من');
  assert.equal(gpsCalls, 1, 'only explicit nearby action asks for position');
  await clickLabel('اسنپ‌پی آنلاین');
  for (let i = 0; i < 6; i++) await flushView();
  const strip = text(findAll(view.el, n => (n.className ?? '').includes('spay-stores__row'))[0]);
  assert.match(strip, /آنلاین‌فقط/);
  assert.match(strip, /حضوری‌مشهد · حضوری، ۲٫۴ کیلومتر|حضوری‌مشهد.*حضوری/);
  assert.doesNotMatch(strip, /حضوری‌تهران/);
  assert.match(strip, /هردو‌تهران/);
  assert.doesNotMatch(strip, /هردو‌تهران · حضوری/);
  assert.deepEqual(asked.sort(), ['b', 'm', 't']);
  const all = text(view.el);
  assert.ok(all.indexOf('بانشانی') < all.indexOf('بی‌نشانی'), 'buyable product first');
});

test('device Snapp Pay: login, resend, verify, refresh and barcode stay on the phone via BesrahNative without hitting Jorin server', async t => {
  installFoodDom(t);
  const { withDeviceSnappPay, code128Image } = await import('./snapppay-device.js');
  const calls = [];
  let serverCalls = 0;
  const native = {
    version: () => 11,
    snappPayRequest(id, key, body, bearer) {
      const payload = body ? JSON.parse(body) : null;
      calls.push({ id, key, payload, bearer });
      queueMicrotask(() => {
        if (key === 'login') {
          globalThis.window.__besrahSnappPayDone(id, 200, JSON.stringify({ status: 'sent', loginId: '11111111-2222-4333-8444-555555555555', expiresInS: 120, resendAfterS: 60, masked: '0912***4567' }));
        } else if (key === 'resend') {
          globalThis.window.__besrahSnappPayDone(id, 429, JSON.stringify({ error: 'rate_limited', retryAfterS: 45 }));
        } else if (key === 'verify') {
          if (payload.code !== '123456') {
            globalThis.window.__besrahSnappPayDone(id, 422, JSON.stringify({ error: 'wrong_code', message: 'کد نادرست است. ۲ تلاش مانده.', remaining: 2 }));
            return;
          }
          globalThis.window.__besrahSnappPayDone(id, 200, JSON.stringify({ status: 'linked', session: SESSION, phoneHint: '4567' }));
        } else if (key === 'refresh') {
          globalThis.window.__besrahSnappPayDone(id, 200, JSON.stringify({ status: 'ok', session: { access: 'B'.repeat(50), refresh: 'Q'.repeat(40), expAt: null } }));
        } else if (key === 'barcode') {
          globalThis.window.__besrahSnappPayDone(id, 200, JSON.stringify({ number: '00123456', expiresInMs: 45000 }));
        }
      });
    },
  };
  const base = {
    async snappPayLogin() { serverCalls++; },
    async snappPayResend() { serverCalls++; },
    async snappPayVerify() { serverCalls++; },
    async snappPayRefresh() { serverCalls++; },
    async snappPayBarcode() { serverCalls++; },
  };
  const api = withDeviceSnappPay(base, native);
  assert.equal(api.deviceSnappPay, true);

  const sent = await api.snappPayLogin('09121234567');
  assert.equal(sent.masked, '0912***4567');
  await assert.rejects(api.snappPayResend(sent.loginId), e => e.kind === 'rate_limited' && e.reason === 'rate_limited' && e.retryAfterS === 45);
  await assert.rejects(api.snappPayVerify(sent.loginId, '000000'), e => e.kind === 'outside_coverage' && e.reason === 'wrong_code' && e.remaining === 2 && /۲ تلاش/.test(e.providerMessage));
  const linked = await api.snappPayVerify(sent.loginId, '123456');
  assert.deepEqual(linked.session, SESSION);
  assert.equal(linked.phoneHint, '4567');

  const refreshed = await api.snappPayRefresh(SESSION.refresh);
  assert.equal(refreshed.access, 'B'.repeat(50));

  const barcode = await api.snappPayBarcode(refreshed.access);
  assert.equal(barcode.number, '00123456');
  assert.equal(barcode.expiresInMs, 45000);
  assert.match(barcode.image, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/);
  assert.equal(barcode.image, code128Image('00123456'));

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(api.snappPayBarcode(refreshed.access, ac.signal), e => e.kind === 'aborted');

  assert.equal(serverCalls, 0);
  assert.deepEqual(calls.map(c => c.key), ['login', 'resend', 'verify', 'verify', 'refresh', 'barcode']);
  assert.equal(calls[5].bearer, refreshed.access);

  const card = createSnappPayLinkCard({ api, store: createStore(memoryStorage()) });
  assert.match(text(card.el), /شماره و کد مستقیم از گوشی شما به اسنپ‌پی می‌رود/);
});
