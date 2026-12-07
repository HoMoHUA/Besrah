// «پیشنهاد قیمت» as ride apps draw it: a thin line with one small dot per price step and a round thumb, the lowest price on
// the left. A real range input underneath (keyboard, screen readers); the dots and the filled part are drawn around it.
import { h } from './dom.js';

const toman = v => `${Number(v).toLocaleString('fa-IR')} تومان`;
export const shortToman = v => (v >= 1000 && v % 1000 === 0 ? `${(v / 1000).toLocaleString('fa-IR')} هزار` : Number(v).toLocaleString('fa-IR'));

/**
 * prices: low to high; index: the step shown first; base: the index of the provider's own suggested price (for the hint).
 * onChange(index, price) runs on every move.
 */
export function priceSteps({ prices, index = 0, base = 0, label = 'پیشنهاد قیمت', onChange = null }) {
  const last = prices.length - 1;
  let i = Math.min(last, Math.max(0, index));
  const range = h('input', { type: 'range', min: '0', max: String(last), step: '1', value: String(i), dir: 'ltr', class: 'psl__range', 'aria-label': label });
  const fill = h('span', { class: 'psl__fill', 'aria-hidden': 'true' });
  const dots = h('span', { class: 'psl__dots', 'aria-hidden': 'true' }, prices.map(() => h('i')));
  const hint = h('small', { class: 'psl__hint' });
  const el = h('div', { class: 'psl' },
    h('div', { class: 'psl__row' }, h('span', { class: 'psl__label', text: label }),
      h('span', { class: 'psl__track', dir: 'ltr' }, dots, fill, range)),
    hint);
  function show() {
    range.value = String(i);
    range.setAttribute('aria-valuetext', toman(prices[i]));
    // CSSOM, not a style attribute: the page's CSP (style-src 'self') refuses inline style attributes.
    if (fill.style) fill.style.width = `${last ? (i / last) * 100 : 0}%`;
    [...dots.children].forEach((d, k) => d.classList.toggle('is-on', k <= i));
    const d = prices[i] - prices[base];
    hint.textContent = d > 0 ? `${toman(d)} بیشتر؛ راننده زودتر پیدا می‌شود.` : d < 0 ? `${toman(-d)} کمتر؛ پیدا شدن راننده ممکن است طول بکشد.` : 'قیمت پایه';
  }
  range.addEventListener('input', () => { i = Number(range.value); show(); onChange?.(i, prices[i]); });
  show();
  return { el, get index() { return i; }, get price() { return prices[i]; }, set(n) { i = Math.min(last, Math.max(0, n)); show(); } };
}
