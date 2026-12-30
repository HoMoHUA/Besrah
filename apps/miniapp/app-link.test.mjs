import test from 'node:test';
import assert from 'node:assert/strict';
import { androidIntent, openPlan, vendorUrl, bouncePage } from './ui/app-link.js';

const SF = 'https://snappfood.ir/restaurant/menu/%D9%81%D8%B3%D8%AA-r-0945nd/';
const TF = 'https://tapsi.food/vendor/2174r2';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

test('only the two providers\' own https vendor addresses are accepted', () => {
  assert.equal(vendorUrl('snappfood', SF), SF);
  assert.equal(vendorUrl('tapsifood', TF), TF);
  assert.equal(vendorUrl('snappfood', TF), null);
  assert.equal(vendorUrl('tapsifood', 'http://tapsi.food/vendor/1'), null);
  assert.equal(vendorUrl('tapsifood', 'https://tapsi.food.evil.ir/vendor/1'), null);
  assert.equal(vendorUrl('tapsifood', 'javascript:alert(1)'), null);
  assert.equal(vendorUrl('other', SF), null);
});

test('Android intent names the app package and falls back to the website', () => {
  const i = androidIntent('snappfood', SF);
  assert.match(i, /^intent:\/\/snappfood\.ir\/restaurant\/menu\//);
  assert.match(i, /scheme=https;package=com\.zoodfood\.android;/);
  assert.ok(i.includes(`S.browser_fallback_url=${encodeURIComponent(SF)};end`));
  assert.match(androidIntent('tapsifood', TF), /^intent:\/\/tapsi\.food\/vendor\/2174r2#Intent;scheme=https;package=com\.tapsi\.tapsifood;/);
});

test('inside Telegram on Android the link goes through Jorin\'s open page in the real browser', () => {
  const p = openPlan('tapsifood', TF, { ua: ANDROID, inTelegram: true, origin: 'https://besrah.arklyn.ir/app/' });
  assert.equal(p.how, 'telegram');
  assert.equal(openPlan('tapsifood', TF, { ua: ANDROID, inTelegram: true }).url,
    `https://jorin.arklyn.ir/open/?p=tapsifood&u=${encodeURIComponent(TF)}`);
  assert.equal(p.url, `https://besrah.arklyn.ir/app/open/?p=tapsifood&u=${encodeURIComponent(TF)}`);
  assert.equal(bouncePage('tapsifood', TF), `./open/?p=tapsifood&u=${encodeURIComponent(TF)}`);
});

test('outside Telegram Android navigates to the intent; iPhone to the app-claimed address; desktop opens a tab', () => {
  assert.deepEqual(openPlan('snappfood', SF, { ua: ANDROID }), { how: 'navigate', url: androidIntent('snappfood', SF) });
  assert.deepEqual(openPlan('snappfood', SF, { ua: IPHONE }), { how: 'navigate', url: SF });
  assert.deepEqual(openPlan('snappfood', SF, { ua: IPHONE, inTelegram: true }), { how: 'telegram', url: SF });
  assert.deepEqual(openPlan('snappfood', SF, { ua: 'Mozilla/5.0 (X11; Linux x86_64)' }), { how: 'tab', url: SF });
  assert.equal(openPlan('snappfood', 'https://evil.ir/x', { ua: ANDROID }), null);
});
