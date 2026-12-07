import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, sanitizePlace, sanitizeRoutine, MAX_PLACES } from './store.js';
import { duePrompt, iranDay, showRoutinePrompt } from './ui/routine.js';
import { daysText, createPlacesView } from './views/places.js';
import { installFoodDom, flushView, button, findAll } from './test-support/food-dom.mjs';

const storage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), _m: m }; };
// Saturday 2026-12-05, 11:00 local time
const SAT_11 = new Date(2026, 11, 5, 11, 0);

test('places: titled, inside Iran, capped, removable; removing one clears it from the routine and the active place', () => {
  const st = storage(), store = createStore(st);
  assert.equal(sanitizePlace({ id: 'pabcd1', kind: 'work', title: 'x', lat: 51.5, lon: 0 }), null, 'outside Iran');
  assert.equal(sanitizePlace({ id: 'bad', kind: 'work', lat: 36.3, lon: 59.6 }), null, 'bad id');
  const home = store.savePlace({ kind: 'home', title: '', lat: 36.312345678, lon: 59.5 });
  assert.equal(home.title, 'خانه'); assert.equal(home.lat, 36.31235);
  const work = store.savePlace({ kind: 'work', title: '<b>شرکت</b>', lat: 36.3, lon: 59.6 });
  assert.equal(work.title, 'bشرکت/b');
  store.setActivePlace(work.id); assert.equal(store.activePlace(), work.id);
  store.setRoutine({ blocks: [{ placeId: work.id, days: [0, 1, 2, 3, 4], meals: ['lunch'] }] });
  const again = createStore(st);
  assert.equal(again.places().length, 2); assert.equal(again.activePlace(), work.id); assert.equal(again.routine().blocks.length, 1);
  again.removePlace(work.id);
  assert.equal(again.activePlace(), null); assert.deepEqual(again.routine().blocks, []);
  for (let i = 0; i < MAX_PLACES + 3; i++) again.savePlace({ kind: 'other', lat: 36.3, lon: 59.6 });
  assert.equal(again.places().length, MAX_PLACES);
});

test('routine: days are the Iranian week, meals and dish preferences are cleaned, unknown places dropped', () => {
  const r = sanitizeRoutine({ blocks: [{ placeId: 'pzzzz1', days: [0, 0, 9, 4], meals: ['lunch', 'tea'] }, { placeId: 'nope1', days: [1], meals: ['lunch'] }],
    prefs: { lunch: ['قیمه', 'قیمه', ' کباب ', ''] }, times: { lunch: '12:30', dinner: '25:99' }, budget: { lunch: 150000, dinner: 5 } }, new Set(['pzzzz1']));
  assert.deepEqual(r.blocks.map(b => [b.days, b.meals]), [[[0, 4], ['lunch']]]);
  assert.deepEqual(r.prefs.lunch, ['قیمه', 'کباب']);
  assert.equal(r.times.lunch, '12:30'); assert.equal(r.times.dinner, '20:30');
  assert.deepEqual(r.budget, { lunch: 150000 });
  assert.equal(iranDay(SAT_11), 0);
  assert.equal(daysText([0, 1, 2, 3, 4]), 'شنبه تا چهارشنبه'); assert.equal(daysText([0, 2]), 'شنبه و دوشنبه');
});

test('the daily question comes once, in the meal window, for the place of that day', () => {
  const store = createStore(storage());
  const work = store.savePlace({ kind: 'work', title: 'شرکت', lat: 36.3, lon: 59.6 });
  store.setRoutine({ blocks: [{ placeId: work.id, days: [0, 1, 2, 3, 4], meals: ['breakfast', 'lunch'] }], prefs: { lunch: ['چلو کباب', 'قیمه'] } });
  const ask = now => duePrompt(store.routine(), store.places(), k => store.routineAnswer(k), now);
  const p = ask(SAT_11);
  assert.equal(p.meal, 'lunch'); assert.equal(p.place.title, 'شرکت'); assert.deepEqual(p.prefs, ['چلو کباب', 'قیمه']);
  assert.equal(ask(new Date(2026, 11, 5, 8, 0)).meal, 'breakfast', 'breakfast window');
  assert.equal(ask(new Date(2026, 11, 5, 15, 0)), null, 'after the lunch window');
  assert.equal(ask(new Date(2026, 11, 11, 11, 0)), null, 'Friday is not in the routine');
  store.answerRoutine(p.key, 'brought');
  assert.equal(ask(SAT_11), null, 'answered today');
  assert.equal(ask(new Date(2026, 11, 6, 11, 0)).meal, 'lunch', 'asked again the next day');
  store.setRoutine({ ...store.routine(), ask: false });
  assert.equal(ask(new Date(2026, 11, 6, 11, 0)), null, 'turned off');
});

test('«نه، غذا پیدا کن» opens Besfood at the saved place with the preferred dishes, cheapest first; «آورده‌ام» just closes', async t => {
  installFoodDom(t);
  const store = createStore(storage()), went = [];
  const work = store.savePlace({ kind: 'work', title: 'شرکت', lat: 36.3, lon: 59.6 });
  store.setRoutine({ blocks: [{ placeId: work.id, days: [0], meals: ['lunch'] }], prefs: { lunch: ['چلو کباب', 'قیمه'] }, budget: { lunch: 250000 } });
  const host = document.createElement('div');
  const shown = showRoutinePrompt({ store, actions: { go: (v, o) => went.push([v, o]) }, now: SAT_11, host });
  assert.match(shown.el.textContent, /ناهار امروز را با خودتان آورده‌اید؟/);
  await button(shown.el, 'نه، غذا پیدا کن').dispatch('click');
  assert.equal(went[0][0], 'food');
  assert.deepEqual(went[0][1], { q: 'چلو کباب', place: { lat: 36.3, lon: 59.6, title: 'شرکت' }, meal: 'lunch', alternatives: ['چلو کباب', 'قیمه'], budget: 250000, view: 'items' });
  assert.equal(showRoutinePrompt({ store, actions: { go() {} }, now: SAT_11, host }), null, 'not asked twice the same day');
});

test('the places page saves an address from the current position and builds a routine row from it', async t => {
  installFoodDom(t, { browser: ok => ok({ coords: { latitude: 36.31, longitude: 59.55, accuracy: 20 } }) });
  const store = createStore(storage());
  const view = createPlacesView({ store, actions: { go() {}, back() {} } });
  view.onShow(); await flushView();
  assert.match(view.el.textContent, /هنوز آدرسی ذخیره نشده است/);
  await button(view.el, 'افزودن آدرس').dispatch('click'); await flushView();
  await button(view.el, 'محل کار').dispatch('click');
  await button(view.el, 'از موقعیت فعلی من').dispatch('click'); await flushView(); await flushView();
  await button(view.el, 'ذخیرهٔ آدرس').dispatch('click'); await flushView();
  assert.equal(store.places().length, 1); assert.equal(store.places()[0].kind, 'work');
  await button(view.el, 'افزودن روزها و آدرس').dispatch('click'); await flushView();
  await button(view.el, 'صبحانه').dispatch('click');
  await button(view.el, 'ذخیره').dispatch('click'); await flushView();
  const r = store.routine();
  assert.deepEqual(r.blocks.map(b => [b.days, b.meals.sort()]), [[[0, 1, 2, 3, 4], ['breakfast', 'lunch']]]);
  assert.match(view.el.textContent, /شنبه تا چهارشنبه · محل کار/);
});

test('Besfood opened from the question searches the dish around the saved place, cheapest first, without reading GPS', async t => {
  installFoodDom(t);
  const { createFoodView } = await import('./views/food.js');
  const store = createStore(storage()), requests = [];
  const api = { foodSearch: async p => { requests.push(p); return { items: [], total: 0, offset: 0, limit: 20, unknownPriceExcluded: 0, notes: [], snapshot: { capturedTo: null, stale: true } }; } };
  const view = createFoodView({ api, store, actions: { go() {} } });
  view.onShow({ q: 'قیمه', place: { lat: 36.3, lon: 59.6, title: 'شرکت' }, view: 'items', alternatives: ['قیمه', 'کباب'], budget: 150000 }); await flushView();
  const last = requests.at(-1);
  assert.equal(last.q, 'قیمه'); assert.equal(last.view, 'items'); assert.equal(last.maxPrice, 150000);
  assert.ok(Math.abs(last.lat - 36.3) < 0.01 && Math.abs(last.lon - 59.6) < 0.01);
  assert.match(view.el.textContent, /فاصله‌ها از «شرکت» حساب می‌شود/);
  await button(view.el, 'کباب').dispatch('click'); await flushView();
  assert.equal(requests.at(-1).q, 'کباب');
});

test('with a linked Snapp the places page lists Snapp’s saved addresses on request and adds one only when tapped', async t => {
  installFoodDom(t);
  const store = createStore(storage());
  store.setSnappSession({ access: 'a'.repeat(40), refresh: 'r'.repeat(30), deviceId: '11111111-2222-4333-8444-555555555555' }, '3747');
  let asked = 0;
  const api = { snappSavedPlaces: async s => { asked++; assert.equal(s.access, 'a'.repeat(40)); return { schemaVersion: 1, places: [{ name: 'خونهٔ ما', lat: 36.31, lon: 59.55, address: 'مشهد، خیابان نمونه' }, { name: 'مترو', lat: 36.3, lon: 59.6, address: null }] }; } };
  const view = createPlacesView({ store, api, actions: { go() {}, back() {} } });
  view.onShow(); await flushView();
  assert.equal(asked, 0, 'nothing is read from Snapp before the person asks');
  await button(view.el, 'نمایش آدرس‌های اسنپ').dispatch('click'); await flushView();
  assert.match(view.el.textContent, /خونهٔ ما.*مشهد، خیابان نمونه/);
  assert.equal(store.places().length, 0);
  const add = findAll(view.el, n => n.tagName === 'button' && n.textContent === 'افزودن');
  await add[0].dispatch('click'); await flushView();
  assert.deepEqual(store.places().map(p => [p.kind, p.title, p.note]), [['home', 'خونهٔ ما', 'مشهد، خیابان نمونه']]);
  assert.match(view.el.textContent, /در آدرس‌های من هست/);
});
