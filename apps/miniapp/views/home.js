// Jorin home: the three services first (big tiles), a row of quick shortcuts that are not
// already in the bottom bar, a swipeable banner row («کجا می‌روید؟» first), then «پیشنهاد حالا». Suggestions are built
// from the clock and, only if the user allows, their position. Product detail belongs behind its own service card.
import { homeLayout, isLive, TASKS } from '../services.js';
import { h, icon } from '../ui/dom.js';
import { serviceLogo } from '../ui/service-card.js';
import { resolveUserCoords } from '../logic.js';
import { nativeTrip } from '../store.js';
import { animateList, enter } from '../ui/libs.js';

const REFRESH_MS = 60_000;
const hhmmTehran = sec => new Date(sec * 1000).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tehran' });
const faNum = n => Number(n).toLocaleString('fa-IR');
const faDigits = v => String(v).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

// "Trip in progress" (HarmonyOS Live View pattern): the trip the user started, its next step and planned arrival.
// Times are the plan's estimates (metro timetable model, router durations), never live vehicle positions.
export function activeTripLines(trip, nowSec) {
  const toLeave = Math.round((trip.leaveEpoch - nowSec) / 60), toArrive = Math.round((trip.arriveEpoch - nowSec) / 60);
  const lines = [];
  if (toLeave > 0) lines.push(`حرکت از مبدأ: ساعت ${hhmmTehran(trip.leaveEpoch)} (${faNum(toLeave)} دقیقه دیگر)`);
  else if (toArrive > 0) lines.push('در راه هستید.');
  if (trip.ride) lines.push(`مترو خط ${faNum(trip.ride.line)}${trip.ride.toward ? ` به سمت ${trip.ride.toward}` : ''}: سوار شدن ساعت ${faDigits(trip.ride.departAt)} از ایستگاه ${trip.ride.from}، پیاده شدن ${trip.ride.to}`);
  lines.push(toArrive > 0 ? `رسیدن حدود ساعت ${hhmmTehran(trip.arriveEpoch)} (${faNum(toArrive)} دقیقه دیگر)` : `زمان رسیدن برنامه ریزی شده (${hhmmTehran(trip.arriveEpoch)}) گذشته است.`);
  return lines;
}
const INTENTS = [
  ['now', 'همین حالا', 'clock_fill'],
  ['coffee', 'کافه', 'cup_fill'],
  ['sweets', 'شیرینی', 'star_fill'],
  ['gift', 'گل و هدیه', 'gift_fill'],
  ['essentials', 'خرید روزمره', 'cart_mirroring'],
];

import { createAssistant } from '../ui/assistant.js';
export function createHomeView({ actions, api, store }) {
  const root = h('div', { class: 'view view--home' });
  const { primary } = homeLayout();
  let suggestions = { status: 'idle', cards: [], locationUsed: false, note: '' }, lastAt = 0, controller = null, locating = false, chosenIntent = 'now', lastPoint = null;

  // Standalone service art and short task labels. Keep the full description in the accessible name.
  const tile = service => h('button', {
    type: 'button', class: ['sv-tile', 'el-d', !isLive(service) && 'is-planned'], dataset: { service: service.id },
    'aria-label': `${service.title}، ${service.subtitle}${isLive(service) ? '' : '، به زودی'}`,
    onClick: () => actions.serviceAction(service),
  }, h('span', { class: 'sv-tile__art si' }, serviceLogo(service), !isLive(service) && h('span', { class: 'sv-tile__badge', text: 'به زودی' })),
  h('strong', { class: 'sv-tile__name', text: service.title }), h('small', { class: 'sv-tile__sub', text: service.hint }));
  // Direct actions. Saved and settings live in the bottom bar, so they are not repeated here.
  const quick = (label, ico, onClick) => h('button', { type: 'button', class: 'hm-quick el-d', onClick }, h('span', { class: 'hm-quick__ico si' }, icon(ico)), h('span', { class: 'hm-quick__label', text: label }));
  const sugHost = h('section', { class: 'sg-host', 'aria-label': 'پیشنهادهای حالا', 'aria-live': 'polite' });
  const liveHost = h('section', { class: 'lv-host', 'aria-label': 'سفر در جریان', 'aria-live': 'polite' });
  let liveTimer = null, livePhase = null;
  function drawLive() {
    const trip = store?.activeTrip?.();
    if (!trip) { liveHost.replaceChildren(); liveHost.hidden = true; if (livePhase) nativeTrip('end'); livePhase = null; return; }
    // When the trip moves from "before leaving" to "on the way", refresh the app notification's countdown target.
    // Ended from the app notification ("پایان سفر" there): end it here too.
    try { if (livePhase && globalThis.window?.BesrahNative?.tripActive?.() === false) { store.endActiveTrip?.(); drawLive(); return; } } catch { /* no bridge */ }
    const phase = Math.floor(Date.now() / 1000) < trip.leaveEpoch ? 'leave' : 'arrive';
    if (livePhase && livePhase !== phase) nativeTrip('start', trip);
    livePhase = phase;
    liveHost.hidden = false;
    liveHost.replaceChildren(h('div', { class: 'cm-card lv-card' },
      h('div', { class: 'lv-card__head' }, h('span', { class: 'lv-card__dot', 'aria-hidden': 'true' }), h('b', { text: 'سفر در جریان' }), h('span', { class: 'lv-card__title', text: trip.title })),
      h('ul', { class: 'lv-card__lines' }, activeTripLines(trip, Math.floor(Date.now() / 1000)).map(t => h('li', { text: t }))),
      h('p', { class: 'fd-note', text: 'زمان ها برآورد برنامهٔ سفرند، نه موقعیت زندهٔ قطار یا خودرو. این کارت فقط روی همین دستگاه است و خودش پایان می یابد.' }),
      h('div', { class: 'fd-actions' },
        trip.ride && typeof actions.openStation === 'function' ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => actions.openStation(trip.ride.from) }, `تابلوی ایستگاه ${trip.ride.from}`) : null,
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => { store.endActiveTrip?.(); drawLive(); } }, 'پایان سفر'))));
  }
  const art = h('img', { class: 'rt-card__art', src: 'assets/hero-brand.svg', alt: '', width: 480, height: 220 });

  async function load(point) {
    lastPoint = point;
    controller?.abort(); controller = new AbortController(); const mine = controller;
    suggestions = { ...suggestions, status: suggestions.cards.length ? 'ok' : 'loading' }; drawSuggestions();
    try {
      const data = await api.homeSuggestions(point, mine.signal, store?.prefs?.().foodPreferredVerticals ?? [], chosenIntent);
      if (mine !== controller) return;
      suggestions = { status: 'ok', cards: data.cards, locationUsed: data.locationUsed, note: data.note }; lastAt = Date.now();
    } catch (error) { if (mine !== controller || error?.kind === 'aborted') return; suggestions = { status: 'error', cards: [], locationUsed: false, note: '' }; }
    drawSuggestions();
  }
  async function withPosition() {
    if (locating) return; locating = true;
    try { const c = await resolveUserCoords(globalThis.window?.Telegram?.WebApp); await load({ lat: c.latitude, lon: c.longitude }); }
    catch { await load(null); }   // denied or unavailable: the clock-only suggestion stays
    locating = false;
  }
  function open(card) {
    if (card.cta.type === 'station') actions.openStation(card.cta.station);
    else actions.go('food', { ...(card.cta.q ? { q: card.cta.q } : {}), ...(card.cta.vertical ? { vertical: card.cta.vertical } : {}), ...(card.cta.sort === 'distance' ? { near: true } : {}) });
  }
  function cardEl(card) {
    const open_ = h('button', { type: 'button', class: ['sg-card', `sg-card--${card.kind}`], dataset: { id: card.id }, onClick: () => open(card) },
      h('span', { class: 'sg-card__ico' }, icon(card.kind === 'transit' ? 'tram_fill' : 'bag_fill')),
      h('span', { class: 'sg-card__body' }, h('b', { text: card.title }), h('span', { class: 'sg-card__why', text: card.why }), h('span', { class: 'sg-card__detail', text: card.detail })),
      icon('chevron_left'));
    // Without a store that can remember it (older callers), the card stays a plain button.
    if (typeof store?.dismissSuggestion !== 'function') return open_;
    return h('div', { class: 'sg-item' }, open_,
      h('button', { type: 'button', class: 'sg-dismiss', dataset: { dismiss: card.id }, 'aria-label': `این پیشنهاد به دردم نخورد: ${card.title}`,
        onClick: () => { store.dismissSuggestion(card.id); drawSuggestions(); } }, 'به دردم نخورد'));
  }
  const hiddenIds = () => new Set(store?.dismissedSuggestions?.() ?? []);
  function drawSuggestions() {
    const s = suggestions;
    if (s.status === 'error' || (s.status === 'idle')) { sugHost.replaceChildren(); sugHost.hidden = true; return; }
    sugHost.hidden = false;
    const gone = hiddenIds(), visible = s.cards.filter(c => !gone.has(c.id)), hidden = s.cards.length - visible.length;
    if (s.status === 'loading') { sugHost.replaceChildren(h('div', { class: 'cm-skel sg-skeleton', 'aria-busy': 'true' })); return; }
    sugHost.replaceChildren(...[
      h('div', { class: 'section-head' }, h('h2', { text: 'پیشنهاد حالا' })),
      h('div', { class: 'sg-intents', role: 'group', 'aria-label': 'موضوع پیشنهاد' },
        INTENTS.map(([id, label, ico]) => h('button', {
          type: 'button', class: 'sg-intent', 'aria-pressed': String(chosenIntent === id),
          onClick: () => { if (chosenIntent !== id) { chosenIntent = id; load(lastPoint); } },
        }, h('span', { class: 'sg-intent__ico' }, icon(ico)), h('span', { text: label })))),
      ...visible.map(cardEl),
      hidden > 0 ? h('div', { class: 'sg-hidden' },
        h('span', { text: visible.length ? `${hidden} پیشنهاد را پنهان کرده اید.` : 'پیشنهادهای این زمان را پنهان کرده اید؛ تا یک هفته دوباره نشان داده نمی شوند.' }),
        h('button', { type: 'button', class: 'sg-restore', onClick: () => { store.clearDismissed?.(); drawSuggestions(); } }, 'نمایش دوباره')) : null,
      !s.locationUsed ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'sg-locate'], onClick: withPosition }, 'ایستگاه نزدیک من را هم نشان بده') : null,
      s.note ? h('p', { class: ['fd-note', 'sg-note'], text: s.note }) : null,
    ].filter(Boolean));
  }

  // Banner row: swipe with the finger, the dots follow. «کجا می‌روید؟» comes first.
  const routeBanner = h('button', { type: 'button', class: ['rt-card', 'hm-banner'], 'aria-label': 'مقصد را انتخاب کنید؛ مبدأ موقعیت فعلی شماست', onClick: () => actions.go('trip', { focus: 'to' }) },
    art,
    h('span', { class: 'rt-card__title', text: 'کجا می‌روید؟' }),
    h('span', { class: 'rt-card__dest' }, h('span', { class: 'rt-field__ico' }, icon('flag_fill')), h('span', { text: 'مکان، نشانی یا ایستگاه مقصد' })),
    h('span', { class: 'rt-card__from' }, icon('location_north_up_right_circle_fill'), h('span', { text: 'از موقعیت فعلی شما' })));
  const promo = (kind, title, text, cta, ico, onClick) => h('button', { type: 'button', class: ['hm-banner', `hm-banner--${kind}`], onClick },
    h('span', { class: 'hm-banner__ico', 'aria-hidden': 'true' }, icon(ico)),
    h('span', { class: 'hm-banner__title', text: title }), h('span', { class: 'hm-banner__text', text }), h('span', { class: 'hm-banner__cta', text: cta }));
  const slides = [routeBanner,
    promo('food', 'غذا و کافهٔ نزدیک', 'منوها و قیمت‌های ثبت‌شده، مرتب به فاصله', 'دیدن منوها', 'fork_knife_fill', () => actions.go('food', { near: true })),
    promo('shop', 'مقایسهٔ قیمت پیش از خرید', 'قیمت فروشنده‌ها و شرایط اقساط اسنپ‌پی', 'مقایسهٔ کالاها', 'bag_fill', () => actions.go('shop'))];
  const track = h('div', { class: 'hm-banners__track', role: 'group', 'aria-label': 'معرفی سرویس ها' }, slides);
  const dots = h('div', { class: 'hm-banners__dots', 'aria-hidden': 'true' }, slides.map((_, k) => h('span', { class: 'hm-dot', dataset: { on: String(k === 0) } })));
  track.addEventListener('scroll', () => {
    const w = track.clientWidth || 1, k = Math.round(Math.abs(track.scrollLeft) / w);
    [...dots.children].forEach((d, i) => { d.dataset.on = String(i === k); });
  }, { passive: true });

  const assistant = createAssistant({ api, store, actions });
  const errands = h('div', { class: 'jr-errands', role: 'group', 'aria-label': 'ارسال و خرید روزانه' },
    TASKS.map(service => h('button', { type: 'button', class: 'el-d', dataset: { task: service.id }, onClick: () => actions.serviceAction(service) },
      icon(service.symbol, 'si'), h('span', {}, h('strong', { text: service.title }),
        h('small', { text: service.id === 'peyk' ? 'کرایهٔ ارسال بسته' : 'مقایسهٔ جمع خرید' })))));
  root.append(
    liveHost,
    h('section', { class: 'sv-panel', 'aria-label': 'سرویس های جورین' }, h('div', { class: 'sv-grid' }, primary.map(tile)), errands),
    h('section', { class: 'hm-quicks', 'aria-label': 'میان بُرها' },
      quick('مترو', 'tram_fill', () => actions.go('metro')),
      quick('اتوبوس', 'bus_fill', () => actions.go('bus')),
      quick('ایستگاه نزدیک', 'location_north_up_right_circle_fill', () => actions.heroAction({ id: 'locate' })),
      quick('بیشتر', 'square_grid_2x2', () => actions.go('services'))),
    h('section', { class: 'hm-banners' }, track, dots),
    assistant.el,
    sugHost);
  drawSuggestions();
  // Suggestions that come, go or move do so softly; the home blocks rise in one after the other the first time it shows.
  animateList(sugHost);
  let entered = false;

  // Inline the (same-origin, test-validated) artwork so its ids can be animated; the <img> stays as the fallback.
  fetch('assets/hero-brand.svg', { credentials: 'omit' }).then(r => r.ok ? r.text() : Promise.reject(new Error('art'))).then(text => {
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    if (svg.nodeName !== 'svg' || svg.querySelector('parsererror')) return;
    svg.querySelectorAll('title, desc').forEach(n => n.remove());
    ['role', 'aria-labelledby'].forEach(a => svg.removeAttribute(a));
    svg.setAttribute('class', 'rt-card__art'); svg.setAttribute('aria-hidden', 'true');
    art.replaceWith(document.importNode(svg, true));
  }).catch(() => { /* the static image remains */ });

  return {
    el: root,
    // Position is requested at load only if the user turned that on in Profile; otherwise the clock-only suggestion appears
    // and the position is asked for solely by tapping the button.
    onShow() {
      assistant.show();
      if (!entered) { entered = true; enter([...root.querySelectorAll?.('.sv-tile, .hm-quick, .hm-banners') ?? []]); }
      drawLive(); clearInterval(liveTimer); liveTimer = null;
      // Refresh only while a trip is running; never keep a timer alive for nothing (and never hold a test process open).
      if (store?.activeTrip?.()) { liveTimer = setInterval(() => { drawLive(); if (!store.activeTrip?.()) { clearInterval(liveTimer); liveTimer = null; } }, 30_000); liveTimer?.unref?.(); }
      if (suggestions.status === 'loading' || (Date.now() - lastAt < REFRESH_MS && suggestions.status === 'ok')) return;
      if (store?.suggestLocation?.()) withPosition(); else load(null);
    },
    onHide() { assistant.hide(); controller?.abort(); clearInterval(liveTimer); liveTimer = null; },
  };
}
