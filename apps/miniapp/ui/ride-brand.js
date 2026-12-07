// How each way of travelling looks on the trip page: Snapp and Tapsi in their own colours with their own marks, the metro
// with Mashhad Urban Railway's mark, the bus with Mashhad Municipality's, the car and walking with plain icons.
// Also: opening Snapp or Tapsi on a point, the way Telegram's «باز کردن با اسنپ» does for a shared location.
import { h, icon } from './dom.js';

export const BRANDS = Object.freeze({
  snapp: { name: 'اسنپ', logo: 'assets/brands/snapp.png', tone: 'snapp' },
  tapsi: { name: 'تپسی', logo: 'assets/brands/tapsi.png', tone: 'tapsi' },
  metro: { name: 'قطار شهری مشهد', logo: 'assets/brands/metro-mashhad.png', tone: 'metro' },
  bus: { name: 'اتوبوسرانی شهرداری مشهد', logo: 'assets/brands/bus-mashhad.png', tone: 'bus' },
  car: { name: 'خودروی شخصی', glyph: 'car_fill', tone: 'car' },
  walk: { name: 'پیاده', glyph: 'figure_walk', tone: 'walk' },
});

/** A round mark for a way of travelling: the operator's logo, or an icon for the car and walking. */
export function brandMark(kind, size = 'md') {
  const b = BRANDS[kind] ?? BRANDS.walk;
  return h('span', { class: ['ride-mark', `ride-mark--${b.tone}`, `ride-mark--${size}`], title: b.name, 'aria-hidden': 'true' },
    b.logo ? h('img', { src: b.logo, alt: '', width: 40, height: 40, loading: 'lazy', decoding: 'async' }) : icon(b.glyph));
}

const ANDROID = () => /Android/i.test(globalThis.navigator?.userAgent ?? '');
const PACKAGES = { snapp: 'cab.snapp.passenger', tapsi: 'taxi.tap30.passenger' };
const WEB = { snapp: 'https://app.snapp.taxi/', tapsi: 'https://app.tapsi.cab/' };

/** Tapsi's own page with the trip filled in (verified on the web; longitude first, JSON arrays). */
export function tapsiTripLink(from, to) {
  const pair = p => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))];
  return `https://app.tapsi.cab/preview?origin=${encodeURIComponent(JSON.stringify(pair(from)))}&destinations=${encodeURIComponent(JSON.stringify([pair(to)]))}`;
}

/**
 * The Android intent link a phone browser hands to the Snapp or Tapsi app: a geo: point, which the app takes as the
 * destination (what Telegram sends). Falls back to the provider's web app when the app is not installed.
 */
export function geoIntentLink(provider, to, label = '') {
  const point = `${to.lat.toFixed(6)},${to.lon.toFixed(6)}`;
  const q = encodeURIComponent(point + (label ? `(${label.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)})` : ''));
  return `intent:${point}?q=${q}#Intent;scheme=geo;package=${PACKAGES[provider]};S.browser_fallback_url=${encodeURIComponent(WEB[provider])};end`;
}

/**
 * Opens Snapp or Tapsi with `to` as the destination. In the Besrah Android app: straight into the installed app (bridge 8+).
 * In a phone browser or Telegram on Android: the intent link above. Elsewhere Snapp's web app (which takes no destination
 * from a link). Tapsi always gets its own page with the whole trip when the origin is known. Returns how it was opened.
 */
export function openRideApp(provider, { from = null, to, label = '' }, { open = defaultOpen } = {}) {
  // Tapsi's own link carries the whole trip (origin too), so it is preferred to a destination-only point.
  if (provider === 'tapsi' && from) { open(tapsiTripLink(from, to)); return 'web_trip'; }
  const native = globalThis.window?.BesrahNative;
  if (native && typeof native.openRideApp === 'function') {
    try { if (native.openRideApp(provider, to.lat, to.lon, label)) return 'app'; } catch { /* falls through to the link */ }
  }
  if (ANDROID()) { open(geoIntentLink(provider, to, label)); return 'intent'; }
  open(WEB[provider]); return 'web';
}

function defaultOpen(url) {
  const w = globalThis.window;
  if (!w) return;
  if (url.startsWith('intent:')) { w.location.href = url; return; }
  if (w.Telegram?.WebApp?.openLink) w.Telegram.WebApp.openLink(url); else w.open(url, '_blank', 'noopener,noreferrer');
}

/** «از … به …» in one quiet line over a request sheet: names only, never coordinates. */
export function routeLine(fromName, toName) {
  return h('p', { class: 'ride-route' }, h('i', { class: 'tp-dot tp-dot--from', 'aria-hidden': 'true' }), h('span', { text: fromName || 'مبدأ' }),
    h('span', { class: 'ride-route__to', 'aria-hidden': 'true', text: '←' }), h('i', { class: 'tp-dot tp-dot--to', 'aria-hidden': 'true' }), h('span', { text: toName || 'مقصد' }));
}
