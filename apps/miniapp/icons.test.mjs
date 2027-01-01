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

test('service symbols resolve in the same HM7 map as search, shortcuts and profile', async () => {
  const { SERVICES } = await import('./services.js');
  const read = file => readFileSync(new URL(file, root), 'utf8');
  const css = read('vendor/hm7/components/bundle.css');
  const map = new Set([...css.matchAll(/\.hms-(\w+)::before/g)].map(m => m[1]));
  assert.deepEqual(SERVICES.map(s => s.symbol), ['route_plan', 'fork_knife', 'bag']);
  for (const symbol of [...SERVICES.map(s => s.symbol), 'tram_fill', 'bus_fill', 'wallet', 'star_rosette',
    'location_north_up_right_circle_fill', 'square_grid_2x2', 'wand_and_stars', 'swap']) {
    assert.ok(map.has(symbol), symbol);
  }
  for (const path of ['services.js', 'ui/service-card.js', 'ui/service-search.js', 'views/metro.js',
    'views/profile.js', 'views/bus.js', 'app.css', 'reminder-sw.js']) {
    assert.doesNotMatch(read(path), /assets\/services\//, path);
  }
  assert.ok(read('reminder-sw.js').includes('vendor/hm7/fonts/HMSymbol.woff2'));
});
