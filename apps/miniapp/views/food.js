// Jorin Food: real food search over the stored vendor/menu snapshot, with vendor menus and a hand-off to the platform.
// Location is only ever read after an explicit tap, rounded to ~100 m and sent only to this app's own server to sort one search.
import { openVendor } from '../ui/vendor-open.js';
import { h, backButton, backLink } from '../ui/dom.js';
import { placeRow } from '../ui/places.js';
import { canOpenLocationSettings, locationAdvice, normalize, openLocationSettings, resolveUserCoords } from '../logic.js';
import { fa } from '../format.js';

const BUDGETS = [null, 100000, 150000, 250000, 400000];
const SORTS = [['relevance', 'مرتبط ترین'], ['price', 'ارزان ترین قلم'], ['distance', 'نزدیک ترین'], ['rating', 'امتیاز']];
const QUICK = ['چلو کباب', 'پیتزا', 'برگر', 'قیمه', 'قهوه', 'کیک', 'دسته گل', 'صبحانه'];
const VERTICALS = [
  ['all','همهٔ دسته‌ها'],['meals','غذا'],['restaurant','رستوران'],['fast_food','فست‌فود'],
  ['cafe','کافه'],['sweets','شیرینی و دسر'],['bakery','نانوایی'],
  ['flowers','گل و هدیه'],['grocery','سوپرمارکت'],['produce','میوه و سبزی'],
  ['protein','پروتئین'],['nuts','آجیل و خشکبار'],['other','سایر']
];
const PROVIDERS = { snappfood: 'اسنپ فود', tapsifood: 'تپسی فود' };
const WEEK_DAYS = ['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه'];
const MEALS = [['breakfast','صبحانه'],['lunch','ناهار'],['snack','میان‌وعده'],['dinner','شام']];
const PLAN_VERTICALS = [['restaurant','غذای ایرانی'],['fast_food','فست‌فود'],
  ['cafe','کافه'],['sweets','شیرینی'],['bakery','نانوایی'],['grocery','مواد اولیه']];
const DEBOUNCE_MS = 350;

export const toman = value => `${Number(value).toLocaleString('fa-IR')} تومان`;
export const dayLabel = iso => {
  const ms = Date.parse(iso ?? '');
  return Number.isFinite(ms) ? new Date(ms).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long' }) : 'نامشخص';
};
export const distanceLabel = meters => (meters < 1000 ? `${fa(Math.max(50, Math.round(meters / 50) * 50))} متر` : `${fa((meters / 1000).toFixed(1).replace('.', '٫'))} کیلومتر`);
const round3 = n => Math.round(n * 1000) / 1000;

// The vendor opens in the provider's own app (people are logged in there); the website only after a confirmation that a
// new login may be needed there (owner 2026-12-08). See ui/vendor-open.js.
function openPlatformVendor(provider, webUrl, sheet) {
  if (typeof window === 'undefined') return;
  openVendor(provider, webUrl, { sheet });
}

export function freshMenu(iso, now = Date.now()) {
  const age = now - Date.parse(iso ?? '');
  return age >= 0 && age < 48 * 3600000;
}

// Compare only identical titles and variants, never unknown prices or two rows of one shop.
export function compareMenus(rows, now = Date.now()) {
  const groups = new Map();
  for (const { item, vendor, listing } of rows) {
    const price = item.finalPriceToman;
    if (!freshMenu(vendor.capturedAt, now) || item.priceState !== 'known' || !Number.isSafeInteger(price) || price <= 0) continue;
    if (!vendor.vertical || !listing?.comparisonKey || !(Date.parse(listing.validUntil) > now)) continue;
    const key = JSON.stringify([vendor.vertical, listing.comparisonKey, normalize(item.name), normalize(item.variation ?? '')]);
    if (!groups.has(key)) groups.set(key, new Map());
    const shops = groups.get(key);
    if (!shops.has(vendor.id) || price < shops.get(vendor.id).price) shops.set(vendor.id, { item, vendor, price });
  }
  return [...groups.values()].filter(g => g.size > 1).map(g => [...g.values()].sort((a,b) => a.price - b.price));
}

function priceLine(item) {
  if (item.priceState === 'unknown') return h('span', { class: 'fd-price fd-price--unknown', text: 'قیمت نامشخص' });
  return h('span', { class: 'fd-price' },
    item.discounted ? h('s', { class: 'fd-price__old', text: toman(item.priceToman) }) : null,
    h('b', { text: toman(item.finalPriceToman) }));
}

import { createAssistant } from '../ui/assistant.js';
export function createFoodView(ctx) {
  const { actions, api, store } = ctx;
  const S = { view: 'items', items: [], fromProfile: false, fromVerticalProfile: false, vertical: 'all', decision: null, q: '', source: 'all', budget: null, sort: 'relevance', near: null, nearState: 'idle', status: 'idle', vendors: [], total: 0, notes: [], snapshot: null, offset: 0, detail: null, planOpen: false, planDay: 0, planSlot: 'lunch', planVertical: 'restaurant' };
  let timer = 0, controller = null, locationGeneration = 0;
  // History gets opaque ids only. Queries, coordinates and menu data stay in this document.
  const steps = new Map();
  let serial = 0, token = null, editing = false, vendorRequest = null;
  const snapshot = () => ({ ...S, detail: S.detail && { ...S.detail } });
  function remember() {
    if (!token) return;
    steps.set(token, { state: snapshot(), scroll: globalThis.scrollY ?? 0 });
    if (steps.size > 40) steps.delete(steps.keys().next().value);
  }
  function step(replace = false) {
    if (!actions.pushView) return;
    const previous = steps.get(token);
    if (previous) previous.scroll = globalThis.scrollY ?? 0;
    if (!token || !replace) {
      const first = !token;
      token = 'food-' + (++serial);
      if (first) actions.markView?.('food', token);
      else actions.pushView('food', token);
    }
    remember();
  }
  function applyViewToken(id) {
    const saved = steps.get(id);
    clearTimeout(timer); timer = 0; locationGeneration++;
    controller?.abort(); controller = null;
    vendorRequest?.abort(); vendorRequest = null;
    editing = false;
    if (!saved) { token = null; S.detail = null; run(true); return; }
    token = id;
    Object.assign(S, saved.state, { detail: saved.state.detail && { ...saved.state.detail } });
    input.value = S.q;
    if (S.detail?.status === 'loading') openVendor(S.detail.id, true);
    else if (!S.detail && ['loading', 'more', 'idle'].includes(S.status)) run(true, true);
    else draw();
    globalThis.scrollTo?.(0, saved.scroll);
  }
  const statusMemo = new Map();
  const el = h('div', { class: 'view view--food', dataset: { view: 'food' } });
  const body = h('div', { class: 'fd-body' });
  const input = h('input', { class: 'fd-input', type: 'search', inputmode: 'search', enterkeyhint: 'search', autocomplete: 'off', placeholder: 'چه می خواهید؟ مثلاً چلو کباب', 'aria-label': 'جست وجوی غذا', maxlength: '60' });
  input.addEventListener('input', () => {
    S.q = input.value;
    // An explicit free-text query is stronger than a default preferred vertical.
    // Keep the user's manually chosen vertical filter untouched.
    if (S.fromVerticalProfile && S.q.trim()) { S.vertical = 'all'; S.fromVerticalProfile = false; }
    schedule();
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { run(true, false, true); editing = false; } });

  const params = (offset = 0) => ({
    q: S.q.trim() || undefined, source: S.source === 'all' ? undefined : S.source, vertical: S.vertical === 'all' ? undefined : S.vertical, maxPrice: S.budget ?? undefined,
    sort: itemView() ? sortNow() : S.sort === 'distance' && !S.near ? undefined : S.sort === 'relevance' ? undefined : S.sort,
    lat: S.near ? round3(S.near.lat) : undefined, lon: S.near ? round3(S.near.lon) : undefined, limit: itemView() ? 20 : 10, offset: offset || undefined,
    // «cheapest near me»: with a position, the cheapest dishes are those within delivery reach, not 14 km across the city
    // (2026-12-08 user pass). Sorted by distance the list needs no limit.
    radiusKm: nearbyCap() ?? undefined,
    view: itemView() ? 'items' : undefined,
  });
  const NEAR_KM = 5;
  const nearbyCap = () => (itemView() && S.near && sortNow() === 'price' ? NEAR_KM : null);
  // Dishes across all menus (cheapest first) need a dish to look for; with an empty box the list is by vendor.
  const itemView = () => S.view === 'items' && Boolean(S.q.trim());
  // the item view has two orders only: cheapest first, or nearest first once the position is known
  const sortNow = () => (itemView() ? (S.sort === 'distance' && S.near ? 'distance' : 'price') : S.sort);

  function schedule() { clearTimeout(timer); timer = setTimeout(() => run(true, false, true), DEBOUNCE_MS); }

  async function run(reset, restoring = false, typing = false) {
    if (reset && !restoring) {
      const old = steps.get(token)?.state;
      const changed = !old || old.detail || ['q', 'vertical', 'source', 'view', 'budget', 'sort'].some(k => old[k] !== S[k]);
      if (changed) step(typing && editing);
      editing = typing;
    }
    clearTimeout(timer); timer = 0;
    controller?.abort(); controller = new AbortController();
    const mine = controller, offset = reset ? 0 : S.offset;
    if (reset) { S.status = 'loading'; S.vendors = []; } else S.status = 'more';
    draw();
    try {
      const query = params(offset);
      const data = await api.foodSearch(query, mine.signal);
      if (mine !== controller) return;
      if (query.view === 'items') {
        if (!reset && (S.snapshotVersion ?? null) !== (data.snapshotVersion ?? null)) {
          S.items = []; S.offset = 0;
          return run(true, true);
        }
        S.snapshotVersion = data.snapshotVersion ?? null;
        S.items = reset ? data.items : S.items.concat(data.items);
        S.vendors = []; S.decision = null;
        S.total = data.total; S.notes = data.notes ?? []; S.snapshot = data.snapshot; S.offset = offset + data.items.length; S.status = 'ok';
        draw(); return;
      }
      S.items = [];
      S.vendors = reset ? data.vendors : S.vendors.concat(data.vendors);
      S.decision = reset ? data.decision ?? null : null; // Core scopes price comparisons to one returned page, not all pages.
      S.total = data.total; S.notes = data.notes ?? []; S.snapshot = data.snapshot; S.offset = offset + data.vendors.length; S.status = 'ok';
    } catch (error) {
      if (mine !== controller || error?.name === 'AbortError') return;
      S.status = error?.status === 503 ? 'unavailable' : 'error';
    }
    draw();
  }

  async function locate() {
    if (S.nearState === 'locating') return;
    const generation = ++locationGeneration;
    S.nearState = 'locating'; draw();
    try {
      const c = await resolveUserCoords(globalThis.window?.Telegram?.WebApp);
      if (generation !== locationGeneration) return;
      S.near = { lat: c.latitude, lon: c.longitude }; S.nearState = 'ok'; S.place = null; S.sort = S.sort === 'relevance' && !S.q.trim() ? 'distance' : S.sort;
    } catch (error) { if (generation !== locationGeneration) return; S.near = null; S.nearState = ['denied', 'timeout'].includes(error?.kind) ? error.kind : 'unavailable'; if (S.nearState === 'denied') S.denials = (S.denials ?? 0) + 1; if (S.sort === 'distance') S.sort = 'relevance'; }
    run(true);
  }

  // A saved address (خانه، محل کار…) as «where I am»: no position is read; its point sorts this one search.
  function usePlace(p, { rerun = true } = {}) {
    locationGeneration++;
    S.place = { id: p.id ?? null, title: p.title };
    S.near = { lat: p.lat, lon: p.lon }; S.nearState = 'ok';
    if (S.sort === 'relevance' && !S.q.trim()) S.sort = 'distance';
    if (rerun) run(true);
  }

  async function openVendor(id, retry = false) {
    clearTimeout(timer); timer = 0; locationGeneration++; editing = false;
    if (S.nearState === 'locating') S.nearState = 'idle';
    vendorRequest?.abort();
    const mine = vendorRequest = new AbortController();
    if (!retry) remember();
    S.detail = { id, status: 'loading', data: null, filter: '', sort: 'menu', category: null, limit: 80 };
    if (!retry) step();
    draw(); globalThis.scrollTo?.(0, 0);
    try {
      const data = await api.foodVendor(id, S.near ? { lat: round3(S.near.lat), lon: round3(S.near.lon) } : {}, mine.signal);
      if (mine !== vendorRequest) return;
      Object.assign(S.detail, { status: 'ok', data });
    } catch { if (mine !== vendorRequest) return; S.detail.status = 'error'; }
    draw();
  }

  function snapshotNote() {
    if (!S.snapshot?.capturedTo) return null;
    return h('p', { class: ['fd-snapshot', S.snapshot.stale && 'is-stale'], text: `آخرین ثبت قیمت و منو: ${dayLabel(S.snapshot.capturedTo)}${S.snapshot.stale ? ' · قدیمی' : ''}. این قیمت ها لحظه ای نیستند.` });
  }

  function chip(label, pressed, onClick, extra = '') {
    return h('button', { type: 'button', class: ['cm-chip', 'fd-chip', extra], 'aria-pressed': String(pressed), onClick }, label);
  }

  // The weekly routine lives on its own page (آدرس‌ها و برنامهٔ هفتگی): places, days, meals and preferred dishes. Here only
  // a door to it, with what is planned for today when there is something.
  function weeklyPlan() {
    if (typeof store?.routine !== 'function') return null;
    const r = store.routine(), places = store.places?.() ?? [], day = (new Date().getDay() + 1) % 7;
    const today = r.blocks.filter(b => b.days.includes(day)).map(b => {
      const p = places.find(x => x.id === b.placeId);
      return p ? `${b.meals.map(m => ({ breakfast: 'صبحانه', lunch: 'ناهار', dinner: 'شام' })[m]).join(' و ')} در «${p.title}»` : null;
    }).filter(Boolean);
    return h('section', { class: 'cm-card fd-week-plan', 'aria-label': 'برنامهٔ هفتگی غذا' },
      h('p', { class: 'fd-note', text: today.length ? `امروز: ${today.join('؛ ')}` : r.blocks.length ? 'امروز در برنامهٔ هفتگی شما وعده‌ای نیست.' : 'بگویید کدام روزها کجا هستید و چه غذاهایی را ترجیح می‌دهید تا جورین سر وقت بپرسد.' }),
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => actions.go('places') }, 'برنامهٔ هفتگی من'));
  }

  function controls() {
    return h('div', { class: 'fd-controls' },
      placeRow({ store, current: S.place?.id ?? (S.near && S.nearState === 'ok' ? 'gps' : null), onPlace: p => usePlace(p), onGps: locate, gpsLabel: S.near && !S.place ? 'به روزرسانی موقعیت من' : 'نزدیک من',
        busy: S.nearState === 'locating', onManage: typeof store?.places === 'function' ? () => actions.go('places') : null, label: 'غذا برای کجا؟' }),
      S.alts?.length > 1 ? h('div', { class: 'fd-row', role: 'group', 'aria-label': 'ترجیح‌های شما' },
        S.alts.map(a => chip(a, S.q.trim() === a, () => { S.q = a; input.value = a; S.view = 'items'; run(true); }))) : null,
      h('div', { class: 'fd-row fd-verticals', role: 'group', 'aria-label': 'نوع فروشگاه' },
        VERTICALS.map(([id, label]) => chip(label, S.vertical === id, () => {
          S.vertical = id; S.fromVerticalProfile = false; run(true);
        }))),
      S.fromVerticalProfile ? h('p', { class: 'fd-note', text: 'این دسته را خودتان در پروفایل به‌عنوان علاقه انتخاب کرده‌اید. همهٔ دسته‌ها همچنان قابل مشاهده‌اند.' }) : null,
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'پلتفرم' },
        [['all', 'همه'], ['snappfood', 'اسنپ فود'], ['tapsifood', 'تپسی فود']].map(([k, label]) => chip(label, S.source === k, () => { S.source = k; run(true); }))),
      S.fromProfile && S.budget !== null ? h('p', { class: 'fd-note', text: 'این سقف را خودتان در پروفایل گذاشته اید؛ همین جا می توانید عوضش کنید.' }) : null,
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'سقف قیمت هر قلم' },
        (BUDGETS.includes(S.budget) ? BUDGETS : [...BUDGETS, S.budget]).map(b => chip(b === null ? 'بدون سقف' : `تا ${fa((b / 1000).toLocaleString('en-US'))} هزار`, S.budget === b, () => { S.budget = b; S.fromProfile = false; run(true); }))),
      S.q.trim() ? h('div', { class: 'fd-row', role: 'group', 'aria-label': 'نمایش نتیجه' },
        chip('غذاها، ارزان‌ترین اول', S.view === 'items', () => { S.view = 'items'; if (S.sort === 'relevance' || S.sort === 'rating') S.sort = 'price'; run(true); }),
        chip('فروشگاه‌ها', S.view === 'vendors', () => { S.view = 'vendors'; run(true); })) : null,
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'مرتب سازی' },
        SORTS.filter(([k]) => (k !== 'distance' || S.near) && (!itemView() || k === 'price' || k === 'distance')).map(([k, label]) => chip(label, sortNow() === k, () => { S.sort = k; run(true); }))),
      ['denied', 'timeout', 'unavailable'].includes(S.nearState) ? h('p', { class: 'fd-note', role: 'status', text: `${locationAdvice(S.nearState, { repeated: (S.denials ?? 0) > 1, inTelegram: Boolean(globalThis.window?.Telegram?.WebApp?.initData) })} جست وجو بدون فاصله ادامه دارد.` }) : null,
      S.nearState === 'denied' && (S.denials ?? 0) > 1 && canOpenLocationSettings(globalThis.window?.Telegram?.WebApp)
        ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => openLocationSettings(globalThis.window?.Telegram?.WebApp) }, 'باز کردن تنظیمات موقعیت') : null,
      S.nearState === 'ok' && S.place ? h('p', { class: 'fd-note', text: `فاصله‌ها از «${S.place.title}» حساب می‌شود؛ این آدرس فقط روی همین گوشی ذخیره است.` }) : null,
      S.nearState === 'ok' && !S.place ? h('p', { class: 'fd-note', text: 'موقعیت شما فقط برای مرتب سازی همین جست وجو به سرور جورین فرستاده می شود (با دقت حدود ۱۰۰ متر) و ذخیره نمی شود.' }) : null,
      h('div', { class: 'fd-quick', role: 'group', 'aria-label': 'پیشنهاد جست وجو' }, QUICK.map(q => h('button', { type: 'button', class: 'fd-quick__item', onClick: () => { S.q = q; input.value = q; if (S.fromVerticalProfile) { S.vertical = 'all'; S.fromVerticalProfile = false; } run(true); } }, q))),
      weeklyPlan());
  }

  // Provider pictures (2026-11 rescan): Core passes them only from the providers' own image hosts. Lazy, no referrer,
  // fixed size so a slow picture never moves the text; a broken one simply disappears.
  const picture = (src, cls, size) => (typeof src === 'string' && /^https:\/\/(cdn\.snappfood\.ir|cdn\.tapsi\.food)\//.test(src)
    ? h('img', { class: cls, src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', width: size, height: size, onError: e => e?.target?.remove?.() }) : null);
  const thumb = src => picture(src, 'fd-thumb', 44);
  const logoImg = (src, extra) => picture(src, ['fd-logo', extra].filter(Boolean).join(' '), extra ? 56 : 40);

  function vendorCard(v) {
    const open = v.openSnapshot;
    const openText = open.value === 'unknown' ? 'وضعیت باز بودن نامشخص' : `${open.value === 'open' ? 'باز' : 'بسته'} در زمان ثبت (${dayLabel(open.capturedAt)})`;
    return h('article', { class: 'fd-card cm-card', dataset: { id: v.id } },
      h('header', { class: 'fd-card__head' },
        logoImg(v.logo),
        h('div', { class: 'fd-card__title' }, h('h3', { text: v.name + (v.branch ? ` · ${v.branch}` : '') }), h('p', { class: 'fd-card__sub', text: v.verticalLabel ? `${v.verticalLabel} · ${v.category || 'نوع ثبت‌شده نامعلوم'}` : v.category })),
        h('span', { class: 'cm-badge', text: PROVIDERS[v.provider] })),
      h('p', { class: 'fd-card__meta' },
        v.rating ? h('span', { text: `امتیاز ${fa(Math.round(v.rating * 10) / 10)}` }) : null,
        v.distanceM != null ? h('span', { text: distanceLabel(v.distanceM) }) : null,
        h('span', { text: v.minOrderState === 'known' ? `حداقل سفارش ${toman(v.minOrderToman)}` : 'حداقل سفارش نامشخص' })),
      S.decision?.byVendor?.[v.id]?.label ? h('p', { class: 'fd-note', text: S.decision.byVendor[v.id].label + '؛ فقط قیمت قلم، بدون هزینه ارسال.' }) : null,
      h('p', { class: ['fd-card__open', `is-${open.value}`], text: openText }),
      v.matched.length ? h('ul', { class: 'fd-items' }, v.matched.map(it => h('li', { class: ['fd-item', it.image && 'fd-item--pic'] }, thumb(it.image), h('span', { class: 'fd-item__name', text: it.name + (it.variation && it.variation !== it.name ? ` · ${it.variation}` : '') }), priceLine(it)))) : h('p', { class: 'fd-card__sub', text: 'منو در دادهٔ ثبت شده خالی است.' }),
      v.matchedCount > v.matched.length ? h('p', { class: 'fd-card__sub', text: `و ${fa(v.matchedCount - v.matched.length)} قلم دیگر در منو` }) : null,
      h('div', { class: 'fd-actions' },
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => openVendor(v.id) }, v.vertical && !['restaurant','fast_food','cafe'].includes(v.vertical) ? 'محصولات و جزئیات' : 'منو و جزئیات'),
        store?.toggleSavedChoice ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'],
          'aria-pressed': String(Boolean(store?.isSavedChoice?.('food',v.id))),
          onClick: () => { store.toggleSavedChoice('food', {id:v.id,title:v.name,vertical:v.vertical}); draw(); } },
          store?.isSavedChoice?.('food',v.id) ? 'حذف از ذخیره‌ها' : 'ذخیره فروشگاه') : null,
        h('button', { type: 'button', class: ['cm-btn'], onClick: () => openPlatformVendor(v.provider, v.orderUrl, ctx.sheet) }, `${v.vertical && !['restaurant','fast_food','cafe'].includes(v.vertical) ? 'مشاهدهٔ محصولات در' : 'سفارش در'} ${PROVIDERS[v.provider]}`)));
  }

  function results() {
    if (S.status === 'loading') return h('div', { class: 'fd-skeleton', 'aria-busy': 'true', 'aria-label': 'در حال جست وجو' }, [0, 1, 2].map(() => h('div', { class: 'cm-skel fd-skeleton__card' })));
    if (S.status === 'error') return h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'جست وجو انجام نشد؛ اتصال را بررسی کنید.' }), h('button', { type: 'button', class: 'cm-btn', onClick: () => run(true) }, 'تلاش دوباره'));
    if (S.status === 'unavailable') return h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'فهرست غذا اکنون در دسترس نیست.' }), h('button', { type: 'button', class: 'cm-btn', onClick: () => run(true) }, 'تلاش دوباره'));
    if (itemView()) return itemResults();
    if (!S.vendors.length) {
      return h('div', { class: 'empty-state' }, h('p', { text: S.q.trim() || S.budget ? 'نتیجه ای پیدا نشد. عبارت دیگری بنویسید یا سقف قیمت را بالاتر ببرید.' : 'فعلاً مورد قابل نمایشی در دادهٔ ثبت شده نیست.' }),
        S.notes.length ? h('p', { class: 'fd-note', text: S.notes.at(-1) }) : null);
    }
    return h('div', { class: 'fd-results' },
      h('p', { class: 'fd-count', role: 'status', text: `${fa(S.total)} فروشگاه${S.q.trim() ? ` برای «${S.q.trim()}»` : ''}` }),
      S.decision ? h('p', { class: 'fd-note', text: 'مقایسه هوشمند، در صورت وجود قیمت تازه و قلم‌های هم‌نام، فقط میان گزینه‌های همین صفحه است. قیمت سفارش نهایی نامعلوم است.' }) : null,
      snapshotNote(),
      ...S.vendors.map(vendorCard),
      S.offset > 400 && S.vendors.length < S.total ? h("p", { class: "fd-note", text: "برای دیدن نتایج دقیق‌تر، جست‌وجو را محدود کنید." }) : S.vendors.length < S.total ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'fd-more'], disabled: S.status === 'more' ? 'true' : null, onClick: () => run(false) }, S.status === 'more' ? 'در حال دریافت…' : 'نمایش بیشتر') : null,
      h('ul', { class: 'fd-notes' }, S.notes.map(t => h('li', { text: t }))));
  }

  // One dish and the vendor that sells it (item view).
  function itemCard({ item, vendor: v }) {
    return h('article', { class: 'fd-dish cm-card', dataset: { id: v.id } },
      thumb(item.image) ?? h('span', { class: 'fd-thumb fd-thumb--empty', 'aria-hidden': 'true' }),
      h('div', { class: 'fd-dish__body' },
        h('h3', { class: 'fd-dish__name', text: item.name + (item.variation && item.variation !== item.name ? ` · ${item.variation}` : '') }),
        h('p', { class: 'fd-dish__vendor' }, h('span', { text: v.name + (v.branch ? ` · ${v.branch}` : '') }), h('span', { class: 'cm-badge', text: PROVIDERS[v.provider] })),
        h('p', { class: 'fd-card__meta' }, priceLine(item), v.distanceM != null ? h('span', { text: distanceLabel(v.distanceM) }) : null, v.rating ? h('span', { text: `امتیاز ${fa(Math.round(v.rating * 10) / 10)}` }) : null),
        h('p', { class: ['fd-snapshot', !freshMenu(v.capturedAt) && 'is-stale'],
          text: 'ثبت منو · ' + dayLabel(v.capturedAt) + (freshMenu(v.capturedAt) ? '' : ' · تازگی قیمت تأیید نشده') }),
        h('div', { class: 'fd-actions fd-dish__actions' },
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => openVendor(v.id) }, 'منوی کامل'),
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--sm'], onClick: () => openPlatformVendor(v.provider, v.orderUrl, ctx.sheet) }, `سفارش در ${PROVIDERS[v.provider]}`))));
  }

  function itemResults() {
    if (!S.items.length) return h('div', { class: 'empty-state' }, h('p', { text: 'این غذا با قیمت معلوم در منوها پیدا نشد. عبارت دیگری بنویسید یا سقف قیمت را بالاتر ببرید.' }),
      S.notes.length ? h('p', { class: 'fd-note', text: S.notes.at(-1) }) : null);
    return h('div', { class: 'fd-results' },
      h('p', { class: 'fd-count', role: 'status', text: `${fa(S.total)} قلم «${S.q.trim()}» در منوها، ${S.sort === 'distance' && S.near ? 'نزدیک‌ترین' : 'ارزان‌ترین'} اول${nearbyCap() ? `، تا ${fa(NEAR_KM)} کیلومتری` : ''}` }),
      snapshotNote(),
      ...compareMenus(S.items).slice(0, 3).map(group => {
        const { item, price } = group[0];
        return h('details', { class: 'cm-card spay-acct__history' },
          h('summary', { text: 'مقایسهٔ ' + item.name + (item.variation && item.variation !== item.name ? ' · ' + item.variation : '') + ' · اختلاف ' + toman(group.at(-1).price - price) }),
          h('p', { class: 'fd-note', text: 'اقلام هم‌نامِ نتایج بارگذاری‌شده در ۴۸ ساعت اخیر، بدون هزینهٔ ارسال. حجم و مواد را در منو بررسی کنید.' }),
          group.map(({vendor, price}) => h('button', { type: 'button', class: 'cm-btn cm-btn--ghost cm-btn--sm',
            text: vendor.name + ' · ' + PROVIDERS[vendor.provider] + ' · ' + toman(price), onClick: () => openVendor(vendor.id) })));
      }),
      ...S.items.map(itemCard),
      S.offset > 400 && S.items.length < S.total ? h("p", { class: "fd-note", text: "برای دیدن نتایج دقیق‌تر، نام غذا یا فیلترها را تغییر دهید." }) : S.items.length < S.total ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'fd-more'], disabled: S.status === 'more' ? 'true' : null, onClick: () => run(false) }, S.status === 'more' ? 'در حال دریافت…' : 'نمایش بیشتر') : null,
      h('ul', { class: 'fd-notes' }, S.notes.map(t => h('li', { text: t }))));
  }

  let advisor, advisorId;
  function closeAdvisor() {
    advisor?.hide();
    advisor = advisorId = null;
  }
  function menuAdvisor(v) {
    if (v.id !== advisorId) {
      closeAdvisor();
      advisor = createAssistant({ api, store, actions, vendorId: v.id });
      advisorId = v.id;
      advisor.show();
    }
    return advisor.el;
  }

  function statusPanel(v) {
    if (v.provider !== 'tapsifood') return h('p', { class: 'fd-note', text: 'بررسی زندهٔ وضعیت برای اسنپ فود در دسترس نیست؛ وضعیت را در برنامهٔ سفارش ببینید.' });
    const panel = h('div', { class: 'food-card__status', 'aria-live': 'polite' });
    const draw1 = () => {
      const item = statusMemo.get(v.orderCode);
      const fresh = item?.observedAt && Date.parse(item.observedAt) <= Date.now() && Date.now() - Date.parse(item.observedAt) < 60_000;
      const labels = { open: 'باز', closed: 'بسته', out_of_coverage: 'خارج از محدودهٔ پوشش', unknown: 'نامشخص' };
      panel.replaceChildren(
        h('p', null, `وضعیت ثبت‌شدهٔ این فروشگاه: ${fresh ? labels[item.status] : 'نامشخص'}`),
        h('p', null, 'این وضعیت برای موقعیت شما یا امکان ارسال به شما نیست.'),
        h('button', { type: 'button', class: 'cm-btn cm-btn--ghost cm-btn--sm', disabled: item?.loading ? 'true' : null, onClick: async () => {
          statusMemo.set(v.orderCode, { loading: true }); draw1();
          let result; try { result = await api.foodStatus(v.orderCode); } catch { result = { status: 'unknown', observedAt: null }; }
          statusMemo.set(v.orderCode, result); draw1();
        } }, item?.loading ? 'در حال بررسی…' : 'بررسی وضعیت'));
    };
    draw1();
    return panel;
  }

  function detailView() {
    const d = S.detail;
    const back = backLink(d.category || d.filter || d.sort !== 'menu' ? 'بازگشت به مرحلهٔ قبل' : 'بازگشت به نتایج', () => {
      if (actions.viewToken?.() === token && token) return actions.back();
      vendorRequest?.abort(); vendorRequest = null; S.detail = null; draw();
    });
    if (d.status === 'loading') return h('div', { class: 'fd-detail' }, back, h('div', { class: 'cm-skel fd-skeleton__card' }));
    if (d.status === 'error') return h('div', { class: 'fd-detail' }, back, h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'منوی این فروشگاه دریافت نشد.' }), h('button', { type: 'button', class: 'cm-btn', onClick: () => openVendor(d.id, true) }, 'تلاش دوباره')));
    const v = d.data;
    const words = d.filter.split(/[\s،,؛/]+/).map(normalize).filter(Boolean);
    const change = patch => {
      Object.assign(d, patch, { limit: 80 });
      step(); draw();
    };
    // Every typed word must appear (Arabic/Persian letters, ZWNJ and digits folded) in the item's name, variation or menu group.
    const hit = (it, cat) => { const t = normalize(`${it.name} ${it.variation ?? ''} ${cat}`); return words.every(w => t.includes(w)); };
    const price = it => (it.priceState === 'unknown' ? null : it.finalPriceToman ?? it.priceToman ?? null);
    const sorted = d.sort && d.sort !== 'menu';
    let groups = v.menu.filter(g => !d.category || d.category === g.category).map(g => ({ category: g.category, items: words.length ? g.items.filter(i => hit(i, g.category)) : g.items })).filter(g => g.items.length);
    if (sorted) {
      // one list across the whole menu, by price; an item without a known price goes last
      const all = groups.flatMap(g => g.items.map(it => ({ ...it, category: it.category ?? g.category })));
      all.sort((a, b) => { const x = price(a), y = price(b); if (x === null) return y === null ? 0 : 1; if (y === null) return -1; return d.sort === 'cheap' ? x - y : y - x; });
      groups = all.length ? [{ category: d.sort === 'cheap' ? 'ارزان‌ترین اول' : 'گران‌ترین اول', items: all }] : [];
    }
    const filter = h('input', { class: 'fd-input', type: 'search', placeholder: 'جست وجو در منوی این فروشگاه', 'aria-label': 'جست وجو در منو', value: d.filter });
    filter.addEventListener('input', () => {
      const start = filter.selectionStart ?? filter.value.length;
      const end = filter.selectionEnd ?? start;
      const replacing = Boolean(d.filter);
      d.filter = filter.value; d.limit = 80;
      step(replacing); draw();
      const next = body.querySelector?.('.fd-detail .fd-input');
      next?.focus?.({ preventScroll: true }); next?.setSelectionRange?.(start, end);
    });
    const count = groups.reduce((n, g) => n + g.items.length, 0);
    let remaining = d.limit;
    groups = groups.map(g => {
      const items = g.items.slice(0, remaining); remaining -= items.length;
      return { ...g, items };
    }).filter(g => g.items.length);
    return h('div', { class: 'fd-detail' }, back,
      h('header', { class: 'fd-detail__head' }, h('h2', { text: v.name + (v.branch ? ` · ${v.branch}` : '') }), h('p', { class: 'fd-card__sub', text: `${v.verticalLabel || v.category} · ${PROVIDERS[v.provider]}` }), v.address ? h('p', { class: 'fd-card__sub', text: v.address }) : null),
      h('p', { class: 'fd-card__meta' }, v.rating ? h('span', { text: `امتیاز ${fa(Math.round(v.rating * 10) / 10)}` }) : null, v.distanceM != null ? h('span', { text: distanceLabel(v.distanceM) }) : null,
        h('span', { text: v.minOrderState === 'known' ? `حداقل سفارش ${toman(v.minOrderToman)}` : 'حداقل سفارش نامشخص' })),
      h('p', { class: 'fd-snapshot', text: `منو و قیمت ها آخرین ثبت: ${dayLabel(v.capturedAt)}. هزینهٔ ارسال، تخفیف روز و محدودهٔ ارسال را در پلتفرم ببینید.` }),
      v.assistantEnabled === true ? menuAdvisor(v) : null,
      statusPanel(v),
      h('button', { type: 'button', class: 'cm-btn fd-order', onClick: () => openPlatformVendor(v.provider, v.orderUrl, ctx.sheet) }, `${v.vertical && !['restaurant','fast_food','cafe'].includes(v.vertical) ? 'مشاهدهٔ محصولات در' : 'سفارش در'} ${PROVIDERS[v.provider]}`),
      v.itemCount ? filter : null,
      v.itemCount ? h('div', { class: 'fd-row fd-verticals', role: 'group', 'aria-label': 'دسته‌های منو' },
        [null, ...new Set(v.menu.map(g => g.category))].map(category =>
          chip(category ?? 'همهٔ منو', d.category === category, () => {
            if (category !== d.category) change({ category });
          }))) : null,
      v.itemCount ? h('p', { class: 'fd-count', role: 'status', text: fa(count) + ' قلم از ' + fa(v.itemCount) }) : null,
      v.itemCount ? h('div', { class: 'fd-row', role: 'group', 'aria-label': 'ترتیب منو' },
        [['menu', 'ترتیب منو'], ['cheap', 'ارزان‌ترین'], ['dear', 'گران‌ترین']].map(([k, label]) => chip(label, (d.sort ?? 'menu') === k, () => { if (k !== d.sort) change({ sort: k }); }))) : null,
      groups.length ? groups.map(g => h('section', { class: 'fd-menu' }, h('h3', { text: g.category }), h('ul', { class: 'fd-items' }, g.items.map(it => h('li', { class: ['fd-item', it.image && 'fd-item--pic'] }, thumb(it.image), h('span', { class: 'fd-item__name', text: it.name + (it.variation && it.variation !== it.name ? ` · ${it.variation}` : '') }), priceLine(it))))))
        : h('div', { class: 'empty-state' }, h('p', { text: v.itemCount ? 'موردی با این نام در منو نیست.' : 'منو در دادهٔ ثبت شده خالی است؛ منو را در پلتفرم ببینید.' })),
      count > d.limit ? h('button', { type: 'button', class: 'cm-btn fd-more', onClick: () => { d.limit += 80; draw(); } }, 'نمایش بیشتر') : null,
      v.truncated ? h('p', { class: 'fd-note', text: `فقط ${fa(400)} قلم اول از ${fa(v.itemCount)} قلم نمایش داده شد؛ منوی کامل را در پلتفرم ببینید.` }) : null);
  }

  function draw() {
    if (advisor && S.detail?.id !== advisorId) closeAdvisor();
    searchBar.hidden = Boolean(S.detail);
    if (token && !timer) remember();
    if (S.detail) { body.replaceChildren(detailView()); return; }
    body.replaceChildren(controls(), results());
  }

  const searchBar = h('div', { class: 'fd-search' }, input);
  el.append(
    h('header', { class: 'metro-head' },
      backButton('بازگشت', () => actions.back()),
      h('div', null, h('h1', null, 'جورین‌فود'), h('p', null, 'کشف غذا، کافه، شیرینی، گل و فروشگاه‌های اسنپ‌فود و تپسی‌فود؛ دسته‌ها و قیمت‌ها براساس آخرین ثبت'))),
    searchBar, body);

  draw();
  let started = false, needsRefresh = false;
  return {
    el,
    applyViewToken, viewToken: () => token,
    onShow(options) {
      if (options?.restoring && steps.has(options.viewToken)) {
        needsRefresh = false;
        return applyViewToken(options.viewToken);
      }
      if (actions.viewToken?.() !== token) token = null;
      if (S.detail && (!token || options?.q || options?.vertical || options?.budget)) {
        vendorRequest?.abort(); vendorRequest = null; S.detail = null;
      }
      if (/^[st]:[a-zA-Z0-9]{1,32}$/.test(options?.vendorId ?? '')) {
        needsRefresh = false;
        started = true;
        openVendor(options.vendorId);
        return;
      }
      if (!token && started) step();
      // A home suggestion can open the search with a preset; a location preset still needs the user's tap on that card, so it asks here.
      let changed = needsRefresh; needsRefresh = false;
      if (options?.q && options.q !== S.q) { S.q = options.q; input.value = options.q; if (S.fromVerticalProfile && !options.vertical) { S.vertical = 'all'; S.fromVerticalProfile = false; } changed = true; }
      if (options?.vertical && VERTICALS.some(([id]) => id === options.vertical) && options.vertical !== S.vertical) {
        S.vertical = options.vertical; S.fromVerticalProfile = false; changed = true;
      }
      if (!started) {
        started = true;
        // A budget or preferred category explicitly set in Profile is not inferred from browsing.
        const stated = store?.prefs?.().foodBudgetToman;
        if (stated && BUDGETS.includes(stated) && S.budget === null) { S.budget = stated; S.fromProfile = true; }
        const preferred = store?.prefs?.().foodPreferredVerticals?.[0];
        if (!options?.vertical && preferred && VERTICALS.some(([id]) => id === preferred)) {
          S.vertical = preferred; S.fromVerticalProfile = true;
        }
        changed = true;
      }
      // From the weekly routine's question: the saved place, the person's preferred dishes for that meal, cheapest first.
      if (options?.place && Number.isFinite(options.place.lat) && Number.isFinite(options.place.lon)) { usePlace(options.place, { rerun: false }); changed = true; }
      if (options?.view === 'items' || options?.view === 'vendors') { S.view = options.view; changed = true; }
      if (Number.isInteger(options?.budget)) { S.budget = options.budget; S.fromProfile = false; changed = true; }
      if (Array.isArray(options?.alternatives)) S.alts = options.alternatives.filter(x => typeof x === 'string' && x.trim()).slice(0, 6);
      // A saved address picked earlier in any section is where food is looked for (no position is read for it).
      if (!S.near && !options?.place && typeof store?.activePlace === 'function') {
        const p = store.place?.(store.activePlace());
        if (p) { usePlace(p, { rerun: false }); changed = true; }
      }
      if (options?.near && S.nearState !== 'locating') { locate(); return; }
      if (changed) run(true);
      else draw();   // places or the routine may have changed on another page
    },
    // An explicit Ask follow-up reuses the visible search, including manual filters and the selected location.
    refineAsk(refinement) {
      if (refinement !== 'price' && refinement !== 'distance') return false;
      S.detail = null; S.planOpen = false; S.sort = refinement;
      if (refinement === 'distance' && !S.near) { if (S.nearState !== 'locating') locate(); }
      else run(true);
      return true;
    },
    onHide() { closeAdvisor(); vendorRequest?.abort(); vendorRequest = null; needsRefresh ||= S.nearState === 'locating'; locationGeneration++; if (S.nearState === 'locating') S.nearState = 'idle'; needsRefresh ||= Boolean(timer) || S.status === 'loading' || S.status === 'more' || S.status === 'idle'; controller?.abort(); controller = null; clearTimeout(timer); timer = 0; },
  };
}
