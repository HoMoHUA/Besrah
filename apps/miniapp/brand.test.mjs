import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const palette = JSON.parse(read('../../brand/palette.json'));
const css = read('skin.css');
function declarations(selector) {
  const start = css.indexOf(selector + ' {');
  assert.notEqual(start, -1, selector);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
}
const base = declarations(':root[data-theme]');
const luminance = hex => {
  assert.match(hex, /^#[a-f0-9]{6}$/i);
  return hex.slice(1).match(/../g).reduce((sum, channel, i) => {
    const c = parseInt(channel, 16) / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
};
test('the mini app, installation and first paint use the Jorin palette', () => {
  for (const [name, hex] of Object.entries(palette)) assert.equal(base['jorin-' + name], hex);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.theme_color, palette.night);
  assert.equal(manifest.background_color, palette.night);
  for (const file of ['index.html', 'offline.html']) {
    assert.ok(read(file).includes(`name="theme-color" content="${palette.night}"`));
  }
  const android = read('../android/res/values/styles.xml');
  assert.ok(android.includes(`<color name="bg">${palette.night}</color>`));
  assert.ok(android.includes(`<color name="brand">${palette.action}</color>`));
});
for (const theme of ['light', 'dark']) {
  test(`${theme}: text, actions and service labels meet 4.5:1 on their solid surfaces`, () => {
    const tokens = { ...base, ...declarations(`:root[data-theme="${theme}"]`) };
    const value = name => tokens[name]?.replace(/^var\(--([\w-]+)\)$/, (_, key) => value(key));
    assert.equal(value('bg'), theme === 'light' ? palette.paper : palette.night);
    function contrast(fg, bg, minimum = 4.5) {
      const a = luminance(value(fg)), b = luminance(value(bg));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= minimum, `${fg} on ${bg}: ${ratio.toFixed(2)}`);
    }
    for (const bg of ['bg', 'surface', 'surface-2', 'chip']) {
      for (const fg of ['ink', 'muted', 'subtle', 'accent', 'sale', 'warning', 'success']) contrast(fg, bg);
    }
    for (const color of ['accent', 'accent-hi', 'svc-besrah', 'svc-food', 'svc-pay', 'svc-daily']) {
      contrast('on-accent', color);
      contrast(color, 'bg');
    }
    for (const fg of ['mark-rah', 'mark-pin', 'mark-food', 'mark-kala', 'mark-small-dot']) {
      for (const bg of ['surface', 'bg']) contrast(fg, bg, 3);
    }
    contrast('accent', 'accent-soft');
    contrast('availability-ink', 'availability-bg');
    for (const bg of ['tile-trip', 'tile-food', 'tile-shop']) contrast('jorin-night', bg);
  });
}

test('the skin follows HM7, with both licensed variable fonts available offline', () => {
  const html = read('index.html');
  const files = ['vendor/hm7/tokens.css', 'vendor/hm7/components/bundle.css', 'skin.css', 'loading.css', 'app.css'];
  let previous = -1;
  for (const file of files) {
    const current = html.indexOf('href="' + file + '"');
    assert.ok(current > previous, file);
    previous = current;
  }
  for (const name of ['estedad', 'nunito']) {
    const font = css.match(new RegExp('assets/fonts/' + name + '-[a-z-]+[.]woff2'))[0];
    assert.equal(read(font).slice(0, 4), 'wOF2');
    assert.match(read('assets/fonts/' + name + '-OFL.txt'), /OPEN FONT LICENSE/i);
    assert.ok(read('reminder-sw.js').includes(font));
    assert.ok(read('../../packages/core/src/miniapp.ts').includes(font));
    assert.ok(read('open/open.css').includes(font));
  }
});

test('Jorin mark matches boot, Android and loader destination', () => {
  const mark = read('assets/logo.svg');
  // Full bleed for social crops, rounded corners for the app.
  assert.equal(mark.replace('rx="23"', 'rx="0"'), read('../../brand/avatar.svg'));
  for (const file of ['index.html', '../android/assets/offline.html', '../android/res/drawable/ic_stat_trip.xml']) {
    assert.ok(read(file).includes(mark.match(/path d="([^"]+)"/)[1]), file);
  }
  assert.ok(read('ui/loading.js').includes('M71 26L68 55C66 72 48 78 37 67L28 58'));
  assert.ok(read('ui/loading.js').includes('M28 58Q21 48 30 36'));
  for (const size of [16, 32, 64, 180, 192, 512]) {
    const data = readFileSync(new URL('assets/icon-' + size + '.png', import.meta.url));
    assert.equal(data.readUInt32BE(16), size);
    assert.equal(data.readUInt32BE(20), size);
  }
});
