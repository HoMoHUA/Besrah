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

/** The driver card. `plateImage`: Snapp sends its plate as a picture; Tapsi sends the parts. */
export function driverCard({ brand, driver, etaMin = null, priceToman = null, status = null, arrived = false }) {
  if (!driver) return null;
  const initial = (driver.name ?? '').trim().charAt(0) || '؟';
  const plate = driver.plateParts ? plateView(driver.plateParts)
    : driver.plateImage ? h('img', { class: 'rst-plate-img', src: driver.plateImage, alt: 'پلاک خودرو', referrerpolicy: 'no-referrer' })
    : driver.plate ? h('bdi', { class: 'rst-plate rst-plate--text', text: driver.plate }) : null;
  return h('div', { class: ['rst', 'rst--driver', `rst--${brand}`] },
    h('div', { class: 'rst__banner' },
      h('b', { text: arrived ? 'راننده رسیده است' : Number.isInteger(etaMin) ? `راننده ${fa(etaMin)} دقیقهٔ دیگر می‌رسد` : 'راننده در راه است' }),
      status ? h('small', { text: status }) : null),
    h('div', { class: 'rst__who' },
      driver.photo ? h('img', { class: 'rst__photo', src: driver.photo, alt: '', referrerpolicy: 'no-referrer', width: 56, height: 56 }) : h('span', { class: 'rst__photo rst__photo--initial', 'aria-hidden': 'true', text: initial }),
      h('div', { class: 'rst__names' }, h('b', { text: driver.name || 'راننده' }), driver.vehicle ? h('span', { text: driver.vehicle }) : null, driver.more ? h('small', { text: driver.more }) : null)),
    plate ? h('div', { class: 'rst__plate-row' }, h('small', { text: 'پلاک' }), plate) : null,
    h('div', { class: 'rst__facts' },
      Number.isInteger(priceToman) ? h('span', null, h('small', { text: 'مبلغ سفر' }), h('b', { text: `${priceToman.toLocaleString('fa-IR')} تومان` })) : null,
      driver.phone ? h('a', { class: 'rst__call', href: `tel:${driver.phone}` }, 'تماس با راننده') : null));
}
