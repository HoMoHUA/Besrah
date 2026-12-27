// Besshop view: unresolved prices stay unresolved, nothing is claimed live, merchant links are explicit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createShopView } from './views/shop.js';
import { createApi } from './api.js';
import { installFoodDom, flushView, button, findAll } from './test-support/food-dom.mjs';

const OBS = '2026-11-04T10:00:00.000Z';
const product = (id, title, over = {}) => ({ id, title, brand: 'برند', category: 'هدفون', observedAt: OBS, source: { kind: 'x', url: 'https://www.technolife.com/product-1/' }, minToman: 1000000, maxToman: 1400000, resolvedOffers: 3, offerCount: 3, priceState: 'compared', ...over });
const list = (products, over = {}) => ({ total: products.length, offset: 0, limit: 10, products, snapshot: { observedFrom: OBS, observedTo: OBS, ageHours: 60, stale: true }, notes: ['قیمت ها لحظه ای نیستند.'], ...over });
const offer = (seller, state, price, over = {}) => ({ seller, merchant: 'تکنولایف', state, priceToman: price, priceCandidatesToman: [], reason: null, spreadWarning: false, matchState: 'listing_declared', variantUnresolved: ['رنگ'], stock: 'unknown', availabilityDeclared: 'InStock', shipping: 'unknown', url: 'https://www.technolife.com/product-1/', ...over });

function setup(t, handler, prefs) {
  installFoodDom(t);
  const requests = [];
  const api = createApi({ fetch: async url => {
    requests.push(url);
    const out = handler ? await handler(url) : null;
    if (out) return out;
    if (url.startsWith('api/shop/search')) return new Response(JSON.stringify(list([product('tl:1', 'هدفون سونی'), product('tl:3', 'اسپیکر', { priceState: 'unresolved', minToman: null, maxToman: null, resolvedOffers: 0 })])));
    if (url.startsWith('api/shop/product')) return new Response(JSON.stringify({ ...product('tl:1', 'هدفون سونی'), offers: [offer('الف', 'resolved', 1000000), offer('ب', 'unresolved', null, { priceCandidatesToman: [1100000, 1200000], reason: 'same_seller_multiple_prices' }), offer('ج', 'quarantined', null, { reason: 'outlier_vs_median' })],
      spread: { minToman: 1000000, maxToman: 1400000, ratio: 1.4 }, snapshot: { observedAt: OBS, ageHours: 60, stale: true }, variantBasis: 'x', notes: ['ارزان ترین بودن در بازار ادعا نمی شود.'] }));
    throw new Error('unexpected ' + url);
  } });
  const view = createShopView({ api, state: {}, store: prefs ? { prefs: () => prefs } : undefined, actions: { go() {} } });
  return { view, requests };
}
const text = v => v.el.textContent;

test('first show runs one search; results show ranges, unresolved products without any price, and a stale non-live note', async t => {
  const { view, requests } = setup(t);
  view.onShow(); view.onShow(); await flushView();
  assert.equal(requests.length, 1);
  const out = text(view);
  assert.match(out, /هدفون سونی/); assert.match(out, /۱٬۰۰۰٬۰۰۰ تومان/); assert.match(out, /۱٬۴۰۰٬۰۰۰ تومان/);
  assert.match(out, /قیمت قابل اتکا ندارد/);
  assert.match(out, /قدیمی/); assert.match(out, /لحظه ای نیستند/);
  assert.doesNotMatch(out, /(^|\s)۰ تومان/);
});

test('a budget chip becomes maxPrice and a quick term becomes q', async t => {
  const { view, requests } = setup(t);
  view.onShow(); await flushView();
  await button(view.el, 'تا ۲ میلیون').dispatch('click'); await flushView();
  assert.match(requests.at(-1), /maxPrice=2000000/);
  await button(view.el, 'هدفون').dispatch('click'); await flushView();
  assert.match(requests.at(-1), /q=%D9%87%D8%AF%D9%81%D9%88%D9%86/);
});

test('the comparison page lists resolved, unresolved and quarantined offers differently and never mentions stock as known', async t => {
  const { view, requests } = setup(t);
  view.onShow(); await flushView();
  await button(view.el, 'مقایسهٔ فروشندگان').dispatch('click'); await flushView();
  assert.match(requests.at(-1), /id=tl%3A1/);
  const out = text(view);
  assert.match(out, /چند قیمت متفاوت \(۱٬۱۰۰٬۰۰۰ تومان، ۱٬۲۰۰٬۰۰۰ تومان\)؛ تنوع نامشخص/);
  assert.match(out, /قیمت غیرعادی؛ کنار گذاشته شد/);
  assert.match(out, /موجودی و ارسال نامعلوم/);
  assert.match(out, /۱٫۴ برابر/);
  assert.match(out, /ارزان ترین بودن در بازار ادعا نمی شود/);
  assert.equal(findAll(view.el, n => n.tagName === 'button' && n.textContent === 'مشاهده در تکنولایف').length, 3);
  assert.doesNotMatch(out, /موجود است|ارسال رایگان/);
});

test('errors and an unavailable catalog show retry; empty results explain the small catalog', async t => {
  let mode = 'error';
  const { view } = setup(t, url => {
    if (!url.startsWith('api/shop/search')) return null;
    if (mode === 'error') return new Response('{}', { status: 500 });
    if (mode === 'down') return new Response('{}', { status: 503 });
    if (mode === 'empty') return new Response(JSON.stringify(list([], { total: 0 })));
    return null;
  });
  view.onShow(); await flushView();
  assert.match(text(view), /جست وجو انجام نشد/);
  mode = 'down'; await button(view.el, 'تلاش دوباره').dispatch('click'); await flushView();
  assert.match(text(view), /فهرست کالا اکنون در دسترس نیست/);
  mode = 'empty'; await button(view.el, 'تلاش دوباره').dispatch('click'); await flushView();
  assert.match(text(view), /چند کالای منتخب/);
});

test('the Core label is shown on the cheapest resolved offer with its own sentence, and the caveat about colour, warranty and shipping', async t => {
  const decision = { status: 'ok', notes: ['برچسب فقط برای کالاهای دارای واریانت تأییدشده و قیمت تازه در همین فهرست است؛ ارسال، گارانتی و موجودی بررسی نشده‌اند.'],
    bySeller: { 'الف': { labels: ['کمترین قیمت ثبت‌شدهٔ کالا در همین فهرست'], claims: ['x'] }, 'ب': { labels: [], claims: [] }, 'ج': { labels: [], claims: [] } } };
  const { view } = setup(t, url => (url.startsWith('api/shop/product') ? new Response(JSON.stringify({ ...product('tl:1', 'هدفون سونی'), decision, offers: [offer('الف', 'resolved', 1000000), offer('ب', 'unresolved', null, { priceCandidatesToman: [1100000, 1200000] }), offer('ج', 'quarantined', null)],
    spread: null, snapshot: { observedAt: OBS, ageHours: 5, stale: false }, variantBasis: 'x', notes: [] })) : null));
  view.onShow(); await flushView();
  await button(view.el, 'مقایسهٔ فروشندگان').dispatch('click'); await flushView();
  const out = text(view);
  assert.equal((out.match(/کمترین قیمت ثبت‌شدهٔ کالا در همین فهرست/g) ?? []).length, 1);
  assert.match(out, /ارسال، گارانتی و موجودی بررسی نشده‌اند/);
  assert.doesNotMatch(out, /ارزان ترین بازار/);
});

test('a shopping budget stated in Profile starts the first search and is announced', async t => {
  const { view, requests } = setup(t, null, { shopBudgetToman: 2000000 });
  view.onShow(); await flushView();
  assert.match(requests[0], /maxPrice=2000000/); assert.match(text(view), /این سقف را خودتان در پروفایل گذاشته اید/);
  await button(view.el, 'بدون سقف').dispatch('click'); await flushView();
  assert.doesNotMatch(requests.at(-1), /maxPrice/); assert.doesNotMatch(text(view), /در پروفایل گذاشته اید/);
});

test('with no stated shopping budget nothing is inferred', async t => {
  const { view, requests } = setup(t, null, {});
  view.onShow(); await flushView();
  assert.doesNotMatch(requests[0], /maxPrice/);
});

test('cards and the comparison page say the sellers come from one marketplace page, and link to that product page', async t => {
  const one = { merchants: ['تکنولایف'], comparisonScope: 'single_marketplace' };
  const opened = [];
  const { view } = setup(t, url => {
    if (url.startsWith('api/shop/search')) return new Response(JSON.stringify(list([product('tl:1', 'هدفون سونی', one)])));
    if (url.startsWith('api/shop/product')) return new Response(JSON.stringify({ ...product('tl:1', 'هدفون سونی', one), offers: [offer('الف', 'resolved', 1000000)], spread: null,
      snapshot: { observedAt: OBS, ageHours: 60, stale: true }, variantBasis: 'x', notes: [] }));
    return null;
  });
  globalThis.window = { open: url => opened.push(url) };
  t.after(() => { delete globalThis.window; });
  view.onShow(); await flushView();
  assert.match(text(view), /فقط فروشندگان صفحهٔ تکنولایف؛ مقایسهٔ کل بازار نیست/);
  await button(view.el, 'مقایسهٔ فروشندگان').dispatch('click'); await flushView();
  assert.match(text(view), /مقایسهٔ کل بازار نیست/);
  await button(view.el, 'صفحهٔ محصول در تکنولایف').dispatch('click');
  assert.deepEqual(opened, ['https://www.technolife.com/product-1/']);
});

test('a product without a safe https source gets no source button', async t => {
  const { view } = setup(t, url => (url.startsWith('api/shop/product') ? new Response(JSON.stringify({ ...product('tl:1', 'هدفون', { source: { kind: 'x', url: 'javascript:alert(1)' }, merchants: ['تکنولایف'] }), offers: [], spread: null, snapshot: { observedAt: OBS, ageHours: 1, stale: false }, variantBasis: 'x', notes: [] })) : null));
  view.onShow(); await flushView();
  await button(view.el, 'مقایسهٔ فروشندگان').dispatch('click'); await flushView();
  assert.equal(findAll(view.el, n => n.tagName === 'button' && /صفحهٔ محصول/.test(n.textContent)).length, 0);
});

test('Ask price refinement uses the existing catalog search with its query and budget', async t => {
  const { view, requests } = setup(t);
  view.onShow(); await flushView();
  assert.equal(view.refineAsk('price'), false, 'no product query yet');
  view.onShow({ q: 'هدفون', budget: 2000000 }); await flushView();
  const before = requests.length;
  assert.equal(view.refineAsk('distance'), false);
  assert.equal(requests.length, before);
  assert.equal(view.refineAsk('price'), true); await flushView();
  const query = new URL(requests.at(-1), 'https://example.test/').searchParams;
  assert.equal(query.get('q'), 'هدفون');
  assert.equal(query.get('maxPrice'), '2000000');
  assert.equal(query.get('sort'), 'price');
});


function onlineFixture(t) {
  let gpsCalls = 0, branchCalls = 0;
  installFoodDom(t, { browser: ok => { gpsCalls++; ok({ coords: { latitude: 36.3, longitude: 59.6 } }); } });
  const calls = [];
  const snappPay = {
    linked: () => true, account: async () => ({}),
    search: async (q, options) => { calls.push({ q, ...options }); return {
      products: [ { name: 'cheap-unlinked', priceToman: 10, merchant: 'none', payWays: [] },
        { name: 'expensive-linked', priceToman: 20, link: 'https://example.test/item', payWays: [] } ],
      stores: [{ name: 'store', venture: 'store', inStore: true }], hasNext: false, filters: null,
    }; },
    nearestBranch: async () => { branchCalls++; return { distanceM: 100 }; },
  };
  const view = createShopView({ api: {}, snappPay, actions: { go() {} } });
  return { view, calls, gpsCalls: () => gpsCalls, branchCalls: () => branchCalls };
}

test('online price refinement never starts GPS or branch lookup', async t => {
  const f = onlineFixture(t);
  f.view.onShow({ q: 'هدفون' }); await flushView(); await flushView();
  assert.equal(f.view.refineAsk('price'), true); await flushView(); await flushView();
  assert.equal(f.calls.at(-1).sort, 'cheapest');
  assert.equal(f.gpsCalls(), 0, 'online price search must not prompt for GPS');
  assert.equal(f.branchCalls(), 0);
});

test('online cheapest order preserves provider order even when cheaper product lacks a link', async t => {
  const f = onlineFixture(t);
  f.view.onShow({ q: 'هدفون' }); await flushView(); await flushView();
  f.view.refineAsk('price'); await flushView(); await flushView();
  const names = findAll(f.view.el, n => n.className.split(' ').includes('spay-prod__name')).map(n => n.textContent);
  assert.deepEqual(names, ['cheap-unlinked', 'expensive-linked']);
});


test('online relevance prioritizes linked products, while cheapest and expensive preserve provider order across pages', async t => {
  installFoodDom(t, { browser: () => { throw new Error('unexpected GPS'); } });
  const calls = [];
  const snappPay = { linked: () => true, account: async () => ({}), search: async (q, opts) => {
    calls.push(opts);
    const suffix = String(opts.page);
    return { products: [{ name: 'unlinked-' + suffix, priceToman: 10, payWays: [] },
      { name: 'linked-' + suffix, priceToman: 20, link: 'https://example.test/item', payWays: [] }],
      stores: [], hasNext: opts.page === 1, filters: null };
  } };
  const view = createShopView({ api: {}, snappPay, actions: { go() {} } });
  const names = () => findAll(view.el, n => n.className.split(' ').includes('spay-prod__name')).map(n => n.textContent);
  view.onShow({ q: 'هدفون' }); await flushView();
  assert.deepEqual(names(), ['linked-1', 'unlinked-1']);
  view.refineAsk('price'); await flushView();
  await button(view.el, 'نمایش بیشتر').dispatch('click'); await flushView();
  assert.deepEqual(names(), ['unlinked-1', 'linked-1', 'unlinked-2', 'linked-2']);
  assert.equal(calls.at(-1).sort, 'cheapest'); assert.equal(calls.at(-1).page, 2);
  await button(view.el, 'گران ترین').dispatch('click'); await flushView();
  await button(view.el, 'نمایش بیشتر').dispatch('click'); await flushView();
  assert.deepEqual(names(), ['unlinked-1', 'linked-1', 'unlinked-2', 'linked-2']);
  assert.equal(calls.at(-1).sort, 'expensive'); assert.equal(calls.at(-1).page, 2);
});

test('explicit shop budget overrides profile even when custom or equal to an existing chip', async t => {
  const { view, requests } = setup(t, null, { shopBudgetToman: 2000000 });
  view.onShow(); await flushView();
  view.onShow({ q: 'هدفون', budget: 2000000 }); await flushView();
  assert.doesNotMatch(text(view), /در پروفایل گذاشته اید/);
  view.onShow({ q: 'هدفون', budget: 3000000 }); await flushView();
  assert.match(requests.at(-1), /maxPrice=3000000/);
  assert.doesNotMatch(text(view), /در پروفایل گذاشته اید/);
});

for (const action of ['hide', 'switch', 'manual', 'denied']) {
  test('nearby location lifecycle: ' + action, async t => {
    let finish, fail;
    const points = [];
    installFoodDom(t, { browser: (ok, bad) => { finish = ok; fail = bad; } });
    const place = { id: 'p1234', title: 'دفتر', kind: 'work', lat: 36.2, lon: 59.4 };
    const view = createShopView({ api: {}, actions: { go() {} }, store: { places: () => [place] },
      snappPay: { linked: () => true, account: async () => ({}),
        instore: async (_, at) => { points.push(at); return []; },
        search: async () => ({ products: [], stores: [], hasNext: false }) } });
    view.onShow({ q: 'هدفون' }); await flushView();
    const tap = async label => { await button(view.el, label).dispatch('click'); await flushView(); };
    await tap('حضوری نزدیک من');
    await tap('فروشگاه‌های حضوری نزدیک من');
    if (action === 'hide') view.onHide();
    if (action === 'switch') await tap('اسنپ‌پی آنلاین');
    if (action === 'denied') { fail({ code: 1 }); await flushView(); }
    const manual = action === 'manual' || action === 'denied';
    if (manual) await tap('دفتر');
    if (action !== 'denied') finish({ coords: { latitude: 36.3, longitude: 59.6 } });
    await flushView();
    assert.deepEqual(points, manual ? [{ lat: place.lat, lon: place.lon }] : []);
  });
}
