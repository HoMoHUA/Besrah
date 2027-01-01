// Rahyab view: real view + real API client + test DOM. Unknown stays unknown, location only on an explicit tap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTripView, durationLabel } from './views/trip.js';
import { createApi } from './api.js';
import { installFoodDom, flushView, button, findAll, byClass } from './test-support/food-dom.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const gps = { latitude: 36.30791234, longitude: 59.59711234 };
const metroOption = (over = {}) => ({ id: 'm', kind: 'metro', title: 'مترو از شریعتی به غدیر', leaveAt: '16:54', leaveEpoch: 1, arriveAt: '17:41', arriveEpoch: 2, totalS: 2829,
  legs: [
    { type: 'walk', from: 'مبدأ', to: 'ایستگاه شریعتی', durationS: 1914, distanceM: 2400, basis: 'routed', straightLineM: 1900 },
    { type: 'station_access', durationS: 180, basis: 'assumption' },
    { type: 'metro', line: 1, service: 'A', toward: 'غدیر', from: 'شریعتی', to: 'غدیر', departAt: '17:30', arriveAt: '17:40', durationS: 608, basis: 'model', confidence: 'official_sheet_phase', eventId: 'ev1_x' },
    { type: 'station_egress', durationS: 120, basis: 'assumption' },
    { type: 'walk', from: 'ایستگاه غدیر', to: 'مقصد', durationS: 7, distanceM: 9, basis: 'routed', straightLineM: 8 }],
  ifMissed: { departAt: '17:37', arriveAt: '17:49' }, notes: [], ...over });
const reply = (over = {}) => ({ schemaVersion: 1, status: 'ok', reason: 'ok', readyAt: 'x', readyEpoch: 1, options: [metroOption()], assumptions: {}, routing: { provider: 'neshan', trafficLabel: 'ترافیک را مسیریاب برای خودرو لحاظ می کند.' }, disclaimers: ['زمان مترو از مدل برنامهٔ قطار می آید، نه موقعیت زنده.'], ...over });

function setup(t, options, handler) {
  installFoodDom(t, options);
  const requests = [];
  const api = createApi({ fetch: async (url, init) => {
    requests.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    const out = handler ? await handler(url, init) : null;
    if (out) return out;
    if (url === 'api/places') return new Response(JSON.stringify({ schemaVersion: 1, geocoder: 'ok', places: [{ kind: 'address', name: 'دانشگاه فردوسی', lat: 36.29421, lon: 59.59678, precision: 'geocoded', source: 'neshan_geocoding' }, { kind: 'station', name: 'ایستگاه غدیر', lat: 36.25683, lon: 59.6202, precision: 'station', source: 'network' }] }));
    if (url === 'api/trip') return new Response(JSON.stringify(reply()));
    throw new Error('unexpected request ' + url);
  } });
  const view = createTripView({ api, state: {}, store: options?.prefs ? { prefs: () => options.prefs, setPrefs: v => { options.prefs = v; options.saved?.push(v); } } : undefined, actions: { go() {} } });
  return { view, requests };
}
const text = v => v.el.textContent;
const pickInput = (view, label) => findAll(view.el, n => n.tagName === 'input' && n.getAttribute('aria-label') === label)[0];
async function choose(view, label, query, placeName) {
  await pickInput(view, label).dispatch('input', query); await wait(450); await flushView();
  const place = findAll(view.el, n => n.tagName === 'button' && n.getAttribute('role') === 'option' && n.textContent.includes(placeName))[0];
  await place.dispatch('click'); await flushView();
}

test('durationLabel never turns unknown into a number', () => {
  assert.equal(durationLabel(null), 'نامعلوم'); assert.equal(durationLabel(NaN), 'نامعلوم');
  assert.equal(durationLabel(7), '۱ دقیقه'); assert.equal(durationLabel(3600), '۱ ساعت'); assert.equal(durationLabel(5400), '۱ ساعت و ۳۰ دقیقه');
});

test('building the view and showing it never read location or call the network', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  await flushView(); view.onHide?.();
  assert.equal(calls, 0); assert.equal(requests.length, 0);
  assert.equal(button(view.el, 'مسیر را پیدا کن').disabled, true);
});

test('searching a place posts the text in a JSON body (never a URL) and picking sets the point', async t => {
  const { view, requests } = setup(t);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  const req = requests.find(r => r.url === 'api/places');
  for (const r of requests) assert.doesNotMatch(r.url, /36\.|59\./, 'no coordinate in any URL (the pin address is read by POST too)');
  assert.equal(req.url, 'api/places'); assert.equal(req.init.method, 'POST'); assert.deepEqual(req.body, { q: 'فردوسی' });
  assert.match(text(view), /نقطه تقریبی/);
  assert.equal(button(view.el, 'مسیر را پیدا کن').disabled, true, 'a destination is still missing');
});

test('explicit location tap fills the origin with exact coordinates, only sent in the trip POST body', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  await button(view.el, 'موقعیت من').dispatch('click'); await flushView();
  assert.equal(calls, 1); assert.match(text(view), /موقعیت دقیق شما/);
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  const trip = requests.find(r => r.url === 'api/trip');
  assert.deepEqual(trip.body, { from: { lat: 36.30791, lon: 59.59711 }, to: { lat: 36.25683, lon: 59.6202 } });
  for (const r of requests) assert.doesNotMatch(r.url, /36\.3|59\./, 'no coordinate in any URL');
});

test('a denied location is optional and says so', async t => {
  const { view } = setup(t, { browser: (_ok, fail) => fail({ code: 1 }) });
  await button(view.el, 'موقعیت من').dispatch('click'); await flushView();
  assert.match(text(view), /دسترسی به موقعیت داده نشد/);
});

test('a metro result shows times, every leg with its basis, assumptions as assumptions, and the missed-train fallback', async t => {
  const { view } = setup(t);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  const out = text(view);
  assert.match(out, /۱۶:۵۴/); assert.match(out, /۱۷:۴۱/); assert.match(out, /۴۷ دقیقه/);
  assert.match(out, /اندازه گیری مسیریاب/); assert.match(out, /مدل برنامهٔ قطار/);
  assert.match(out, /ورود به ایستگاه تا سکو[\s\S]*فرض/);
  assert.match(out, /اگر این قطار را از دست بدهید: قطار بعدی ۱۷:۳۷/);
  assert.match(out, /نه موقعیت زنده/);
  assert.equal(findAll(view.el, n => n.className?.includes?.('tp-leg--assumption')).length, 2);
});

test('without a router the card shows no arrival time and no walking duration, only platform times', async t => {
  const partial = reply({ status: 'partial', reason: 'router_not_configured', routing: { provider: null, trafficLabel: '' }, options: [metroOption({ leaveAt: null, arriveAt: null, totalS: null, ifMissed: null,
    legs: [{ type: 'walk', from: 'مبدأ', to: 'ایستگاه شریعتی', durationS: null, distanceM: null, basis: 'unknown', straightLineM: 1900 }, { type: 'metro', line: 1, service: null, toward: 'غدیر', from: 'شریعتی', to: 'غدیر', departAt: '17:30', arriveAt: '17:40', durationS: 600, basis: 'model', confidence: 'x', eventId: null }],
    platformDepartures: [{ departAt: '17:30', arriveAtStation: '17:40' }, { departAt: '17:45', arriveAtStation: '17:55' }] })] });
  const { view } = setup(t, {}, url => (url === 'api/trip' ? new Response(JSON.stringify(partial)) : null));
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  const out = text(view);
  assert.match(out, /زمان رسیدن به مقصد نامعلوم است/);
  assert.match(out, /مدت اندازه گیری نشده/); assert.match(out, /\(زمان نیست\)/);
  assert.match(out, /سرویس مسیریابی پیاده و خودرو فعال نیست/);
  assert.match(out, /قطارهای بعدی روی سکوی مبدأ: ۱۷:۳۰، ۱۷:۴۵/);
  assert.doesNotMatch(out, /تا\s*۱۷:/);
});

test('outside coverage, rate limit, server error and an unavailable result each have their own state', async t => {
  const modes = { outside: 422, busy: 429, error: 500 };
  for (const [mode, status] of Object.entries(modes)) {
    const { view } = setup(t, {}, url => (url === 'api/trip' ? new Response('{}', { status }) : null));
    await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
    await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
    assert.match(text(view), mode === 'outside' ? /فقط برای محدودهٔ مشهد/ : mode === 'busy' ? /درخواست ها زیاد است/ : /مسیر محاسبه نشد/, mode);
  }
  const none = setup(t, {}, url => (url === 'api/trip' ? new Response(JSON.stringify(reply({ status: 'unavailable', reason: 'no_candidate', options: [] }))) : null));
  await choose(none.view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(none.view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(none.view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.match(text(none.view), /گزینهٔ قابل اتکایی نداریم/);
});

test('default origin is the current position: nothing is read on load, one tap on search reads it once and plans', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  await flushView();
  assert.match(text(view), /موقعیت فعلی من/); assert.match(text(view), /هنگام جست وجو دریافت می شود/);
  assert.equal(button(view.el, 'مسیر را پیدا کن').disabled, true, 'a destination is still missing');
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  assert.equal(calls, 0, 'choosing the destination does not read the position');
  assert.equal(button(view.el, 'مسیر را پیدا کن').disabled, false, 'destination alone is enough');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.equal(calls, 1);
  const trip = requests.find(r => r.url === 'api/trip');
  assert.deepEqual(trip.body, { from: { lat: 36.30791, lon: 59.59711 }, to: { lat: 36.25683, lon: 59.6202 } });
  for (const r of requests) assert.doesNotMatch(r.url, /36\.3|59\./);
});

test('a denied position never blocks the user: no request is made, the origin search appears with a clear message', async t => {
  const { view, requests } = setup(t, { browser: (_ok, fail) => fail({ code: 1 }) });
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 0);
  assert.match(text(view), /موقعیت شما در دسترس نبود/); assert.match(text(view), /دسترسی به موقعیت داده نشد/);
  assert.doesNotMatch(text(view), /هنگام جست وجو دریافت می شود/);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 1);
});

test('"another origin" switches to search without reading the position, and clearing it returns to the default', async t => {
  let calls = 0;
  const { view } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  await button(view.el, 'مبدأ دیگر').dispatch('click'); await flushView();
  assert.match(text(view), /انتخاب نشده/); assert.equal(calls, 0);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  await findAll(view.el, n => n.tagName === 'button' && n.getAttribute('aria-label') === 'پاک کردن')[0].dispatch('click'); await flushView();
  assert.match(text(view), /موقعیت فعلی من/);
});

test('opening from the home card starts with the origin, as in Snapp (no keyboard pops up over the map)', t => {
  const { view } = setup(t);
  let focused = 0;
  findAll(view.el, n => n.tagName === 'input' && n.getAttribute('aria-label') === 'مقصد')[0].focus = () => { focused++; };
  view.onShow({ focus: 'to' });
  assert.equal(focused, 0);
  assert.equal(button(view.el, 'تأیید مبدأ').hidden, false);
  view.onHide?.();
});

test('the home card «کجا می روید؟ … از موقعیت فعلی شما»: once the position is found the origin is «موقعیت من» and the page asks for the destination', async t => {
  const gps = { latitude: 36.2969, longitude: 59.606, accuracy: 20 };
  const { view } = setup(t, { browser: ok => ok({ coords: gps }) });
  let focused = 0;
  findAll(view.el, n => n.tagName === 'input' && n.getAttribute('aria-label') === 'مقصد')[0].focus = () => { focused++; };
  view.onShow({ focus: 'to' });
  for (let i = 0; i < 4; i++) await flushView();
  assert.equal(button(view.el, 'تأیید مقصد').hidden, false, 'on the destination step');
  assert.equal(button(view.el, 'تأیید مبدأ').hidden, true);
  assert.equal(focused, 0, 'no keyboard over the map');
  view.onHide?.();
});

test('a stated walking limit from the profile is sent with the trip request, and nothing else is inferred', async t => {
  const { view, requests } = setup(t, { prefs: { transitMaxWalkMin: 10, foodBudgetToman: 100000 } });
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.equal(requests.find(r => r.url === 'api/trip').body.maxWalkMin, 10);
  assert.deepEqual(Object.keys(requests.find(r => r.url === 'api/trip').body).sort(), ['from', 'maxWalkMin', 'to']);
});

test('the Core verdict is shown with its own words, one question appears for a real trade-off, and answering stores a stated priority and re-plans', async t => {
  const saved = [];
  const decision = { schemaVersion: 1, status: 'ok', reason: 'x', priority: null, preferred: null, notes: ['برای بعضی گزینه ها داده کافی نبود.'],
    byOption: { m: { labels: ['سریع ترین'], claims: ['در میان گزینه های هم ارز و واجد شرایط ارائه شده، سریع ترین است.'], preferred: false } },
    question: { prompt: 'کدام برایتان مهم تر است؟', answers: [{ id: 'a', label: 'زمان سفر کمتر، سپس زمان پیاده روی کمتر', priority: 'time' }, { id: 'b', label: 'زمان پیاده روی کمتر، سپس زمان سفر کمتر', priority: 'walk' }] } };
  const { view, requests } = setup(t, { prefs: {}, saved }, url => (url === 'api/trip' ? new Response(JSON.stringify(reply({ decision }))) : null));
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  const out = text(view);
  assert.match(out, /سریع ترین/); assert.match(out, /هم ارز و واجد شرایط/); assert.match(out, /کدام برایتان مهم تر است/); assert.match(out, /داده کافی نبود/);
  await button(view.el, 'زمان پیاده روی کمتر، سپس زمان سفر کمتر').dispatch('click'); await flushView();
  assert.deepEqual(saved, [{ transitPriority: 'walk' }]);
  const trips = requests.filter(r => r.url === 'api/trip');
  assert.equal(trips.length, 2); assert.equal(trips[1].body.priority, 'walk');
});

test('without a decision block (older server) the cards render exactly as before', async t => {
  const { view } = setup(t, { prefs: {} });
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.doesNotMatch(text(view), /کدام برایتان مهم تر است/); assert.match(text(view), /۱۶:۵۴/);
});

// --- place input without multi-result search, and the A→B result presentation ---
const stationsState = { get: () => ({ stations: [
  { id: 'METRO-101', name: 'وکیل‌آباد', lat: 36.3461444, lon: 59.4422694, lines: [1] },
  { id: 'METRO-110', name: 'غدیر', lat: 36.25683, lon: 59.6202, lines: [1] },
  { id: 'METRO-201', name: 'طبرسی', lat: 36.33, lon: 59.65, lines: [2] },
  { id: 'BAD', name: 'بی مختصات', lat: null, lon: null, lines: [1] },
], order: ['وکیل‌آباد', 'غدیر'], order2: ['طبرسی'] }) };
function setupWithStations(t, handler) {
  installFoodDom(t, {});
  const requests = [];
  const api = createApi({ fetch: async (url, init) => {
    requests.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    const out = handler ? await handler(url) : null;
    if (out) return out;
    if (url === 'api/trip') return new Response(JSON.stringify(reply()));
    throw new Error('unexpected request ' + url);
  } });
  const view = createTripView({ api, state: stationsState, actions: { go() {} } });
  return { view, requests };
}
const select = (view, label) => findAll(view.el, n => n.tagName === 'select' && n.getAttribute('aria-label') === `${label}: انتخاب ایستگاه از فهرست`)[0];

test('stations can be chosen from a list grouped by line, with no search request at all', async t => {
  const { view, requests } = setupWithStations(t);
  view.onShow();
  const from = select(view, 'مبدأ');
  const groups = from.children.filter(n => n.tagName === 'optgroup');
  assert.deepEqual(groups.map(g => g.getAttribute('label')), ['خط ۱', 'خط ۲']);
  assert.equal(findAll(from, n => n.tagName === 'option').some(o => o.textContent === 'بی مختصات'), false);
  await from.dispatch('change', '1:وکیل‌آباد'); await flushView();
  await select(view, 'مقصد').dispatch('change', '1:غدیر'); await flushView();
  assert.equal(requests.filter(r => r.url === 'api/places').length, 0, 'no place search; the trip and its ride prices are asked for at once');
  assert.match(text(view), /ایستگاه وکیل‌آباد/);
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.deepEqual(requests[0].body, { from: { lat: 36.3461444, lon: 59.4422694 }, to: { lat: 36.25683, lon: 59.6202 } });
});

test('a pasted coordinate is shown as an exact entered point; invalid coordinates and a disabled geocoder are explained', async t => {
  const answers = [
    { schemaVersion: 1, geocoder: 'skipped', coordinates: 'ok', places: [{ kind: 'coordinates', name: 'نقطهٔ واردشده', lat: 36.29421, lon: 59.59678, precision: 'coordinates', source: 'user_input', nearStation: { name: 'غدیر', distanceM: 4400 } }] },
    { schemaVersion: 1, geocoder: 'skipped', coordinates: 'invalid', places: [] },
    { schemaVersion: 1, geocoder: 'not_enabled', coordinates: 'none', places: [] },
  ];
  const { view } = setupWithStations(t, url => (url === 'api/places' ? new Response(JSON.stringify(answers.shift())) : null));
  await pickInput(view, 'مبدأ').dispatch('input', '36.29421, 59.59678'); await wait(450); await flushView();
  assert.match(text(view), /مختصات واردشده \(دقیق\)؛ نزدیک ترین ایستگاه: غدیر/);
  await pickInput(view, 'مبدأ').dispatch('input', '36.3, 59.6'); await wait(450); await flushView();
  assert.match(text(view), /مختصات معتبری نیستند/);
  await pickInput(view, 'مبدأ').dispatch('input', 'کوچه'); await wait(450); await flushView();
  assert.match(text(view), /برای کلید فعلی فعال نیست/);
});

test('cards say why each option is shown, the order of steps, how much is assumed and how much later the second arrives', async t => {
  const car = { id: 'car', kind: 'car', title: 'با خودرو', choice: 'other_mode', leaveAt: '16:54', leaveEpoch: 1, arriveAt: '17:50', arriveEpoch: 2 + 540, totalS: 3360,
    legs: [{ type: 'car', durationS: 3360, distanceM: 11000, basis: 'routed', traffic: 'provider_traffic' }], ifMissed: null, notes: [] };
  const { view } = setupWithStations(t, url => (url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [metroOption({ choice: 'earliest' }), car] }))) : null));
  view.onShow();
  await select(view, 'مبدأ').dispatch('change', '1:وکیل‌آباد'); await select(view, 'مقصد').dispatch('change', '1:غدیر'); await flushView();
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  const out = text(view);
  assert.match(out, /زودترین رسیدن/); assert.match(out, /گزینهٔ دیگر: روش دیگر/);
  // one chip per main movement, in order (the arrows are drawn between chips; the whole chain is the strip's label)
  assert.match(out, /پیاده ۳۲ دقیقهمترو خط ۱ ۱۰ دقیقهپیاده ۱ دقیقه/);
  assert.equal(findAll(view.el, n => n.className?.includes?.('tp-chain') && n.getAttribute?.('aria-label') === 'پیاده ۳۲ دقیقه ← مترو خط ۱ ۱۰ دقیقه ← پیاده ۱ دقیقه').length, 1);
  // every step on its own line with its start time: leave 16:54, the walk, the station entry, then the train's own times
  assert.match(out, /پیاده از مبدأ تا ایستگاه شریعتی۳۲ دقیقه · ۲٫۴ کیلومتر۱۶:۵۴/);
  assert.match(out, /سوار شدن: شریعتی، ساعت ۱۷:۳۰پیاده شدن: غدیر، ساعت ۱۷:۴۰/);
  assert.match(out, /منشأ زمان کل: .*اندازه گیری مسیریاب، .*مدل برنامهٔ قطار، ۵ دقیقه فرض/);
  assert.match(out, /۹ دقیقه دیرتر از گزینهٔ اول می رسد/);
});

test('every metro option offers its boarding station board; a car option is the private car: no fare, its own mark', async t => {
  const opened = [];
  installFoodDom(t, {});
  const car = { id: 'car', kind: 'car', title: 'با خودرو', choice: 'other_mode', leaveAt: '16:54', leaveEpoch: 1, arriveAt: '17:50', arriveEpoch: 542, totalS: 3360,
    legs: [{ type: 'car', durationS: 3360, distanceM: 11000, basis: 'routed', traffic: 'provider_traffic' }], ifMissed: null, notes: [] };
  const api = createApi({ fetch: async url => (url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [metroOption({ choice: 'earliest' }), car] }))) : new Response('{}', { status: 500 })) });
  const view = createTripView({ api, state: stationsState, actions: { go() {}, openStation: name => opened.push(name) } });
  view.onShow();
  await select(view, 'مبدأ').dispatch('change', '1:وکیل‌آباد'); await select(view, 'مقصد').dispatch('change', '1:غدیر'); await flushView();
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  await button(view.el, 'تابلوی حرکت ایستگاه شریعتی').dispatch('click');
  assert.deepEqual(opened, ['شریعتی']);
  assert.match(text(view), /کرایه ندارد \(خودروی شخصی/); assert.match(text(view), /با خودروی شخصی/);
  assert.ok(findAll(view.el, n => n.className?.includes?.('ride-mark--car')).length >= 1);
  assert.equal(findAll(view.el, n => n.tagName === 'button' && /تابلوی حرکت/.test(n.textContent)).length, 1);
});

test('fare line: the flat metro fare, free walking, and unknown (never free) for a car or a missing fare', async () => {
  const { fareLine } = await import('./views/trip.js');
  assert.match(fareLine({ state: 'known', toman: 3000, basis: 'flat_fare', rides: 1, quality: 'owner_reported' }), /کرایه: ۳٬۰۰۰ تومان · نرخ ثابت مترو، گزارش مالک/);
  assert.match(fareLine({ state: 'known', toman: 6000, basis: 'flat_fare', rides: 2 }), /۲ سفر مترو/);
  assert.equal(fareLine({ state: 'known', toman: 0, basis: 'walking', rides: 0 }), 'کرایه: ندارد (پیاده)');
  for (const bad of [{ state: 'unknown', reason: 'car_cost_unknown' }, undefined, null, { state: 'known', toman: -1 }, { state: 'known', toman: 1.5 }, { state: 'known' }]) {
    assert.equal(fareLine(bad), 'کرایه: نامعلوم');
  }
});

test('"start this trip" saves the plan summary on the device and goes home; it is offered only with known times', async t => {
  installFoodDom(t, {});
  const now = Math.floor(Date.now() / 1000), started = [], went = [];
  const option = metroOption({ choice: 'earliest', leaveEpoch: now + 300, arriveEpoch: now + 2400 });
  const api = createApi({ fetch: async url => (url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [option] }))) : new Response('{}', { status: 500 })) });
  const store = { prefs: () => ({}), startActiveTrip: trip => { started.push(trip); return true; } };
  const view = createTripView({ api, state: stationsState, store, actions: { go: v => went.push(v), openStation() {} } });
  view.onShow();
  await select(view, 'مبدأ').dispatch('change', '1:وکیل‌آباد'); await select(view, 'مقصد').dispatch('change', '1:غدیر'); await flushView();
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  await button(view.el, 'نمایش در صفحهٔ خانه').dispatch('click');
  assert.equal(started.length, 1);
  assert.deepEqual(Object.keys(started[0]).sort(), ['arriveEpoch', 'kind', 'leaveEpoch', 'ride', 'title']);
  assert.equal(started[0].ride.from, 'شریعتی');
  assert.doesNotMatch(JSON.stringify(started[0]), /lat|lon/);
  assert.deepEqual(went, ['home']);
});

test('the map page leads, Snapp style: one pin, origin first, then destination, then the trip', async t => {
  const { view, requests } = setup(t);
  const kids = view.el.children;
  const stage = kids.indexOf(byClass(view.el, 'tp-stage')), sheet = byClass(view.el, 'tp-bsheet');
  assert.deepEqual([stage, kids.indexOf(sheet), kids.length], [1, 2, 3], 'only the header, the full-screen map and the card over it');
  assert.ok(byClass(sheet, 'tp-form'), 'search and summary live in the card');
  const from = button(view.el, 'تأیید مبدأ'), to = button(view.el, 'تأیید مقصد');
  assert.ok(findAll(sheet, n => n === from).length, 'the confirm button sits on the card');
  assert.equal(from.hidden, false); assert.equal(to.hidden, true, 'only the origin can be set first');
  assert.equal(findAll(view.el, n => n.tagName === 'details').length, 0, 'metro and bus live in the header now');
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  assert.equal(from.hidden, true); assert.equal(to.hidden, false, 'then the destination');
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 0, 'a place from the list does not start the trip by itself');
  view.onShow?.(); await flushView(); view.onHide?.();
});

test('a destination from a shop or vendor moves the map there, clears the old trip and asks for the origin', async t => {
  const { view, requests } = setup(t);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.match(text(view), /شریعتی/);
  view.onShow({ to: { lat: 36.2881, lon: 59.6157, name: 'ساعت رضا، شعبهٔ شهدا' } }); await flushView();
  assert.doesNotMatch(text(view), /مترو از شریعتی/, 'the earlier trip is gone');
  assert.match(text(view), /ساعت رضا، شعبهٔ شهدا/);
  assert.match(text(view), /کجا هستید؟/);
  assert.equal(button(view.el, 'تأیید مبدأ').hidden, false, 'the origin is asked next');
  view.onShow({ to: { lat: 41, lon: 29, name: 'x' } });
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 1);
  view.onHide?.();
});

test('the Besrah header has metro and bus icons that open their sections', async t => {
  installFoodDom(t);
  const went = [];
  const view = createTripView({ api: createApi({ fetch: async () => { throw new Error('no network'); } }), state: {}, actions: { go: v => went.push(v), back() {} } });
  const links = findAll(view.el, n => n.tagName === 'button' && String(n.className).includes('tp-head-link'));
  assert.deepEqual(links.map(b => b.textContent), ['مترو', 'اتوبوس']);
  for (const b of links) await b.dispatch('click');
  assert.deepEqual(went, ['metro', 'bus']);
});

test('the map\'s «my location» button: the first press finds the position, the next one zooms in on it without asking again', async t => {
  let calls = 0;
  const { view } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  const locate = findAll(view.el, n => n.tagName === 'button' && n.getAttribute('aria-label') === 'موقعیت من')[0];
  assert.ok(locate, 'the map has a locate button');
  await locate.dispatch('click'); await flushView();
  assert.equal(calls, 1);
  await locate.dispatch('click'); await flushView();
  assert.equal(calls, 1, 'the second press zooms on the same fix');
});

test('full-screen map: only the map and header block touch gestures, so the bottom card still scrolls', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('./app.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /(^|\n|,\s*)\.view--trip\s*(,[^{]*)?\{[^}]*touch-action:\s*none/, 'touch-action on the whole view would also stop the card');
  assert.match(css, /\.view--trip \.tp-stage[^{]*\{[^}]*touch-action: none/);
  assert.match(css, /\.view--trip \.tp-sheet__body[^{]*\{[^}]*touch-action: pan-y/);
});

const busOption = waitS => ({ id: 'b:1:0', kind: 'bus', title: 'اتوبوس خط 38', leaveAt: waitS === null ? null : '16:50', leaveEpoch: waitS === null ? null : 1, arriveAt: waitS === null ? null : '17:30', arriveEpoch: waitS === null ? null : 2, totalS: waitS === null ? null : 2400,
  legs: [{ type: 'walk', from: 'مبدأ', to: 'ایستگاه الف', durationS: 300, distanceM: 380, basis: 'routed', straightLineM: 300 },
    { type: 'bus', line: '38', toward: 'پایانه زکریا', from: 'الف', to: 'ب', stops: 9, waitS, durationS: 1500, basis: 'assumption', path: '_p~iF~ps|U_ulLnnqC' },
    { type: 'walk', from: 'ایستگاه ب', to: 'مقصد', durationS: 240, distanceM: 300, basis: 'routed', straightLineM: 250 }],
  ifMissed: null, notes: ['زمان سواری با سرعت فرضی ۱۵ کیلومتر بر ساعت برآورد شده، نه اندازه گیری.'], ...{} });

for (const [name, waitS, expectWait] of [['a reported wait', 420, /انتظار: ۷ دقیقه \(سامانهٔ شهرداری\)/], ['no reported wait', null, /انتظار: نامشخص/]]) {
  test(`a bus option with ${name} shows the line, the stops and the wait; an unknown wait is «نامشخص», never "no bus"`, async t => {
    const { view } = setup(t, undefined, async url => url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [busOption(waitS)] }))) : null);
    await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
    await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
    const out = text(view);
    assert.match(out, /اتوبوس خط ۳۸ به سمت پایانه زکریا/); assert.match(out, /۹ ایستگاه/); assert.match(out, /سواری \(تخمینی\)/);
    assert.match(out, expectWait); assert.doesNotMatch(out, /اتوبوسی در راه نیست/);
    if (waitS === null) assert.match(out, /زمان رسیدن|نامشخص/);
  });
}

test('bus wait labels: live, the next bus, the city-average estimate; more trips fold under «گزینه‌های دیگر» and one can be chosen', async t => {
  const { busWaitText } = await import('./views/trip.js');
  assert.match(busWaitText({ waitS: 600, waitAtStopS: 300, waitBasis: 'live' }), /انتظار در ایستگاه: ۵ دقیقه \(زندهٔ سامانهٔ شهرداری\)/);
  assert.match(busWaitText({ waitS: 30, waitAtStopS: 700, waitBasis: 'next_estimate' }), /اتوبوس بعدی \(تخمینی\)/);
  assert.match(busWaitText({ waitS: null, waitAtStopS: 480, waitBasis: 'estimate' }), /حدود ۸ دقیقه \(تخمینی، میانگین شهری\)/);
  const alt = { ...busOption(420), id: 'b:2:0', title: 'اتوبوس خط 85' };
  const { view } = setup(t, undefined, async url => url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [busOption(420)], alternatives: [alt] }))) : null);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.match(text(view), /گزینه‌های دیگر \(۱\)/);
  await findAll(view.el, n => n.tagName === 'button' && n.className.split(' ').includes('tp-more__pick'))[0].dispatch('click'); await flushView();
  assert.match(text(view), /اتوبوس خط ۸۵|اتوبوس خط 85/);
  assert.doesNotMatch(text(view), /گزینه‌های دیگر/);
});

test('following the trip: starts only on a tap, the position shows remaining distance, a detour offers a new route, arrival stops the watch, leaving the view stops it', async t => {
  const PATH = '_zp|E_bdjJ?od@?od@?od@?od@';   // lat 36.3, lon 59.500 → 59.524
  const withPath = () => ({ ...busOption(420), legs: [{ type: 'walk', from: 'مبدأ', to: 'ایستگاه', durationS: 60, distanceM: 90, basis: 'routed', straightLineM: 80, path: PATH }, ...busOption(420).legs.slice(1).map(({ path: _p, ...l }) => l)] });
  let push = null, started = 0, cleared = 0;
  let fail = null;
  const watch = { start: (ok, err) => { started++; push = ok; fail = err; return 7; }, stop: id => { assert.equal(id, 7); cleared++; } };
  const { view } = setup(t, { watch }, async url => url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [withPath()] }))) : null);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.equal(started, 0, 'no position is watched before the tap');
  await button(view.el, 'شروع مسیریابی').dispatch('click'); await flushView();
  assert.equal(started, 1); assert.match(text(view), /در انتظار موقعیت شما/);
  push({ coords: { latitude: 36.3001, longitude: 59.506, accuracy: 12 } }); await flushView();
  assert.match(text(view), /پیاده تا ایستگاه/); assert.match(text(view), /[۰-۹]+\s(کیلومتر|متر)/); assert.ok(button(view.el, 'پایان')); assert.ok(button(view.el, 'نمای کلی'));
  assert.ok(view.el.className.includes('is-navigating'));
  fail({ code: 2, message: '' }); await flushView();
  assert.equal(cleared, 0, 'a transient «no fix» does not end following');
  push({ coords: { latitude: 36.3001, longitude: 59.507, accuracy: 12 } }); await flushView();
  assert.match(text(view), /پیاده تا ایستگاه/);
  const far = { coords: { latitude: 36.31, longitude: 59.506, accuracy: 10 } };
  push(far); push(far); push(far); await flushView();
  assert.match(text(view), /از مسیر خارج شدید/); assert.ok(button(view.el, 'مسیر جدید'));
  push({ coords: { latitude: 36.3, longitude: 59.5239, accuracy: 8 } }); await flushView();
  assert.match(text(view), /به مقصد رسیدید/); assert.equal(cleared, 1);
  await button(view.el, 'بستن').dispatch('click'); await flushView();
  assert.ok(!view.el.className.includes('is-navigating'), 'closing leaves navigation mode');
});

test('following without watchPosition support says so and sends nothing', async t => {
  const { view, requests } = setup(t, {}, async url => url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [{ ...busOption(420), legs: [{ type: 'walk', from: 'a', to: 'b', durationS: 60, distanceM: 90, basis: 'routed', straightLineM: 80, path: '_zp|E_bdjJ?od@' }] }] }))) : null);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  const n = requests.length;
  await button(view.el, 'شروع مسیریابی').dispatch('click'); await flushView();
  assert.match(text(view), /پشتیبانی نمی کند/); assert.equal(requests.length, n);
});

test('following: a refused permission ends the watch and says how to allow it', async t => {
  let fail = null, cleared = 0;
  const watch = { start: (ok, err) => { fail = err; return 3; }, stop: () => { cleared++; } };
  const { view } = setup(t, { watch }, async url => url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [{ ...busOption(420), legs: [{ type: 'walk', from: 'a', to: 'b', durationS: 60, distanceM: 90, basis: 'routed', straightLineM: 80, path: '_zp|E_bdjJ?od@' }] }] }))) : null);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  await button(view.el, 'شروع مسیریابی').dispatch('click'); await flushView();
  fail({ code: 1, message: 'denied' }); await flushView();
  assert.equal(cleared, 1); assert.match(text(view), /دسترسی به موقعیت داده نشد/); assert.ok(button(view.el, 'شروع مسیریابی'));
});

test('navigation with provider steps: the banner gives the next turn and its distance, a car trip that leaves the line is re-planned from the current position', async t => {
  // car leg 59.500 → 59.524 along lat 36.3 with a left turn at 59.512
  const carOption = { id: 'c', kind: 'car', title: 'با خودرو', leaveAt: '16:00', leaveEpoch: 1, arriveAt: '16:10', arriveEpoch: 2, totalS: 600, ifMissed: null, notes: [],
    legs: [{ type: 'car', durationS: 600, distanceM: 2150, basis: 'routed', traffic: 'provider_traffic', path: '_zp|E_bdjJ?od@?od@?od@?od@',
      steps: [{ text: 'در بلوار وکیل آباد حرکت کنید', kind: 'depart', modifier: null, lat: 36.3, lon: 59.5, distanceM: 1080 },
        { text: 'به چپ بپیچید و وارد آیت الله عبادی شوید', kind: 'turn', modifier: 'left', lat: 36.3, lon: 59.512, distanceM: 1080 },
        { text: 'در مقصد قرار دارید', kind: 'arrive', modifier: null, lat: 36.3, lon: 59.524, distanceM: 0 }] }] };
  let push = null, trips = 0;
  const watch = { start: ok => { push = ok; return 1; }, stop: () => {} };
  const { view, requests } = setup(t, { watch }, async url => url === 'api/trip' ? (trips++, new Response(JSON.stringify(reply({ options: [carOption] })))) : null);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  await button(view.el, 'شروع مسیریابی').dispatch('click'); await flushView();
  push({ coords: { latitude: 36.3001, longitude: 59.506, accuracy: 8, speed: 10, heading: 90 } }); await flushView();
  const out = text(view);
  assert.match(out, /به چپ بپیچید و وارد آیت الله عبادی شوید/); assert.match(out, /(۵۳۰|۵۴۰|۵۵۰)\sمتر/);
  assert.doesNotMatch(out, /سپس/, 'the turn after is 1 km away: no «then» line (shown only within 400 m)'); assert.match(out, /رسیدن\s[۰-۹]{2}:[۰-۹]{2}/);
  // three fixes 1 km off the line: a car trip is re-planned by itself from where the person is
  const far = { coords: { latitude: 36.31, longitude: 59.506, accuracy: 10 } };
  push(far); push(far); push(far); await flushView(); await wait(20); await flushView();
  assert.equal(trips, 2);
  const last = requests.filter(r => r.url === 'api/trip').at(-1).body;
  assert.deepEqual(last.from, { lat: 36.31, lon: 59.506 });
  assert.ok(view.el.className.includes('is-navigating'), 'still navigating on the new route');
});

test('navigation: «نمای کلی» frees the camera and «دنبال کردن» brings it back; «پایان» ends it and restores the trip card', async t => {
  let push = null, cleared = 0;
  const watch = { start: ok => { push = ok; return 1; }, stop: () => { cleared++; } };
  const { view } = setup(t, { watch }, async url => url === 'api/trip' ? new Response(JSON.stringify(reply({ options: [{ ...busOption(420), legs: [{ type: 'walk', from: 'مبدأ', to: 'ایستگاه', durationS: 600, distanceM: 2100, basis: 'routed', straightLineM: 2000, path: '_zp|E_bdjJ?od@?od@?od@?od@' }] }] }))) : null);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  await button(view.el, 'شروع مسیریابی').dispatch('click'); await flushView();
  push({ coords: { latitude: 36.3, longitude: 59.503, accuracy: 8 } }); await flushView();
  await button(view.el, 'نمای کلی').dispatch('click'); await flushView();
  assert.ok(button(view.el, 'دنبال کردن'));
  const recenter = findAll(view.el, n => n.className?.includes?.('tp-nav-recenter'))[0];
  assert.equal(recenter.hidden, false, '«ادامهٔ مسیر» shows while the camera is free');
  await button(view.el, 'دنبال کردن').dispatch('click'); await flushView();
  assert.equal(recenter.hidden, true);
  await button(view.el, 'پایان').dispatch('click'); await flushView();
  assert.equal(cleared, 1); assert.ok(!view.el.className.includes('is-navigating')); assert.ok(button(view.el, 'شروع مسیریابی'));
});

test('opening the map goes to where the person is (one position read, no trip asked); a refusal stays quiet', async t => {
  let calls = 0;
  const { view, requests } = setup(t, { browser: ok => { calls++; ok({ coords: gps }); } });
  view.onShow(); await flushView(); await flushView();
  assert.equal(calls, 1);
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 0);
  assert.equal(button(view.el, 'تأیید مبدأ').hidden, false, 'the origin is still confirmed by the person');
  view.onHide?.();
  const denied = setup(t, { browser: (_ok, fail) => fail({ code: 1 }) });
  denied.view.onShow(); await flushView();
  assert.doesNotMatch(text(denied.view), /دسترسی به موقعیت داده نشد/, 'no message for a position nobody pressed for');
  denied.view.onHide?.();
});

test('both ends chosen: the pin goes, the trip is asked at once, and pressing «مسیر را پیدا کن» again does not ask twice', async t => {
  const { view, requests } = setup(t);
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر'); await flushView();
  assert.equal(findAll(view.el, n => n.className?.includes?.('tp-map'))[0].dataset?.step ?? findAll(view.el, n => n.getAttribute?.('data-step'))[0]?.getAttribute('data-step'), 'done');
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 1);
  await button(view.el, 'مسیر را پیدا کن').dispatch('click'); await flushView();
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 1);
});

// ── Back walks through the steps (origin → destination → route) instead of leaving the page ──
// A tiny model of the browser history around the page: entries carry the step token, `back()` is the phone's back button.
function setupHistory(t) {
  installFoodDom(t, {});
  const requests = [];
  const api = createApi({ fetch: async (url, init) => {
    requests.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    if (url === 'api/places') return new Response(JSON.stringify({ schemaVersion: 1, geocoder: 'ok', places: [{ kind: 'address', name: 'دانشگاه فردوسی', lat: 36.29421, lon: 59.59678, precision: 'geocoded' }, { kind: 'station', name: 'ایستگاه غدیر', lat: 36.25683, lon: 59.6202, precision: 'station' }] }));
    if (url === 'api/trip') return new Response(JSON.stringify(reply()));
    throw new Error('unexpected request ' + url);
  } });
  const stack = [null]; let at = 0;   // entry 0: the page was just opened (the entry below it would be the previous page)
  const log = [];
  let view;
  const actions = {
    go() {},
    viewToken: () => stack[at],
    pushView: (_v, token) => { stack.splice(at + 1); stack.push(token); at++; log.push(`push:${token}`); },
    markView: (_v, token) => { stack[at] = token; log.push(`mark:${token}`); },
  };
  view = createTripView({ api, state: {}, actions });
  return {
    view, requests, stack, log,
    // true when the press stayed inside the page; false when it would leave it (no entry below the page's first)
    back() {
      if (at === 0) return false;
      at--;
      if (view.applyViewToken(stack[at]) === 'consumed') actions.pushView('trip', view.viewToken());
      return true;
    },
    forward() { if (at >= stack.length - 1) return false; at++; view.applyViewToken(stack[at]); return true; },
  };
}
const stepOf = view => (button(view.el, 'تأیید مبدأ').hidden === false ? 'from' : button(view.el, 'تأیید مقصد').hidden === false ? 'to' : button(view.el, 'مسیر را پیدا کن').hidden === false ? 'done' : '?');

test('Back after choosing the origin returns to choosing the origin; the page is left only from the first step', async t => {
  const h = setupHistory(t);
  h.view.onShow(); await flushView();
  await choose(h.view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await flushView();
  assert.equal(stepOf(h.view), 'to');
  assert.equal(h.back(), true);
  assert.equal(stepOf(h.view), 'from', 'back from the destination step is the origin step');
  assert.match(text(h.view), /دانشگاه فردوسی/, 'the chosen origin is not lost');
  assert.equal(button(h.view.el, 'تأیید مبدأ').hidden, false);
  assert.equal(h.back(), false, 'only now would Back leave the page');
});

test('Back from the route returns to the destination with the origin and destination kept, then to the origin', async t => {
  const h = setupHistory(t);
  h.view.onShow(); await flushView();
  await choose(h.view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی');
  await choose(h.view, 'مقصد', 'غدیر', 'ایستگاه غدیر'); await flushView(); await flushView();
  assert.equal(stepOf(h.view), 'done');
  assert.deepEqual(h.stack, [null, 'to', 'done']);
  const trips = h.requests.filter(r => r.url === 'api/trip').length;
  assert.equal(h.back(), true);
  assert.equal(stepOf(h.view), 'to');
  assert.match(text(h.view), /دانشگاه فردوسی/); assert.match(text(h.view), /ایستگاه غدیر/);
  assert.doesNotMatch(text(h.view), /مترو از شریعتی/, 'the route of the earlier step is gone');
  assert.equal(h.back(), true);
  assert.equal(stepOf(h.view), 'from');
  // Forward (or choosing again) brings the route back by asking for it once
  assert.equal(h.forward(), true); assert.equal(stepOf(h.view), 'to');
  assert.equal(h.forward(), true); await flushView(); await flushView();
  assert.equal(stepOf(h.view), 'done');
  assert.equal(h.requests.filter(r => r.url === 'api/trip').length, trips + 1);
  h.view.onHide?.();
});

test('Back while the route is being followed ends the following and stays on the route', async t => {
  const carOption = { id: 'c', kind: 'car', title: 'با خودرو', leaveAt: '16:00', leaveEpoch: 1, arriveAt: '16:10', arriveEpoch: 2, totalS: 600, ifMissed: null, notes: [],
    legs: [{ type: 'car', durationS: 600, distanceM: 2150, basis: 'routed', traffic: 'provider_traffic', path: '_zp|E_bdjJ?od@?od@?od@?od@',
      steps: [{ text: 'در بلوار وکیل آباد حرکت کنید', kind: 'depart', modifier: null, lat: 36.3, lon: 59.5, distanceM: 1080 }, { text: 'در مقصد قرار دارید', kind: 'arrive', modifier: null, lat: 36.3, lon: 59.524, distanceM: 0 }] }] };
  let cleared = 0;
  const watch = { start: () => 1, stop: () => { cleared++; } };
  installFoodDom(t, { watch });
  const api = createApi({ fetch: async (url, init) => {
    if (url === 'api/places') return new Response(JSON.stringify({ schemaVersion: 1, geocoder: 'ok', places: [{ kind: 'address', name: 'دانشگاه فردوسی', lat: 36.29421, lon: 59.59678, precision: 'geocoded' }, { kind: 'station', name: 'ایستگاه غدیر', lat: 36.25683, lon: 59.6202, precision: 'station' }] }));
    if (url === 'api/trip') return new Response(JSON.stringify(reply({ options: [carOption] })));
    throw new Error('unexpected request ' + url);
  } });
  const stack = [null]; let at = 0;
  const actions = { go() {}, viewToken: () => stack[at], pushView: (_v, tk) => { stack.splice(at + 1); stack.push(tk); at++; }, markView: (_v, tk) => { stack[at] = tk; } };
  const view = createTripView({ api, state: {}, actions });
  view.onShow(); await flushView();
  await choose(view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر'); await flushView(); await flushView();
  await button(view.el, 'شروع مسیریابی').dispatch('click'); await flushView();
  const depth = stack.length;
  at--; const result = view.applyViewToken(stack[at]);   // the phone's Back
  assert.equal(result, 'consumed'); assert.equal(cleared, 1, 'following ended');
  actions.pushView('trip', view.viewToken());            // what the app does with a consumed press
  assert.equal(stepOf(view), 'done', 'the route stays on screen');
  assert.ok(button(view.el, 'شروع مسیریابی'), 'it can be started again');
  assert.equal(stack.at(-1), 'done'); assert.equal(stack.length, depth);
  view.onHide?.();
});

test('re-entering the page that kept its step marks the new history entry with it, and no step is written twice', async t => {
  const h = setupHistory(t);
  h.view.onShow(); await flushView();
  await choose(h.view, 'مبدأ', 'فردوسی', 'دانشگاه فردوسی'); await flushView();
  const before = h.log.length;
  h.view.onShow({}); await flushView();   // the same entry shown again: nothing new is written
  assert.equal(h.log.length, before);
  // a shop's destination arrives: the in-between steps are not written, only the one it ends on
  h.log.length = 0;
  h.view.onShow({ to: { lat: 36.2881, lon: 59.6157, name: 'ساعت رضا، شعبهٔ شهدا' } }); await flushView();
  assert.equal(stepOf(h.view), 'from');
  assert.ok(h.log.length <= 1, h.log.join(','));
  assert.equal(h.stack.at(-1), null);
  h.view.onHide?.();
});

test('a long address wraps inside the summary card (two lines at most) and the card keeps to the screen width', async () => {
  const css = (await import('node:fs')).readFileSync(new URL('./app.css', import.meta.url), 'utf8');
  assert.match(css, /\.view--trip \.tp-summary \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /\.view--trip \.tp-summary__row \.tp-chosen \{[^}]*-webkit-line-clamp: 2/);
});

test('leaving during GPS lookup clears the wait and ignores a late position', async t => {
  let deliver;
  const { view, requests } = setup(t, { browser: ok => { deliver = ok; } });
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  const pending = button(view.el, 'مسیر را پیدا کن').dispatch('click');
  await flushView();
  const header = byClass(view.el, 'tp-wait');
  assert.match(header.textContent, /دریافت موقعیت/);
  view.onHide();
  assert.equal(header.children.length, 0);
  deliver({ coords: gps });
  await pending;
  assert.equal(requests.filter(r => r.url === 'api/trip').length, 0);
  assert.equal(button(view.el, 'مسیر را پیدا کن').disabled, false);
});

test('the same J survives the handoff from GPS to the route request', async t => {
  let deliver, finish;
  const { view } = setup(t, { browser: ok => { deliver = ok; } }, url =>
    url === 'api/trip' ? new Promise(resolve => { finish = resolve; }) : null);
  await choose(view, 'مقصد', 'غدیر', 'ایستگاه غدیر');
  const pending = button(view.el, 'مسیر را پیدا کن').dispatch('click');
  await flushView();
  const header = byClass(view.el, 'tp-wait'), mark = byClass(header, 'jr-loader');
  assert.ok(mark);
  deliver({ coords: gps });
  await flushView();
  assert.equal(byClass(header, 'jr-loader'), mark);
  assert.match(header.textContent, /محاسبهٔ مسیر/);
  assert.match(header.textContent, /موقعیت من.*ایستگاه غدیر/);
  finish(new Response(JSON.stringify(reply())));
  await pending;
  assert.equal(header.children.length, 0);
  view.onHide();
});
