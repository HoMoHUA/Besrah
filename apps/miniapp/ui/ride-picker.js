// Ride choice as ride apps show it (owner 2026-12-08, from Tapsi's own screen): tabs «ماشین / موتور», one short row per
// service (mark, name, one line, price as «۱۰۲ هزار»), Snapp's and Tapsi's together and cheapest first. The chosen row gets
// a dark frame and, when the provider has one, its «پیشنهاد قیمت» slider; one wide button under the list requests it.
import { h } from './dom.js';
import { BRANDS } from './ride-brand.js';
import { priceSteps, shortToman } from './price-steps.js';

const fa = v => String(v).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const NAME = { snapp: 'اسنپ', tapsi: 'تپسی' };
const SNAPP_MOTO = new Set([7, 18]), SNAPP_SKIP = new Set([5, 31]);   // 5 box (parcels), 31 intercity
const TAPSI_SKIP = /INTER_?CITY/;

/** The rows of both providers, one shape: what is shown and what a request needs. */
export function rideRows({ snapp = null, tapsi = null } = {}) {
  const rows = [];
  for (const s of snapp?.services ?? []) {
    if (SNAPP_SKIP.has(s.id)) continue;
    const steps = s.flexi?.steps?.length > 1 ? s.flexi.steps : null;
    const prices = steps ? steps.map(p => p.priceToman) : Number.isInteger(s.priceToman) ? [s.priceToman] : [];
    const base = steps ? Math.max(0, steps.findIndex(p => p.step === s.flexi.defaultStep)) : 0;
    rows.push({
      provider: 'snapp', id: `snapp:${s.id}`, service: s, group: SNAPP_MOTO.has(s.id) ? 'moto' : 'car',
      name: /اسنپ/.test(s.name) ? s.name : `اسنپ ${s.name}`,
      sub: !s.enabled ? 'الان در دسترس نیست' : [Number.isInteger(s.etaMin) ? `رسیدن راننده ${fa(s.etaMin)} دقیقه` : null, s.surged ? 'افزایش قیمت' : null].filter(Boolean).join(' · ') || null,
      enabled: s.enabled && prices.length > 0, prices, base, stepOf: i => (steps ? steps[i].step : undefined),
    });
  }
  for (const s of tapsi?.services ?? []) {
    if (TAPSI_SKIP.test(s.key) || s.group === 'delivery') continue;
    const prices = s.stepPrices?.length ? s.stepPrices : Number.isInteger(s.priceToman) ? [s.priceToman] : [];
    rows.push({
      provider: 'tapsi', id: `tapsi:${s.key}`, service: s, group: s.group === 'moto' ? 'moto' : 'car',
      name: /تپسی/.test(s.name) ? s.name : `تپسی ${s.name}`,
      sub: !s.enabled ? (s.subtitle || 'الان در دسترس نیست') : s.subtitle ? fa(s.subtitle) : null,
      enabled: s.enabled && prices.length > 0, prices, base: Math.min(prices.length - 1, Math.max(0, s.defaultStep ?? 0)), stepOf: i => i,
    });
  }
  return rows.sort((a, b) => (b.enabled - a.enabled) || ((a.prices[a.base] ?? Infinity) - (b.prices[b.base] ?? Infinity)));
}

/**
 * state: kept by the caller across redraws ({ tab, id, index }).
 * can(provider): the request can be sent from Besrah (account linked); otherwise the button opens the provider's app.
 * onRequest(row, index), onOpenApp(provider), onTogether(), onLink(provider).
 */
export function createRidePicker({ snapp = null, tapsi = null, state = {}, can = () => false, onRequest, onOpenApp, onTogether = null, onLink = null, prefer = 'cheapest', boost = 0 }) {
  const all = rideRows({ snapp, tapsi });
  if (!all.length) return null;
  const tabs = ['car', 'moto'].filter(g => all.some(r => r.group === g));
  if (!tabs.includes(state.tab)) state.tab = tabs[0];
  const el = h('section', { class: 'rpk', 'aria-label': 'انتخاب سرویس' });
  const firstOk = list => list.find(r => r.enabled) ?? null;
  // The settings choose the first selection only (the list stays cheapest first): a preferred provider, and the price
  // offer one step above the base price.
  const firstPick = list => (prefer === 'snapp' || prefer === 'tapsi' ? list.find(r => r.enabled && r.provider === prefer) : null) ?? firstOk(list);
  const startAt = r => Math.min(r.prices.length - 1, r.base + (boost === 1 && r.prices.length > 1 ? 1 : 0));
  function draw() {
    const list = all.filter(r => r.group === state.tab);
    let sel = list.find(r => r.id === state.id && r.enabled) ?? firstPick(list);
    if (sel && sel.id !== state.id) { state.id = sel.id; state.index = startAt(sel); }
    if (sel && !(state.index >= 0 && state.index < sel.prices.length)) state.index = startAt(sel);
    const cheapest = firstOk(list);
    const priceEls = new Map();
    const rows = list.map(r => {
      const on = sel && r.id === sel.id;
      const price = h('b', { class: 'rpk__price', text: r.prices.length ? shortToman(r.prices[on ? state.index : r.base]) : '—' });
      priceEls.set(r.id, price);
      const row = h('li', { class: ['rpk__row', on && 'is-on', !r.enabled && 'is-off'] },
        h('button', { type: 'button', class: 'rpk__pick', disabled: r.enabled ? null : 'true', 'aria-pressed': String(Boolean(on)),
          onClick: () => { if (!r.enabled || on) return; state.id = r.id; state.index = startAt(r); draw(); } },
          h('img', { class: 'rpk__mark', src: BRANDS[r.provider].logo, alt: NAME[r.provider], width: 40, height: 40 }),
          h('span', { class: 'rpk__text' },
            h('span', { class: 'rpk__name' }, h('span', { text: r.name }), r === cheapest && list.filter(x => x.enabled).length > 1 ? h('em', { class: 'rpk__tag', text: 'ارزان‌ترین' }) : null),
            r.sub ? h('small', { class: 'rpk__sub', text: r.sub }) : null),
          price));
      if (on && r.prices.length > 1) {
        const sl = priceSteps({ prices: r.prices, index: state.index, base: r.base, onChange: i => { state.index = i; price.textContent = shortToman(r.prices[i]); drawCta(); } });
        row.append(h('div', { class: 'rpk__steps' }, sl.el));
      }
      return row;
    });
    const tabBar = tabs.length > 1 ? h('div', { class: 'rpk__tabs', role: 'tablist' }, tabs.map(g => h('button', { type: 'button', role: 'tab', class: 'rpk__tab', 'aria-selected': String(g === state.tab),
      onClick: () => { if (g !== state.tab) { state.tab = g; state.id = null; draw(); } } }, g === 'car' ? 'ماشین' : 'موتور'))) : null;
    // One click handler for the life of the button: it reads the row and the price step at the moment of the tap. (It was
    // added again on every price-step move, so one tap after moving the slider sent the request two or more times at once.)
    const cta = h('button', { type: 'button', class: ['rpk__cta', sel && `rpk__cta--${sel.provider}`],
      onClick: () => { if (!sel || cta.disabled) return; if (can(sel.provider)) onRequest?.(sel, state.index); else onOpenApp?.(sel.provider); } });
    const both = onTogether ? h('button', { type: 'button', class: 'rpk__both', 'aria-label': 'اسنپ و تپسی با هم', title: 'اسنپ و تپسی با هم', onClick: () => onTogether() },
      h('img', { src: BRANDS.snapp.logo, alt: '', width: 18, height: 18 }), h('img', { src: BRANDS.tapsi.logo, alt: '', width: 18, height: 18 }), h('span', { text: 'با هم' })) : null;
    const linkNote = h('p', { class: 'rpk__note' });
    function drawCta() {
      if (!sel) { cta.disabled = true; cta.textContent = 'سرویسی در دسترس نیست'; linkNote.hidden = true; return; }
      cta.disabled = false;
      const direct = can(sel.provider);
      cta.textContent = direct ? `درخواست ${sel.name}` : `ادامه در ${NAME[sel.provider]}`;
      linkNote.hidden = direct || !onLink;
      linkNote.replaceChildren(...(direct || !onLink ? [] : [h('span', { text: `برای درخواست از همین‌جا، ` }),
        h('button', { type: 'button', class: 'tp-link', onClick: () => onLink(sel.provider) }, `حساب ${NAME[sel.provider]} را وصل کنید`), h('span', { text: '.' })]));
    }
    drawCta();
    el.replaceChildren(...[tabBar, h('ul', { class: 'rpk__list' }, rows), linkNote, h('div', { class: 'rpk__bar' }, both, cta)].filter(Boolean));
  }
  draw();
  return { el, redraw: draw };
}
