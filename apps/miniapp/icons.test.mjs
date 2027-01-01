import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
const root = new URL('./', import.meta.url);
test('every static interface icon exists in the vendored font map', () => {
  const css = readFileSync(new URL('vendor/hm7/components/bundle.css', root), 'utf8');
  const missing = [];
  for (const dir of ['', 'views/', 'ui/']) {
    for (const file of readdirSync(new URL(dir || './', root)).filter(f => f.endsWith('.js'))) {
      const source = readFileSync(new URL(dir + file, root), 'utf8');
      for (const call of source.split('icon(').slice(1)) {
        const literal = call.trimStart().match(/^['"]([^'"]+)['"]/);
        if (literal && !css.includes('.hms-' + literal[1] + '::before')) missing.push(dir + file + ':' + literal[1]);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('service fallback symbols resolve in the same HM7 map as search, shortcuts and profile', async () => {
  const { SERVICES } = await import('./services.js');
  const read = file => readFileSync(new URL(file, root), 'utf8');
  const css = read('vendor/hm7/components/bundle.css');
  const map = new Set([...css.matchAll(/\.hms-(\w+)::before/g)].map(m => m[1]));
  assert.deepEqual(SERVICES.map(s => s.symbol), ['map_badge_local', 'fork_knife', 'cart_mirroring']);
  const tabs = read('index.html').match(/<nav[^>]+id="nav"[\s\S]*?<\/nav>/)[0];
  const states = [...tabs.matchAll(/hms-(\w+) nav-(outline|filled)/g)];
  assert.equal(states.filter(m => m[2] === 'outline').length, 5);
  assert.equal(states.filter(m => m[2] === 'filled').length, 5);
  for (const symbol of [...states.map(m => m[1]), ...SERVICES.map(s => s.symbol), 'plus', 'minus', 'xmark', 'arrow_left', 'tram_fill', 'bus_fill', 'wallet', 'star_rosette',
    'location_north_up_right_circle_fill', 'square_grid_2x2', 'wand_and_stars', 'swap']) {
    assert.ok(map.has(symbol), symbol);
  }
  for (const path of ['services.js', 'ui/service-card.js', 'ui/service-search.js', 'views/metro.js',
    'views/profile.js', 'views/bus.js', 'app.css', 'reminder-sw.js']) {
    assert.doesNotMatch(read(path), /assets\/services\//, path);
  }
  assert.ok(read('reminder-sw.js').includes('vendor/hm7/fonts/HMSymbol.woff2'));
});

test('canvas POIs and the destination flag use real HMSymbol codepoints', () => {
  const read = file => readFileSync(new URL(file, root), 'utf8');
  const mapped = new Set([...read('vendor/hm7/components/bundle.css').matchAll(
    /\.hms-\w+::before\s*\{\s*content:\s*"\\([\da-f]+)"/gi
  )].map(m => parseInt(m[1], 16)));
  const points = read('ui/map-picker.js').match(/0xF[\da-f]{4}\b/gi);
  assert.ok(points.length >= 26);
  for (const point of points) assert.ok(mapped.has(Number(point)), point);
});

test('Jorin marks share the hook and preserve each silhouette at compact sizes', async t => {
  const { installFoodDom } = await import('./test-support/food-dom.mjs');
  installFoodDom(t);
  document.createElementNS = (namespace, tag) => {
    assert.equal(namespace, 'http://www.w3.org/2000/svg');
    return document.createElement(tag);
  };
  const { SERVICES } = await import('./services.js');
  const { serviceLogo } = await import('./ui/service-card.js');
  const outlines = [];
  for (const service of SERVICES) {
    const svg = serviceLogo(service);
    assert.equal(svg.tagName, 'svg');
    assert.equal(svg.getAttribute('data-mark'), service.mark);
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
    assert.equal(svg.getAttribute('focusable'), 'false');
    assert.equal(svg.getAttribute('viewBox'), '0 0 100 100');
    assert.equal(svg.getAttribute('fill-rule'), 'evenodd');
    assert.deepEqual(svg.children.map(c => c.tagName), ['path', service.mark === 'kala' ? 'circle' : 'path']);
    const d = svg.children[0].getAttribute('d');
    const [smallBody, smallDot] = serviceLogo(service, { compact: true }).children;
    const compact = smallBody.getAttribute('d');
    assert.equal(smallDot.tagName, svg.children[1].tagName);
    if (service.mark === 'food') {
      const bite = svg.children[1].getAttribute('d');
      const compactBite = smallDot.getAttribute('d');
      for (const path of [bite, compactBite]) {
        assert.equal(path.split('C').length - 1, 2, 'two scallops face the fork');
        assert.match(path, /A[^A]+Z$/, 'the dot retains its circular edge');
      }
      assert.notEqual(bite, compactBite);
    } else assert.equal(smallDot.getAttribute('d'), svg.children[1].getAttribute('d'));
    assert.match(d, /^M17\.64 68\.36A9 9/);
    if (service.mark === 'rah') {
      assert.ok(d.startsWith(compact));
      assert.equal(d.slice(compact.length).split('M').length - 1, 4);
    } else assert.equal(compact, d);
    outlines.push(d);
  }
  assert.equal(new Set(outlines).size, 3);
  assert.ok(serviceLogo({ id: 'ask', symbol: 'wand_and_stars' }).className.includes('hms-wand_and_stars'));
});
