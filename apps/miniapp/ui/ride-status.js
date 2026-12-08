// What a requested ride looks like while it runs, in the provider's own colour (owner 2026-12-08: "like Snapp and Tapsi
// themselves, more distinct and alive"): a pulsing radar with the provider's mark, the search clock and a moving bar while a
// driver is sought; then a driver card with photo (or initial), car, an Iranian plate drawn as one, arrival and a call button.
import { h } from './dom.js';
import { BRANDS } from './ride-brand.js';

const fa = v => String(v).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const mmss = ms => { const t = Math.max(0, Math.round(ms / 1000)); return fa(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`); };
const NAME = { snapp: 'اسنپ', tapsi: 'تپسی' };
// What the person reads while waiting, one after another (the provider's own messages come first when it sends any).
const TIPS = ['درخواست شما برای راننده‌های نزدیک فرستاده شد.', 'نزدیک‌ترین راننده‌ها درخواست را می‌بینند.', 'معمولاً کمتر از یک دقیقه طول می‌کشد.', 'تا پیدا شدن راننده، لغو درخواست هزینه ندارد.'];

/** The searching panel. update({ messages }) refreshes the provider's own lines; the clock ticks by itself until stop(). */
export function searchingView({ brand, started = Date.now(), now = () => Date.now(), setTimer = setInterval, clearTimer = clearInterval }) {
  const clock = h('b', { class: 'rst__clock', 'aria-label': 'زمان جست‌وجو' });
  const tip = h('p', { class: 'rst__tip', 'aria-live': 'polite' });
  const el = h('div', { class: ['rst', 'rst--searching', `rst--${brand}`] },
    h('div', { class: 'rst__radar', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('img', { src: BRANDS[brand].logo, alt: '', width: 44, height: 44 })),
    h('div', { class: 'rst__head' }, h('p', { class: 'rst__title', text: `${NAME[brand]} در حال پیدا کردن راننده` }), clock),
    h('div', { class: 'rst__bar', role: 'progressbar', 'aria-label': 'در حال جست‌وجوی راننده' }, h('span')),
    tip);
  let own = [], k = 0;
  const tick = () => {
    clock.textContent = mmss(now() - started);
    // The provider's own words when it sends any (how many drivers saw the request), else Besrah's short tips in turn.
    const lines = own.length ? own : TIPS;
    tip.textContent = lines[Math.floor((now() - started) / 4000) % lines.length];
  };
  tick();
  const timer = setTimer(tick, 1000);
  timer?.unref?.();   // never keeps a test process alive
  return { el, update({ messages = [] } = {}) { own = messages.filter(t => typeof t === 'string' && t.trim()).slice(0, 3); k++; tick(); }, stop() { clearTimer(timer); } };
}

/** An Iranian plate: two digits, the letter, three digits, then the province code under «ایران». Motorbikes: two rows. */
export function plateView(parts) {
  if (!parts?.first) return null;
  if (parts.moto) return h('bdi', { class: ['rst-plate', 'rst-plate--moto'], dir: 'ltr', 'aria-label': `پلاک ${parts.first} ${parts.second ?? ''}` },
    h('span', { class: 'rst-plate__row', text: parts.first }), parts.second ? h('span', { class: 'rst-plate__row', text: parts.second }) : null);
  return h('bdi', { class: 'rst-plate', dir: 'ltr', 'aria-label': `پلاک ${parts.first} ${parts.letter ?? ''} ${parts.second ?? ''} ایران ${parts.province ?? ''}` },
    h('span', { class: 'rst-plate__flag', 'aria-hidden': 'true' }, h('i'), h('small', { text: 'I.R.\nIRAN' })),
    // Three boxes in a left-to-right row, so the bidi algorithm cannot reorder «۱۵ ت ۱۱۶».
    h('span', { class: 'rst-plate__main' }, [parts.first, parts.letter, parts.second].filter(Boolean).map(t => h('span', { text: t }))),
    parts.province ? h('span', { class: 'rst-plate__prov' }, h('small', { text: 'ایران' }), h('b', { text: parts.province })) : null);
}

/** Straight-line metres between two { lat, lon }. */
export function metresBetween(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

// The fewest minutes a car can need for a straight-line distance in the city: streets are about 1.3 times the straight line
// and 30 km/h is a brisk city average.
const ROAD_FACTOR = 1.3, CITY_MS = 30 / 3.6;
/**
 * The pickup time Besrah shows: the provider's own figure, but never less than the driver's distance to the pickup allows
 * (owner 2026-12-08: Besrah said «۲ دقیقه» while the driver was still dropping someone off; Tapsi's app said «۹ دقیقه»).
 * `providerMin` minutes or null; `driver` and `pickup` { lat, lon }. Returns { min, at } or null.
 */
export function pickupMinutes({ providerMin = null, driver = null, pickup = null, now = Date.now() }) {
  const floor = driver && pickup && Number.isFinite(driver.lat) && Number.isFinite(pickup.lat)
    ? Math.ceil(metresBetween(driver, pickup) * ROAD_FACTOR / CITY_MS / 60) : null;
  const own = Number.isFinite(providerMin) && providerMin >= 0 ? Math.round(providerMin) : null;
  const min = own === null ? floor : floor === null ? own : Math.max(own, floor);
  if (min === null) return null;
  return { min, at: now + min * 60_000, raised: own !== null && floor !== null && floor > own };
}
const clock = t => new Date(t).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });
/** «۹ دقیقهٔ دیگر» or «کمتر از یک دقیقه», for the card and the map. */
export function etaWords(min) { return min < 1 ? 'کمتر از یک دقیقه' : `${fa(min)} دقیقه`; }

/** The driver card. `plateImage`: Snapp sends its plate as a picture; Tapsi sends the parts. `etaAt`: the clock time. */
export function driverCard({ brand, driver, etaMin = null, etaAt = null, priceToman = null, status = null, arrived = false }) {
  if (!driver) return null;
  const initial = (driver.name ?? '').trim().charAt(0) || '؟';
  const plate = driver.plateParts ? plateView(driver.plateParts)
    : driver.plateImage ? h('img', { class: 'rst-plate-img', src: driver.plateImage, alt: 'پلاک خودرو', referrerpolicy: 'no-referrer' })
    : driver.plate ? h('bdi', { class: 'rst-plate rst-plate--text', text: driver.plate }) : null;
  return h('div', { class: ['rst', 'rst--driver', `rst--${brand}`] },
    h('div', { class: 'rst__banner' },
      h('b', { text: arrived ? 'راننده رسیده است' : Number.isInteger(etaMin) ? (etaMin < 1 ? 'راننده همین حالا می‌رسد' : `راننده ${fa(etaMin)} دقیقهٔ دیگر می‌رسد`) : 'راننده در راه است' }),
      !arrived && Number.isInteger(etaMin) && Number.isFinite(etaAt) ? h('small', { class: 'rst__at', text: `حدود ساعت ${clock(etaAt)}` }) : null,
      status ? h('small', { text: status }) : null),
    h('div', { class: 'rst__who' },
      driver.photo ? h('img', { class: 'rst__photo', src: driver.photo, alt: '', referrerpolicy: 'no-referrer', width: 56, height: 56 }) : h('span', { class: 'rst__photo rst__photo--initial', 'aria-hidden': 'true', text: initial }),
      h('div', { class: 'rst__names' }, h('b', { text: driver.name || 'راننده' }), driver.vehicle ? h('span', { text: driver.vehicle }) : null, driver.more ? h('small', { text: driver.more }) : null)),
    plate ? h('div', { class: 'rst__plate-row' }, h('small', { text: 'پلاک' }), plate) : null,
    h('div', { class: 'rst__facts' },
      Number.isInteger(priceToman) ? h('span', null, h('small', { text: 'مبلغ سفر' }), h('b', { text: `${priceToman.toLocaleString('fa-IR')} تومان` })) : null,
      driver.phone ? h('a', { class: 'rst__call', href: `tel:${driver.phone}` }, 'تماس با راننده') : null));
}
