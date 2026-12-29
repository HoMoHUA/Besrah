// Besfood search view: real view, real API client, test DOM. Location stays explicit; unknown stays unknown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareMenus, freshMenu, createFoodView } from './views/food.js';
import { createApi } from './api.js';
import { installFoodDom, flushView, byClass, button, findAll } from './test-support/food-dom.mjs';

const gps = { latitude: 36.30551234, longitude: 59.58181234 };
const CAPTURED = '2026-10-31T10:00:00.000Z';
const vendor = (id, name, over = {}) => ({
  id, provider: id[0] === 's' ? 'snappfood' : 'tapsifood', name, branch: null, category: 'رستوران', address: null, lat: 36.3, lon: 59.58, distanceM: null, rating: 8.4, commentCount: 20,
  minOrderToman: 150000, minOrderState: 'known', openSnapshot: { value: 'open', capturedAt: CAPTURED, note: 'x' }, capturedAt: CAPTURED, orderUrl: `https://tapsi.food/vendor/${id.slice(2)}`, orderCode: id.slice(2),
  matchedCount: 1, cheapestMatchedToman: 180000, matched: [{ name: 'پیتزا مخصوص', variation: null, category: 'پیتزا', priceToman: 250000, finalPriceToman: 180000, discounted: true, priceState: 'known' }], ...over });
const reply = (vendors, over = {}) => ({ total: vendors.length, offset: 0, limit: 10, vendors, unknownPriceExcluded: 0, notes: ['قیمت ها آخرین مشاهدهٔ ثبت شده اند'],
  snapshot: { capturedFrom: CAPTURED, capturedTo: CAPTURED, ageHours: 96, stale: true }, ...over });

// The item view: the same vendors' matched dishes, one row each (what core's view=items returns).
const itemsReply = (vendors, over = {}) => {
  const items = vendors.flatMap(v => v.matched.map(item => ({ item, vendor: { id: v.id, provider: v.provider, logo: null, name: v.name, branch: v.branch, vertical: 'restaurant', verticalLabel: 'رستوران', distanceM: v.distanceM, rating: v.rating, orderUrl: v.orderUrl, orderCode: v.orderCode, capturedAt: v.capturedAt } })));
  return { total: items.length, offset: 0, limit: 20, items, unknownPriceExcluded: 0, notes: ['قیمت ها آخرین مشاهدهٔ ثبت شده اند'], snapshot: { capturedFrom: CAPTURED, capturedTo: CAPTURED, ageHours: 96, stale: true }, ...over };
};
function setup(t, options, handler) {
  installFoodDom(t, options);
  const requests = [];
  const api = createApi({ fetch: async (url, init) => {
    requests.push({ url, init });
    const out = handler ? await handler(url) : null;
    if (out) return out;
    if (url.startsWith('api/food/search') && /view=items/.test(url)) return new Response(JSON.stringify(itemsReply([vendor('t:aaa', 'پیتزا شمال')])));
    if (url.startsWith('api/food/search')) return new Response(JSON.stringify(reply([vendor('t:aaa', 'پیتزا شمال')])));
    if (url.startsWith('api/food/vendor')) return new Response(JSON.stringify({ ...vendor('t:aaa', 'پیتزا شمال'), menu: [{ category: 'پیتزا', items: [{ name: 'پیتزا مخصوص', variation: null, category: 'پیتزا', priceToman: 250000, finalPriceToman: 250000, discounted: false, priceState: 'known' }, { name: 'پیتزا قارچ', variation: null, category: 'پیتزا', priceToman: null, finalPriceToman: null, discounted: false, priceState: 'unknown' }] }], itemCount: 2, truncated: false }));
    if (url.startsWith('api/food-status')) return new Response(JSON.stringify({ status: 'unknown', observedAt: null }));
    throw new Error('unexpected request: ' + url);
  } });
  const view = createFoodView({ api, state: {}, store: options?.prefs ? { prefs: () => options.prefs } : undefined, actions: options?.actions ?? { go() {} } });
  return { view, requests };
}
const text = view => view.el.textContent;
const search = requests => requests.filter(r => r.url.startsWith('api/food/search'));

test('construction and showing the view never ask for location; the first show runs one search without coordinates', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  await flushView();
  assert.equal(requests.length, 0, 'nothing is fetched until the view is shown');
  view.onShow(); view.onShow(); await flushView();
  assert.equal(calls, 0);
  assert.equal(search(requests).length, 1);
  assert.doesNotMatch(search(requests)[0].url, /lat=|lon=/);
  assert.equal(search(requests)[0].init.credentials, 'omit');
  assert.match(text(view), /پیتزا شمال/);
  assert.match(text(view), /سفارش در تپسی فود/);
});

test('an explicit location tap sends the point rounded to about 100 m, only in the search query, and never stores it', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  view.onShow(); await flushView();
  await button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  assert.equal(calls, 1);
  const last = search(requests).at(-1).url;
  assert.match(last, /lat=36\.306/); assert.match(last, /lon=59\.582/);
  assert.doesNotMatch(last, /36\.30551234|59\.58181234/);
  assert.match(text(view), /ذخیره نمی شود/);
  for (const r of requests) assert.doesNotMatch(r.url + JSON.stringify(r.init), /36\.30551234|59\.58181234/);
  view.onShow(); await flushView();
  assert.equal(calls, 1, 'showing again does not ask again');
});

test('Telegram native location is explicit as well and works without browser geolocation', async t => {
  let nativeCalls = 0;
  const { view, requests } = setup(t, { native: { initData: 'fixture', isVersionAtLeast: () => true, LocationManager: { isInited: true, isLocationAvailable: true, getLocation(ok) { nativeCalls++; ok(gps); } } } });
  view.onShow(); await flushView();
  assert.equal(nativeCalls, 0);
  await button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  assert.equal(nativeCalls, 1);
  assert.match(search(requests).at(-1).url, /lat=36\.306/);
});

test('denied or unsupported location is optional: the search keeps working and says so', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: (_ok, fail) => { calls++; fail({ code: 1 }); } });
  view.onShow(); await flushView();
  await button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  assert.equal(calls, 1);
  assert.match(text(view), /دسترسی به موقعیت داده نشد/);
  assert.match(text(view), /پیتزا شمال/);
  assert.doesNotMatch(search(requests).at(-1).url, /lat=/);
});

test('without any geolocation support the explicit action fails locally and the search still works', async t => {
  const { view } = setup(t);
  view.onShow(); await flushView();
  await button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  assert.match(text(view), /موقعیت در دسترس نیست/);
  assert.match(text(view), /پیتزا شمال/);
});

test('a budget chip is sent as maxPrice, results show known, discounted and unknown prices distinctly, and unknown never reads as zero', async t => {
  const unknown = vendor('s:bbb', 'کبابی', { orderUrl: 'https://snappfood.ir/restaurant/menu/bbb', minOrderToman: null, minOrderState: 'unknown', openSnapshot: { value: 'unknown', capturedAt: null, note: '' },
    matched: [{ name: 'کباب بدون قیمت', variation: null, category: 'کباب', priceToman: null, finalPriceToman: null, discounted: false, priceState: 'unknown' }] });
  const { view, requests } = setup(t, {}, url => url.startsWith('api/food/search') ? new Response(JSON.stringify(reply([vendor('t:aaa', 'پیتزا شمال'), unknown]))) : null);
  view.onShow(); await flushView();
  await button(view.el, 'تا ۱۵۰ هزار').dispatch('click'); await flushView();
  assert.match(search(requests).at(-1).url, /maxPrice=150000/);
  const out = text(view);
  assert.match(out, /۱۸۰٬۰۰۰ تومان/);
  assert.match(out, /۲۵۰٬۰۰۰ تومان/, 'the struck-through list price is kept');
  assert.match(out, /قیمت نامشخص/);
  assert.match(out, /حداقل سفارش نامشخص/);
  assert.match(out, /وضعیت باز بودن نامشخص/);
  assert.match(out, /باز در زمان ثبت/);
  assert.doesNotMatch(out, /(^|\s)۰ تومان/);
  assert.match(out, /قدیمی/);
  assert.match(out, /لحظه ای نیستند/);
});

test('errors, an unavailable index and empty results each show their own state with a retry', async t => {
  let mode = 'error';
  const { view, requests } = setup(t, {}, url => {
    if (!url.startsWith('api/food/search')) return null;
    if (mode === 'error') return new Response('{}', { status: 500 });
    if (mode === 'down') return new Response(JSON.stringify({ error: 'food_index_unavailable' }), { status: 503 });
    if (mode === 'empty') return new Response(JSON.stringify(reply([], { total: 0, notes: [] })));
    if (mode === 'ok' && /view=items/.test(url)) return new Response(JSON.stringify(itemsReply([vendor('t:aaa', 'پیتزا شمال')])));
    return null;
  });
  view.onShow(); await flushView();
  assert.match(text(view), /جست وجو انجام نشد/);
  mode = 'down'; await button(view.el, 'تلاش دوباره').dispatch('click'); await flushView();
  assert.match(text(view), /فهرست غذا اکنون در دسترس نیست/);
  mode = 'empty'; await button(view.el, 'تلاش دوباره').dispatch('click'); await flushView();
  assert.match(text(view), /فعلاً مورد قابل نمایشی/);
  mode = 'ok'; await button(view.el, 'پیتزا').dispatch('click'); await flushView();
  assert.match(text(view), /پیتزا شمال/);
  assert.match(search(requests).at(-1).url, /q=%D9%BE%DB%8C%D8%AA%D8%B2%D8%A7/);
});

test('the vendor page lists the menu with unknown prices marked, a platform order button, and the on-demand status check stays unknown on failure', async t => {
  const { view, requests } = setup(t, {}, url => url.startsWith('api/food-status') ? new Response(JSON.stringify({ error: 'food_status_unavailable', status: 'unknown', observedAt: null }), { status: 503 }) : null);
  view.onShow(); await flushView();
  await button(view.el, 'منو و جزئیات').dispatch('click'); await flushView();
  assert.match(requests.find(r => r.url.startsWith('api/food/vendor')).url, /id=t%3Aaaa/);
  assert.match(text(view), /پیتزا قارچ/);
  assert.match(text(view), /قیمت نامشخص/);
  assert.match(text(view), /سفارش در تپسی فود/);
  await button(view.el, 'بررسی وضعیت').dispatch('click'); await flushView();
  assert.match(byClass(view.el, 'food-card__status').textContent, /وضعیت ثبت‌شدهٔ این فروشگاه: نامشخص/);
  assert.doesNotMatch(byClass(view.el, 'food-card__status').textContent, /زمان بررسی/);
  assert.deepEqual(requests.filter(r => r.url.startsWith('api/food-status')).map(r => r.url), ['api/food-status?vendor=aaa']);
  await findAll(view.el, n => n.tagName === 'button' && n.getAttribute('aria-label') === 'بازگشت به نتایج')[0].dispatch('click'); await flushView();
  assert.match(text(view), /منو و جزئیات/, 'back returns to the results');
});

test('SnappFood vendors say live status is unavailable instead of offering a check', async t => {
  const snapp = vendor('s:ccc', 'اسنپی', { orderUrl: 'https://snappfood.ir/restaurant/menu/ccc' });
  const { view } = setup(t, {}, url => url.startsWith('api/food/vendor') ? new Response(JSON.stringify({ ...snapp, menu: [], itemCount: 0, truncated: false })) : url.startsWith('api/food/search') ? new Response(JSON.stringify(reply([snapp]))) : null);
  view.onShow(); await flushView();
  await button(view.el, 'منو و جزئیات').dispatch('click'); await flushView();
  assert.match(text(view), /بررسی زندهٔ وضعیت برای اسنپ فود در دسترس نیست/);
  assert.match(text(view), /منو در دادهٔ ثبت شده خالی است/);
  assert.match(text(view), /سفارش در اسنپ فود/);
});

test('a food budget stated in Profile starts the first search and is announced; changing the chip drops the announcement', async t => {
  const { view, requests } = setup(t, { prefs: { foodBudgetToman: 150000 } });
  view.onShow(); await flushView();
  assert.match(search(requests)[0].url, /maxPrice=150000/);
  assert.match(text(view), /این سقف را خودتان در پروفایل گذاشته اید/);
  await button(view.el, 'بدون سقف').dispatch('click'); await flushView();
  assert.doesNotMatch(search(requests).at(-1).url, /maxPrice/); assert.doesNotMatch(text(view), /در پروفایل گذاشته اید/);
});

test('no stated budget means no budget: nothing is inferred', async t => {
  const { view, requests } = setup(t, { prefs: {} });
  view.onShow(); await flushView();
  assert.doesNotMatch(search(requests)[0].url, /maxPrice/);
});
test('pictures: the vendor logo and item thumbnails appear when Core gives them, only from the providers’ hosts; none when absent', async t => {
  const pic = 'https://cdn.snappfood.ir/200x201/cdn/34/49/4/product_image/zoodfood/b.jpeg', logo = 'https://cdn.tapsi.food/chef/bl-images/e08e.webp';
  const { view } = setup(t, {}, async url => (url.startsWith('api/food/search') ? new Response(JSON.stringify(reply([
    vendor('t:pic', 'پیتزا عکس‌دار', { logo, matched: [{ name: 'پیتزا مخصوص', variation: null, category: 'پیتزا', priceToman: 250000, finalPriceToman: 250000, discounted: false, priceState: 'known', image: pic },
      { name: 'پیتزا قارچ', variation: null, category: 'پیتزا', priceToman: 200000, finalPriceToman: 200000, discounted: false, priceState: 'known', image: 'https://evil.example/x.jpg' }], matchedCount: 2 }),
    vendor('t:plain', 'پیتزا ساده')]))) : null));
  view.onShow(); await flushView(); await flushView();
  const imgs = findAll(view.el, n => n.tagName === 'img').map(n => [n.getAttribute('src'), n.getAttribute('loading'), n.getAttribute('referrerpolicy')]);
  assert.deepEqual(imgs, [[logo, 'lazy', 'no-referrer'], [pic, 'lazy', 'no-referrer']], 'only provider-host pictures, lazy, no referrer');
});

test('a dish search lists dishes across menus cheapest first, can switch to vendors, and the vendor menu sorts by price with folded search', async t => {
  const menu = { ...vendor('t:aaa', 'پیتزا شمال'), menu: [{ category: 'پیتزا', items: [
    { name: 'پيتزا مخصوص', variation: 'بزرگ', category: 'پیتزا', priceToman: 300000, finalPriceToman: 300000, discounted: false, priceState: 'known' },
    { name: 'پیتزا سبزیجات', variation: null, category: 'پیتزا', priceToman: 150000, finalPriceToman: 150000, discounted: false, priceState: 'known' },
    { name: 'نوشابه', variation: null, category: 'نوشیدنی', priceToman: null, finalPriceToman: null, discounted: false, priceState: 'unknown' }] }], itemCount: 3, truncated: false };
  const { view, requests } = setup(t, {}, url => (url.startsWith('api/food/vendor') ? new Response(JSON.stringify(menu)) : null));
  view.onShow(); await flushView();
  await button(view.el, 'پیتزا').dispatch('click'); await flushView();
  assert.match(search(requests).at(-1).url, /view=items/);
  assert.match(search(requests).at(-1).url, /sort=price/);
  assert.match(text(view), /قلم «پیتزا» در منوها، ارزان‌ترین اول/);
  assert.match(text(view), /پیتزا مخصوص/);
  await button(view.el, 'فروشگاه‌ها').dispatch('click'); await flushView();
  assert.doesNotMatch(search(requests).at(-1).url, /view=items/);
  await button(view.el, 'غذاها، ارزان‌ترین اول').dispatch('click'); await flushView();
  await button(view.el, 'منوی کامل').dispatch('click'); await flushView();
  await button(view.el, 'ارزان‌ترین').dispatch('click'); await flushView();
  const names = findAll(view.el, n => n.className === 'fd-item__name').map(n => n.textContent);
  assert.match(names[0], /سبزیجات/); assert.match(names[1], /مخصوص/); assert.match(names[2], /نوشابه/);
  // «پیتزا» typed with a Persian ی finds the item written with an Arabic ي
  const box = findAll(view.el, n => n.tagName === 'input' && /منوی این فروشگاه/.test(n.placeholder ?? n.attributes?.placeholder ?? ''))[0];
  if (box) { box.value = 'پیتزا مخصوص'; box.dispatch?.('input'); await flushView();
    const left = findAll(view.el, n => n.className === 'fd-item__name').map(n => n.textContent);
    assert.equal(left.length, 1); assert.match(left[0], /مخصوص/); }
});

test('Ask refinements reuse existing food query and budget, request location only for distance, and sort real results', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  view.onShow({ q: 'پیتزا', budget: 250000 }); await flushView();
  assert.equal(view.refineAsk('price'), true); await flushView();
  let query = new URL(search(requests).at(-1).url, 'https://example.test/').searchParams;
  assert.equal(query.get('q'), 'پیتزا');
  assert.equal(query.get('maxPrice'), '250000');
  assert.equal(query.get('sort'), 'price');
  assert.equal(calls, 0);
  assert.equal(view.refineAsk('distance'), true); await flushView();
  query = new URL(search(requests).at(-1).url, 'https://example.test/').searchParams;
  assert.equal(query.get('sort'), 'distance');
  assert.equal(query.get('q'), 'پیتزا');
  assert.equal(query.get('maxPrice'), '250000');
  assert.equal(query.get('lat'), '36.306');
  assert.equal(calls, 1);
  view.refineAsk('distance'); await flushView();
  assert.equal(calls, 1);
  assert.equal(view.refineAsk('unsupported'), false);
});

test('Ask distance refinement falls back to ordinary food search after denied location', async t => {
  const { view, requests } = setup(t, { browser: (_ok, fail) => fail({ code: 1 }) });
  view.onShow({ q: 'پیتزا' }); await flushView();
  assert.equal(view.refineAsk('distance'), true); await flushView();
  const query = new URL(search(requests).at(-1).url, 'https://example.test/').searchParams;
  assert.equal(query.get('sort'), 'price');
  assert.equal(query.has('lat'), false);
  assert.match(text(view), /دسترسی به موقعیت داده نشد/);
});


test('late location success after hide cannot send or retain coordinates, including after re-show', async t => {
  let finish;
  const { view, requests } = setup(t, { browser: ok => { finish = ok; } });
  view.onShow(); await flushView();
  const pending = button(view.el, 'نزدیک من').dispatch('click');
  await flushView(); view.onHide(); view.onShow(); await flushView();
  const before = search(requests).length;
  finish({ coords: gps }); await pending; await flushView();
  assert.equal(search(requests).length, before, 'no search after stale GPS callback');
  await button(view.el, 'پیتزا').dispatch('click'); await flushView();
  assert.doesNotMatch(search(requests).at(-1).url, /lat=|lon=/, 'stale coordinates were not retained');
});

test('late location failure after hide cannot trigger a search', async t => {
  let fail;
  const { view, requests } = setup(t, { browser: (_ok, reject) => { fail = reject; } });
  view.onShow(); await flushView();
  const pending = button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  view.onHide(); const before = search(requests).length;
  fail({ code: 1 }); await pending; await flushView();
  assert.equal(search(requests).length, before);
});


test('selecting a saved place invalidates pending GPS without replacing that place', async t => {
  let finish;
  installFoodDom(t, { browser: ok => { finish = ok; } });
  const requests = [];
  const api = { foodSearch: async q => { requests.push(q); return reply([]); } };
  const place = { id: 'home', title: 'خانهٔ من', kind: 'home', lat: 36.2, lon: 59.4 };
  const store = { places: () => [place], setActivePlace() {} };
  const view = createFoodView({ api, store, actions: { go() {} } });
  view.onShow(); await flushView();
  const pending = button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  await button(view.el, 'خانهٔ من').dispatch('click'); await flushView();
  const before = requests.length;
  finish({ coords: gps }); await pending; await flushView();
  assert.equal(requests.length, before);
  assert.equal(requests.at(-1).lat, 36.2); assert.equal(requests.at(-1).lon, 59.4);
  await button(view.el, 'پیتزا').dispatch('click'); await flushView();
  assert.equal(requests.at(-1).lat, 36.2); assert.equal(requests.at(-1).lon, 59.4);
});

test('hidden food requests cannot render after abort even if their API ignores abort', async t => {
  installFoodDom(t);
  let finish;
  const api = { foodSearch: () => new Promise(resolve => { finish = resolve; }) };
  const view = createFoodView({ api, actions: { go() {} } });
  view.onShow(); view.onHide();
  finish(reply([vendor('t:late', 'نتیجهٔ قدیمی')])); await flushView();
  assert.doesNotMatch(text(view), /نتیجهٔ قدیمی/);
});


test('food resumes an aborted search when shown again', async t => {
  installFoodDom(t);
  const resolvers = [];
  const api = { foodSearch: () => new Promise(resolve => resolvers.push(resolve)) };
  const view = createFoodView({ api, actions: { go() {} } });
  view.onShow(); view.onHide(); view.onShow();
  assert.equal(resolvers.length, 2, 'aborted loading must restart');
  resolvers[1](reply([vendor('t:new', 'نتیجهٔ تازه')])); await flushView();
  resolvers[0](reply([vendor('t:old', 'نتیجهٔ قدیمی')])); await flushView();
  assert.match(text(view), /نتیجهٔ تازه/); assert.doesNotMatch(text(view), /نتیجهٔ قدیمی/);
});

test('a fresh location request after hide wins over an older callback', async t => {
  const callbacks = [];
  const { view, requests } = setup(t, { browser: ok => callbacks.push(ok) });
  view.onShow(); await flushView();
  const old = button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  view.onHide(); view.onShow(); await flushView();
  const current = button(view.el, 'نزدیک من').dispatch('click'); await flushView();
  callbacks[1]({ coords: { latitude: 36.2, longitude: 59.4 } }); await current; await flushView();
  const before = search(requests).length;
  callbacks[0]({ coords: gps }); await old; await flushView();
  assert.equal(search(requests).length, before);
  assert.match(search(requests).at(-1).url, /lat=36\.2/);
});


test('explicit arbitrary food budget stays exact across a follow-up and is not attributed to Profile', async t => {
  const { view, requests } = setup(t, { prefs: {} });
  view.onShow({ q: 'پیتزا', budget: 230000 }); await flushView();
  assert.equal(view.refineAsk('price'), true); await flushView();
  const query = new URL(search(requests).at(-1).url, 'https://example.test/').searchParams;
  assert.equal(query.get('q'), 'پیتزا');
  assert.equal(query.get('maxPrice'), '230000');
  assert.doesNotMatch(text(view), /این سقف را خودتان در پروفایل گذاشته اید/);
});

test('leaving before the first GPS search resumes once without reading GPS again', async t => {
  const callbacks = [];
  const { view, requests } = setup(t, { browser: ok => callbacks.push(ok) });
  view.onShow({ q: 'پیتزا', near: true, budget: 180000 }); await flushView();
  view.onHide(); view.onShow(); await flushView();
  callbacks[0]({ coords: gps }); await flushView();
  assert.equal(callbacks.length, 1);
  assert.equal(search(requests).length, 1);
  assert.match(search(requests)[0].url, /maxPrice=180000/);
  assert.doesNotMatch(search(requests)[0].url, /lat=/);
});

test('food history restores menu, category, query and results without another request', async t => {
  const ids = [];
  const push = (_, id) => ids.push(id);
  const { view, requests } = setup(t, { actions: { markView: push, pushView: push } });
  view.onShow(); await flushView();
  await button(view.el, 'منو و جزئیات').dispatch('click'); await flushView();
  await button(view.el, 'پیتزا').dispatch('click');
  const filter = () => findAll(view.el, n => n.tagName === 'input' && n.getAttribute('aria-label') === 'جست وجو در منو')[0];
  await filter().dispatch('input', 'ق');
  await filter().dispatch('input', 'قارچ');
  assert.equal(ids.length, 4);
  assert.doesNotMatch(text(view), /مخصوص/);
  view.applyViewToken(ids[2]);
  assert.match(text(view), /مخصوص/);
  view.applyViewToken(ids[3]);
  assert.doesNotMatch(text(view), /مخصوص/);
  view.applyViewToken(ids[0]);
  assert.match(text(view), /منو و جزئیات/);
  assert.equal(requests.length, 2);
});

test('same dish comparison excludes stale shops, future clocks, duplicates and different portions', () => {
  const now = Date.parse(CAPTURED) + 3600000;
  const rows = itemsReply([vendor('s:one','اول'),vendor('t:two','دوم')]).items;
  assert.deepEqual(compareMenus(rows, now), []);
  for (const row of rows) row.listing = { comparisonKey: 'same', validUntil: new Date(now + 60000).toISOString() };
  rows[1].vendor.vertical = 'grocery';
  assert.equal(compareMenus(rows, now).length, 0);
  rows[1].vendor.vertical = 'restaurant';
  assert.equal(freshMenu(CAPTURED, now - 3600001), false);
  assert.equal(compareMenus(rows, now + 48 * 3600000).length, 0);
  assert.equal(compareMenus([...rows, rows[1]], now)[0].length, 2);
  rows[1].item.variation = 'دو نفره';
  assert.equal(compareMenus(rows, now).length, 0);
});
