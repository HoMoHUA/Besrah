// A bus stop opened from the map (or from a bus leg of a trip): its name and municipal number, and the live arrivals
// from the municipal system, refreshed every 30 seconds while it is open. Minutes roll like the metro board's; rows
// come in and leave with a short animation. A minute is shown only for a live, provider-backed estimate (eta.ts).
import { h, icon } from './dom.js';
import { fa } from '../format.js';
import { roll } from './hm7.js';
import { animateList, enter } from './libs.js';
import { brandMark } from './ride-brand.js';

export const BUS_STOP_REFRESH_MS = 30_000;
const faText = v => String(v).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

export function arrivalTime(a) {
  if (a.state === 'live' && Number.isInteger(a.etaMin)) return a.etaMin <= 0 ? 'در حال رسیدن' : `${fa(a.etaMin)} دقیقه`;
  return a.state === 'no_bus' ? 'گزارش نشده' : a.state === 'stale' ? 'موقعیت قدیمی' : 'نامعلوم';
}

/**
 * `stop`: { number, name, lat?, lon? }. `onPlan(stop, key)`: «مبدأ شود» / «مقصد شود» on the trip page, when given.
 * Returns { el, close } for the sheet host.
 */
export function createBusStopPanel({ api, stop, onPlan = null, setTimer = setTimeout, clearTimer = clearTimeout, now = () => Date.now() }) {
  const id = `bus-stop-${stop.number}`;
  const list = h('ol', { class: 'bstop__list', 'aria-live': 'polite' });
  const status = h('p', { class: 'bstop__status', role: 'status' });
  const stamp = h('small', { class: 'bstop__stamp' });
  const refresh = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => load() }, icon('arrow_clockwise'), 'به‌روزرسانی');
  const el = h('section', { class: 'bstop', 'aria-labelledby': id },
    h('header', { class: 'bstop__head' }, brandMark('bus', 'lg'),
      h('div', { class: 'bstop__title' }, h('h2', { id, text: faText(stop.name) }), h('small', { text: `ایستگاه اتوبوس · شمارهٔ ${faText(stop.number)}` }))),
    status, list,
    h('div', { class: 'bstop__foot' }, stamp, refresh),
    onPlan ? h('div', { class: ['fd-actions', 'bstop__plan'] },
      h('button', { type: 'button', class: 'cm-btn', onClick: () => onPlan(stop, 'to') }, 'مسیر تا این ایستگاه'),
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => onPlan(stop, 'from') }, 'از این ایستگاه')) : null,
    h('p', { class: 'fd-note', text: 'زمان‌ها از سامانهٔ شهرداری مشهد است و با موقعیت لحظه‌ای اتوبوس حساب می‌شود؛ ممکن است با واقعیت فرق کند.' }));
  animateList(list);
  const rows = new Map();   // line|destination -> row, kept between refreshes so the minutes roll instead of redrawing
  let timer = null, closed = false, ctrl = null, first = true;

  function row(a) {
    const key = `${a.line}|${a.destination ?? ''}`;
    let r = rows.get(key);
    const live = a.state === 'live' && Number.isInteger(a.etaMin);
    if (!r) {
      const time = h('b', { class: 'bstop__time' });
      const sub = h('small');
      r = { key, time, sub, el: h('li', { class: 'bstop__row' },
        h('bdi', { class: 'bstop__line', dir: 'ltr', text: faText(a.line) }),
        h('span', { class: 'bstop__dest' }, h('b', { text: a.destination ? `به ${faText(a.destination)}` : `خط ${faText(a.line)}` }), sub),
        time), shown: '' };
      rows.set(key, r);
    }
    const text = arrivalTime(a);
    if (r.shown !== text) { if (r.shown && live) roll(r.time, text); else r.time.textContent = text; r.shown = text; }
    r.el.classList.toggle('is-live', live);
    r.el.classList.toggle('is-now', live && a.etaMin <= 0);
    r.time.classList.toggle('is-unknown', !live);
    r.sub.textContent = live && a.bus?.ageS != null ? (a.bus.ageS < 60 ? 'موقعیت اتوبوس چند ثانیه پیش' : `موقعیت اتوبوس ${fa(Math.round(a.bus.ageS / 60))} دقیقه پیش`) : '';
    return r;
  }

  async function load() {
    clearTimer(timer); timer = null;
    if (closed) return;
    ctrl?.abort?.(); ctrl = typeof AbortController === 'function' ? new AbortController() : null; const mine = ctrl;
    if (first) { status.textContent = 'در حال دریافت زمان رسیدن اتوبوس‌ها…'; list.replaceChildren(...[0, 1, 2].map(() => h('li', { class: ['bstop__row', 'cm-skel'] }))); }
    refresh.disabled = true;
    try {
      const data = await api.busEta(stop.number, mine?.signal);
      if (closed || mine !== ctrl) return;
      const arrivals = data.arrivals ?? [];
      const keep = arrivals.map(row);
      const keys = new Set(keep.map(r => r.key));
      for (const k of [...rows.keys()]) if (!keys.has(k)) rows.delete(k);
      list.replaceChildren(...keep.map(r => r.el));
      status.textContent = arrivals.length ? '' : 'الان اتوبوسی برای این ایستگاه گزارش نشده است.';
      stamp.textContent = `به‌روز: ${new Date(now()).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' })}`;
      if (first) enter(keep.map(r => r.el));
      first = false;
    } catch (e) {
      if (closed || mine !== ctrl) return;
      // Auto-animate keeps exiting nodes around. Remove live values before the exit.
      for (const r of rows.values()) {
        r.time.replaceChildren();
        r.sub.textContent = '';
        r.el.setAttribute('aria-hidden', 'true');
      }
      rows.clear();
      list.replaceChildren();
      stamp.textContent = 'زمان زنده در دسترس نیست';
      status.textContent = 'سامانهٔ شهرداری الان پاسخ نداد؛ کمی بعد دوباره امتحان کنید.';
    } finally { if (mine === ctrl) refresh.disabled = false; }
    if (!closed && mine === ctrl) timer = setTimer(load, BUS_STOP_REFRESH_MS);
  }
  load();
  return { el, labelledBy: id, close() { closed = true; clearTimer(timer); ctrl?.abort?.(); } };
}
