// New home (three services, route card) and the shared two-tab switcher.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHomeView } from './views/home.js';
import { segmented, TRANSPORT_TABS } from './ui/segmented.js';
import { createNavigation } from './navigation.js';
import { SERVICES } from './services.js';
import { installFoodDom, findAll, byClass } from './test-support/food-dom.mjs';

const click = node => node.listeners.get('click')({ type: 'click', target: node });

test('home: the three services first, quick shortcuts not repeated from the bottom bar, the route banner, each wired to its own destination', t => {
  installFoodDom(t); globalThis.fetch = () => Promise.reject(new Error('offline'));
  const calls = [];
  const view = createHomeView({ api: { homeSuggestions: async () => ({ cards: [], note: '' }) }, store: { suggestLocation: () => false },
    actions: { go: (v, o) => calls.push(['go', v, o]), serviceAction: s => calls.push(['service', s.id]), heroAction: a => calls.push(['hero', a.id]), openStation: n => calls.push(['station', n]) } });
  const tiles = findAll(view.el, n => n.className?.split(' ').includes('sv-tile'));
  assert.deepEqual(tiles.map(n => n.dataset.service), ['besrah', 'food', 'pay']);
  assert.deepEqual(SERVICES.map(s => s.id), ['besrah', 'food', 'pay']);
  assert.deepEqual(tiles.map(tile => byClass(tile, 'sv-tile__sub').textContent), ['نقشه و مسیر', 'غذا و کافه', 'مقایسهٔ قیمت']);
  for (const [i, tile] of tiles.entries()) {
    // In the DOM without SVG support the service retains its HM7 fallback.
    assert.ok(findAll(tile, n => n.className?.includes('hms-' + SERVICES[i].symbol)).length);
    assert.equal(findAll(tile, n => n.tagName?.toLowerCase() === 'img').length, 0);
  }
  tiles.forEach(click); click(byClass(view.el, 'rt-card'));
  findAll(view.el, n => n.className?.split(' ').includes('hm-quick')).forEach(click);
  assert.deepEqual(calls, [['service', 'besrah'], ['service', 'food'], ['service', 'pay'], ['go', 'trip', { focus: 'to' }],
    ['go', 'metro', undefined], ['go', 'bus', undefined], ['hero', 'locate'], ['go', 'services', undefined]]);
  assert.deepEqual(view.el.children.map(n => n.className).filter(Boolean).slice(0, 4), ['lv-host', 'sv-panel', 'hm-quicks', 'hm-banners'], 'services come first');
  const text = view.el.textContent;
  assert.match(text, /کجا می‌روید/); assert.match(text, /از موقعیت فعلی شما/);
  assert.doesNotMatch(text, /ذخیره ها|سلام!/, 'nothing repeated from the bottom bar, no greeting');
  assert.match(text, /جورین‌کالا/); assert.doesNotMatch(text, /رهیاب|مبدأ\n?مقصد/);
});

test('segmented tabs select once, ignore the active tab and move with the arrow keys', t => {
  installFoodDom(t);
  const picked = [];
  const seg = segmented({ tabs: TRANSPORT_TABS, active: 'metro', label: 'x', onSelect: id => picked.push(id) });
  const [trip, metro] = findAll(seg, n => n.tagName === 'button');
  assert.deepEqual(TRANSPORT_TABS.map(([id]) => id), ['trip', 'metro'], 'the map page is the first tab');
  assert.equal(metro.getAttribute('aria-selected'), 'true'); assert.equal(trip.getAttribute('aria-selected'), 'false'); assert.equal(trip.getAttribute('tabindex'), '-1');
  click(metro); click(trip);
  seg.listeners.get('keydown')({ key: 'ArrowLeft' }); seg.listeners.get('keydown')({ key: 'Enter' });
  assert.deepEqual(picked, ['trip', 'trip']);
});

test('navigation.replace swaps the current entry without stacking history, and refuses unknown routes', () => {
  const nav = createNavigation();
  nav.go('metro'); assert.equal(nav.index(), 1);
  assert.equal(nav.replace('trip'), true); assert.equal(nav.current(), 'trip'); assert.equal(nav.index(), 1);
  assert.equal(nav.replace('nowhere'), false); assert.equal(nav.current(), 'trip');
  assert.equal(nav.back().view, 'home');
});
