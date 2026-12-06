import test from 'node:test';
import assert from 'node:assert/strict';
import { navModel, navState, distanceText, arrowFor, headingOf } from './ui/nav.js';
import { snapToRoute } from './ui/polyline.js';

// encode helper (Google polyline) for fixtures
const enc = pts => { let out = '', pl = 0, pn = 0; const e = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [a, b] of pts) { const A = Math.round(a * 1e5), B = Math.round(b * 1e5); out += e(A - pl) + e(B - pn); pl = A; pn = B; } return out; };
// walk 0.5 km east, then car 2 km east with a left turn at 1 km
const walk = { type: 'walk', from: 'مبدأ', to: 'پارکینگ', durationS: 360, distanceM: 540, basis: 'routed', path: enc([[36.3, 59.5], [36.3, 59.5056]]) };
const car = { type: 'car', durationS: 240, distanceM: 2000, basis: 'routed', path: enc([[36.3, 59.5056], [36.3, 59.5168], [36.31, 59.5168]]),
  steps: [{ text: 'در بلوار وکیل آباد حرکت کنید', kind: 'depart', modifier: null, lat: 36.3, lon: 59.5056, distanceM: 1000 },
    { text: 'به چپ بپیچید و وارد آیت الله عبادی شوید', kind: 'turn', modifier: 'left', lat: 36.3, lon: 59.5168, distanceM: 1100 },
    { text: 'در مقصد قرار دارید', kind: 'arrive', modifier: null, lat: 36.31, lon: 59.5168, distanceM: 0 },
    { text: 'جای پرت', kind: 'turn', modifier: 'right', lat: 36.5, lon: 59.9, distanceM: 0 }] };
const opt = { legs: [walk, { type: 'station_access', durationS: 60 }, car] };

test('navModel: legs with lines in order, steps placed on their own leg, a far step dropped', () => {
  const m = navModel(opt);
  assert.equal(m.legs.length, 2); assert.ok(Math.abs(m.legs[0].end - 501) < 15);
  assert.deepEqual(m.legs[1].steps.map(s => s.kind), ['depart', 'turn', 'arrive']);
});

test('navState: next maneuver and distance to it, then-line, remaining time and arrival clock', () => {
  const m = navModel(opt);
  const at = p => snapToRoute(m.points, p).alongM;
  // on the walk: no provider steps, so the leg itself is the instruction and the car leg is next
  const w = navState(m, at({ lat: 36.3, lon: 59.502 }), 0);
  assert.match(w.banner.text, /پیاده تا پارکینگ/); assert.ok(w.banner.distM > 250 && w.banner.distM < 350); assert.match(w.banner.then.text, /خودرو/);
  assert.ok(w.remainingS > 240 && w.remainingS < 600);
  // on the car leg before the turn
  const c = navState(m, at({ lat: 36.3, lon: 59.51 }), 0);
  assert.match(c.banner.text, /به چپ بپیچید/); assert.equal(c.banner.arrow, '↰'); assert.ok(c.banner.distM > 550 && c.banner.distM < 650);
  assert.ok(c.arriveAt instanceof Date);
  // after the turn: arrival is next
  const e = navState(m, at({ lat: 36.305, lon: 59.5168 }), 0);
  assert.match(e.banner.text, /در مقصد/); assert.equal(e.banner.arrow, '⚑');
});

test('navState: an unknown leg duration makes the remaining time unknown, never a partial sum', () => {
  const m = navModel({ legs: [{ ...walk, durationS: null }, car] });
  const s = navState(m, 10, 0);
  assert.equal(s.remainingS, null); assert.equal(s.arriveAt, null); assert.ok(s.remainingM > 2000);
});

test('bus and metro legs give their own instructions', () => {
  const bus = { type: 'bus', line: '38', toward: 'پایانه زکریا', from: 'الف', to: 'ب', durationS: 900, path: enc([[36.3, 59.5], [36.3, 59.52]]) };
  const s = navState(navModel({ legs: [bus] }), 100, 0);
  assert.match(s.banner.text, /سوار اتوبوس خط ۳۸ به سمت پایانه زکریا/); assert.match(s.banner.text, /ایستگاه ب پیاده/);
});

test('distanceText, arrows and heading', () => {
  assert.equal(distanceText(4), '۱۰\u00a0متر'); assert.equal(distanceText(347), '۳۵۰\u00a0متر'); assert.equal(distanceText(4210), '۴٫۲\u00a0کیلومتر'); assert.equal(distanceText(2000), '۲\u00a0کیلومتر');
  assert.equal(arrowFor({ kind: 'roundabout', modifier: 'right' }), '⟳'); assert.equal(arrowFor({ kind: 'turn', modifier: 'right' }), '↱');
  const h = headingOf([{ lat: 36.3, lon: 59.5 }, { lat: 36.3, lon: 59.501 }]); assert.ok(Math.abs(h - 90) < 1);
  assert.equal(headingOf([{ lat: 36.3, lon: 59.5 }, { lat: 36.30001, lon: 59.5 }]), null);
  assert.equal(headingOf([{ lat: 36.3, lon: 59.5, heading: 200, speed: 5 }]), 200);
});
