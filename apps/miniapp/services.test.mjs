import test from 'node:test';
import assert from 'node:assert/strict';
import { SERVICES, homeLayout, isLive, filterServices } from './services.js';

test('Jorin keeps all three live services and their saved IDs', () => {
  assert.deepEqual(SERVICES.map(s => s.id), ['besrah', 'food', 'pay']);
  assert.deepEqual(SERVICES.map(s => s.mark), ['rah', 'food', 'kala']);
  assert.deepEqual(SERVICES.filter(isLive).map(s => s.id), ['besrah', 'food', 'pay']);
  const besrah = SERVICES[0];
  assert.equal(besrah.title, 'جورین‌راه');
  assert.deepEqual(besrah.action, { type: 'view', view: 'trip' }, 'Jorin opens on the map page');
  for (const service of SERVICES) {
    assert.ok(service.subtitle && service.blurb && service.symbol && service.hint);
    assert.match(service.symbol, /^[a-z0-9_]+$/);
    if (!isLive(service)) { assert.equal(service.status, 'soon'); assert.equal(service.action, undefined); }
  }
  assert.equal(new Set(SERVICES.map(s => s.title)).size, SERVICES.length);
});

test('home lays out every product once, not only products marked live', () => {
  const layout = homeLayout();
  assert.deepEqual(layout.primary.map(s => s.id), ['besrah', 'food', 'pay']);
  assert.deepEqual(layout.secondary.map(s => s.id), []);
  assert.equal(layout.moreCount, 0);
  assert.deepEqual([...layout.primary, ...layout.secondary, ...layout.more], SERVICES);
  const more = [...SERVICES, ...Array.from({ length: 5 }, (_, i) => ({ id: 'extra' + i }))];
  const l = homeLayout(more);
  assert.equal(l.moreCount, SERVICES.length + 5 - 6);
  assert.deepEqual([...l.primary, ...l.secondary, ...l.more], more);
});

test('global search matches product names and categories, never station records', () => {
  assert.deepEqual(filterServices('جورین‌راه').map(s => s.id), ['besrah']);
  assert.deepEqual(filterServices('مترو').map(s => s.id), ['besrah']);
  assert.deepEqual(filterServices('اتوبوس').map(s => s.id), ['besrah']);
  assert.deepEqual(filterServices('  جورین‌فود ').map(s => s.id), ['food']);
  assert.deepEqual(filterServices('غدیر'), []);
  assert.deepEqual(filterServices(''), SERVICES);
  assert.deepEqual(filterServices('<script>'), []);
});

test('Jorin names and previous searches lead to the same views and saved IDs', () => {
  for (const [title, view, id, ...aliases] of [
    ['جورین‌راه', 'trip', 'besrah', 'بِسراه', 'مسیر با جورین', 'جورین راه', 'Jorin Rah'],
    ['جورین‌فود', 'food', 'food', 'بسفود', 'جورین فود', 'Jorin Food'],
    ['جورین‌کالا', 'shop', 'pay', 'بسخرید', 'بسپی', 'خرید با جورین', 'جورین کالا', 'Jorin Kala'],
  ]) {
    for (const query of [title, ...aliases]) {
      const result = filterServices(query);
      assert.deepEqual(result.map(s => [s.title, s.action.view, s.id]), [[title, view, id]], query);
    }
  }
});
