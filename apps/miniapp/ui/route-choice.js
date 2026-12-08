// «مسیریابی» for a shop, a Snapp Pay branch or a restaurant (owner 2026-12-08): first where to route (Besrah's own map,
// the phone's navigation apps, or Google Maps), then, for Besrah's map, whether the place is the trip's origin or its
// destination. Both questions are one sheet; the second replaces the first in place.
import { h, icon } from './dom.js';
import { googleMapsUrl, openInMapApps, openOutside } from './open-url.js';

const option = (glyph, title, sub, onClick) => h('button', { type: 'button', class: 'rc__opt', onClick },
  icon(glyph, 'rc__icon'), h('span', { class: 'rc__text' }, h('b', { text: title }), sub ? h('small', { text: sub }) : null));

/**
 * point: { lat, lon, name }. onBesrah(role, point): role 'to' (destination) or 'from' (origin). Returns the sheet content;
 * without a sheet (tests, an old host) the map of Besrah opens with the place as destination, as before.
 */
export function openRouteChoice({ sheet, point, onBesrah, win = globalThis.window }) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;
  if (!sheet?.open) { onBesrah?.('to', point); return null; }
  const name = String(point.name ?? '').trim().slice(0, 60);
  const title = h('h2', { id: 'rc-title', class: 'rc__title', text: name ? `مسیریابی تا ${name}` : 'مسیریابی' });
  const list = h('div', { class: 'rc__list', role: 'group', 'aria-labelledby': 'rc-title' });
  // Outside Besrah: opened inside the tap (browsers allow a new window only there), then the sheet closes.
  const done = fn => () => { sheet.close?.(); fn(); };
  // Inside Besrah: the view changes only after the sheet has closed; closing steps history back, and that step landing
  // after the new view was pushed would pop the map straight off again.
  let after = null;
  const inBesrah = fn => () => { after = fn; sheet.close?.(); };
  function first() {
    title.textContent = name ? `مسیریابی تا ${name}` : 'مسیریابی';
    list.replaceChildren(
      option('map', 'در نقشهٔ بسراه', 'مترو، اتوبوس، تاکسی اینترنتی و خودرو', () => second()),
      option('location_north_up_right', 'مسیریاب‌های گوشی', 'نشان، بلد، ویز و…', done(() => openInMapApps(point, win))),
      option('mappin_and_rectangle', 'گوگل‌مپس', null, done(() => openOutside(googleMapsUrl(point), win))));
  }
  function second() {
    title.textContent = name ? `${name} در بسراه` : 'در نقشهٔ بسراه';
    list.replaceChildren(
      option('mappin_and_rectangle', 'مقصد سفر', 'از جای فعلی یا هر مبدأیی تا اینجا', inBesrah(() => onBesrah?.('to', point))),
      option('location_up_fill', 'مبدأ سفر', 'از اینجا تا مقصدی که انتخاب می‌کنید', inBesrah(() => onBesrah?.('from', point))),
      h('button', { type: 'button', class: ['tp-link', 'rc__back'], onClick: () => first() }, 'بازگشت'));
  }
  first();
  const el = h('section', { class: 'rc' },
    h('header', { class: 'rc__head' }, title, h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => sheet.close?.() }, 'بستن')),
    list);
  sheet.open(el, { labelledBy: 'rc-title', onClosed: () => { const fn = after; after = null; fn?.(); } });
  return el;
}

/**
 * «این صفحه در وب باز می‌شود»: asked before a provider page opens in the browser because its app could not take it
 * (owner 2026-12-08). onWeb() opens it; nothing happens on «انصراف».
 */
export function confirmWeb({ sheet, appName, onWeb, onAppHome = null }) {
  if (!sheet?.open) { onWeb(); return null; }
  // onAppHome: the app is installed but does not open this page itself; it can still be opened on its first screen.
  const el = h('section', { class: 'rc' },
    h('header', { class: 'rc__head' }, h('h2', { id: 'rc-web-title', class: 'rc__title', text: `باز کردن در وب ${appName}` })),
    h('p', { class: 'rc__note', text: onAppHome
      ? `اپ ${appName} این صفحه را مستقیم باز نمی‌کند. صفحه در مرورگر و در سایت ${appName} باز می‌شود و ممکن است لازم باشد آنجا دوباره وارد حساب ${appName} شوید.`
      : `اپ ${appName} روی این گوشی این صفحه را باز نکرد؛ صفحه در مرورگر و در سایت ${appName} باز می‌شود و ممکن است لازم باشد آنجا دوباره وارد حساب ${appName} شوید.` }),
    h('div', { class: 'rc__bar' },
      h('button', { type: 'button', class: 'cm-btn', 'data-autofocus': '', onClick: () => { sheet.close?.(); onWeb(); } }, 'باز کردن در وب'),
      onAppHome ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { sheet.close?.(); onAppHome(); } }, `باز کردن اپ ${appName}`) : null,
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => sheet.close?.() }, 'انصراف')));
  sheet.open(el, { labelledBy: 'rc-web-title' });
  return el;
}
