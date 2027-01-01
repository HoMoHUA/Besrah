// Jorin Mini App entry. Vanilla ES modules, no build step. The page is a super-app style home built from the
// HM7 Commerce design system; all data comes from api/stations and api/next (schedule-based estimates).
import { createApi } from './api.js';
import { createSequencer } from './async.js';
import { nearestStation, requestPosition } from './logic.js';
import { createState } from './state.js';
import { openVault } from './session-vault.js';
import { createStore } from './store.js';
import { createReminders } from './reminders.js';
import { createTelegram } from './tg.js';
import { createSheetHost } from './ui/sheet.js';
import { createServiceSearch } from './ui/service-search.js';
import { rotatePlaceholder } from './ui/rotating-placeholder.js';
import { createServiceStore } from './service-store.js';
import { NAV_VIEWS, ROUTES, activeNav, createNavigation } from './navigation.js';
import { createStationSheet } from './ui/station.js';
import { $, h, icon, reducedMotion } from './ui/dom.js';
import { bridgeHaptics, init, lensTabs, morph, setToastHost, toast } from './ui/hm7.js';
import { createAboutView } from './views/about.js';
import { createProfileView } from './views/profile.js';
import { createPlacesView } from './views/places.js';
import { showRoutinePrompt } from './ui/routine.js';
import { createFavouritesView } from './views/favourites.js';
import { createHomeView } from './views/home.js';
import { createServicesView, roadmapList } from './views/services.js';
import { createMetroView } from './views/metro.js';
import { createBusView } from './views/bus.js';
import { createFoodView } from './views/food.js';
import { createTripView } from './views/trip.js';
import { createPeyk } from './views/peyk.js';
import { createBasket } from './views/basket.js';
import { createShopView } from './views/shop.js';
import { segmented, TRANSPORT_TABS } from './ui/segmented.js';
import { createSettingsView } from './views/settings.js';
import { createSavedView } from './views/saved.js';
import { isLive, CATALOG as SERVICES } from './services.js';
import { askRoute, createAskSession } from './ask.js';
import { withDeviceSnapp } from './snapp-device.js';
import { withDeviceSnappPay } from './snapppay-device.js';
import { createSnappInsights } from './snapp-insights.js';
import { createSnappPay } from './snapppay.js';
import { isSupported, lineLabel } from './format.js';

const TITLES = { home: 'خانه', metro: 'مترو', bus: 'اتوبوس', ...Object.fromEntries(SERVICES.filter(isLive).map(s => [s.action.view, s.title])), saved: 'ذخیره ها', services: 'سرویس ها', favourites: 'ایستگاه های من', settings: 'تنظیمات', profile: 'پروفایل', places: 'آدرس‌ها و برنامهٔ هفتگی', about: 'درباره' };
const navigation = createNavigation();
try { history.replaceState({ besrahRoute: 'home', besrahIndex: 0 }, ''); } catch { /* embedded browser */ }

const tg = createTelegram(window);
tg.start();

const safeStorage = (() => { try { return window.localStorage; } catch { return undefined; } })();
if (safeStorage) void createReminders({ storage: safeStorage }).recover().catch(() => {});
async function bootWithSessions() {
let warningShown = false;
setToastHost($('#toasts'));
const vault = await openVault(safeStorage, window.BesrahNative, () => {
  if (warningShown) return;
  warningShown = true;
  toast({ title: 'ذخیره یا بازیابی اتصال ممکن نشد', text: 'ممکن است دفعهٔ بعد دوباره وارد سرویس شوید.', icon: 'info_circle_fill', life: 6000 });
});
const store = createStore(safeStorage, { vault });
const serviceStore = createServiceStore(safeStorage);
// Inside the Jorin Android app the phone talks to Snapp and Snapp Pay itself (snapp-device.js, snapppay-device.js); elsewhere through this app's server.
const api = (() => {
  const base = createApi();
  const native = window.BesrahNative;
  let out = native && typeof native.snappRequest === 'function' ? withDeviceSnapp(base, native) : base;
  if (native && typeof native.snappPayRequest === 'function') out = withDeviceSnappPay(out, native);
  return out;
})();
const state = createState({
  status: 'loading', stations: [], order: [], order2: [], maxKm: 10, view: 'home',
  nearest: { phase: 'idle' }, recent: null, asOf: null,
});
const boardSeq = createSequencer();   // nearest-station board
const heroSeq = createSequencer();    // last-viewed / favourite summary
const stationsSeq = createSequencer();
const askSeq = createSequencer();
const askSession = createAskSession();
window.addEventListener('pagehide', () => { askSeq.cancel(); askSession.clear(); });

const appEl = $('#app'), panel = $('#panel'), nav = $('#nav');

const announce = text => { const el = $('#announce'); el.textContent = ''; setTimeout(() => { el.textContent = text; }, 30); };

/* ── theme ── */
const themeApi = window.BesrahTheme;
function syncTelegramColors() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  tg.applyColors({ header: bg, background: bg, bottom: bg });
}
function applyTheme(pref = store.themePref()) {
  themeApi?.apply(pref);
  syncTelegramColors();
  views.settings?.syncTheme(pref);
  paintMenu();
}
function setTheme(pref) { store.setThemePref(pref); applyTheme(pref); }
function applyMotion() { try { const m = store.setting?.('motion'); if (document.documentElement?.dataset) document.documentElement.dataset.motion = m === 'reduce' ? 'reduce' : 'auto'; } catch { /* default motion */ } }
applyMotion();
tg.onThemeChanged(() => { if (store.themePref() === 'auto') applyTheme('auto'); });
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (store.themePref() === 'auto') applyTheme('auto'); });
syncTelegramColors();

/* ── sheets ── */
const sheet = createSheetHost({ root: $('#sheet-root'), appEl, onChange: () => updateBack() });
const stationSheet = createStationSheet({
  sheet, api, store,
  canPlanFrom: () => views.metro?.isUnified() === true,
  onPlanFrom(name) {
    if (state.get().view !== 'metro') go('metro');
    views.metro.planFrom(name);
  },
  getStations: () => state.get().stations,
  getOrders: () => ({ 1: state.get().order, 2: state.get().order2 }),
  onBoard(name, data) {
    const patch = { asOf: data.as_of };
    const { recent } = state.get();
    if (recent?.station === name) patch.recent = { ...recent, phase: 'ok', board: data };
    state.set(patch);
  },
  onRecent(name) {
    const { recent } = state.get();
    state.set({ recent: { station: name, source: 'last', phase: recent?.station === name ? recent.phase : 'loading', board: recent?.station === name ? recent.board : undefined } });
  },
});

function unsupported(station) {
  toast({ title: `${station.name}، ${lineLabel(station.lines)}`, text: 'زمان رسیدن برای خط این ایستگاه هنوز ساخته نشده است.', icon: 'info_circle_fill', life: 4200 });
}
function openStation(name) {
  const station = state.get().stations.find(s => s.name === name);
  if (!station) return;
  if (!isSupported(station)) return unsupported(station);
  if (state.get().view !== 'metro' && state.get().view !== 'favourites') go('metro');
  stationSheet.show(name);
}
// A station tapped on the trip page's map: its board opens over the map, without leaving the page.
function stationSheetHere(name) {
  const station = state.get().stations.find(s => s.name === name);
  if (!station) return;
  if (!isSupported(station)) return unsupported(station);
  stationSheet.show(name);
}
function openRoadmap() {
  const content = h('div', { class: 'station roadmap' },
    h('div', { class: 'station__head' },
      h('div', { class: 'station__titles' }, h('h2', { class: 'station__name', id: 'road-title', tabindex: '-1', 'data-autofocus': '', text: 'سرویس های بعدی' }),
        h('p', { class: 'station__sub', text: 'هنوز ساخته نشده اند و تاریخی برایشان اعلام نشده است.' })),
      h('button', { class: 'cm-icon-btn cm-frost station__close el', type: 'button', 'aria-label': 'بستن', onClick: () => sheet.close() }, icon('xmark'))),
    h('div', { class: 'station__scroll' }, roadmapList()));
  sheet.open(content, { labelledBy: 'road-title' });
  init(content);
}

/* ── Navigation: global tabs and nested products keep separate identities. ── */
const views = {};
let lens = null;
const routeOpeners = new Map();
function showRoute(view, options = {}, scroll = 0) {
  // A late Ask response must not reopen a page after the person navigates away.
  askSeq.cancel(); askSession.clear();
  const prev = state.get().view;
  views[prev]?.onHide?.();
  search?.close();
  panel.replaceChildren(views[view].el);
  panel.setAttribute('aria-label', TITLES[view]);
  // The map page has its own header in place of the app's (logo + search pill).
  document.body.dataset.view = view;
  state.set({ view });
  views[view].onShow?.(options);
  lens?.select(NAV_VIEWS.indexOf(activeNav(view)), true);
  nav.dataset.active = activeNav(view);
  nav.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-current', button.dataset.view === activeNav(view) ? 'page' : 'false'));
  window.scrollTo(0, scroll);
  document.title = `${TITLES[view]} · جورین`;
  if (view === 'metro' && state.get().status === 'ready' && !views.metro.isUnified()) loadRecent();
  updateBack();
}
function go(view, options = {}) {
  if (!ROUTES.includes(view)) return;
  const prev = navigation.current();
  if (view === prev) { askSeq.cancel(); askSession.clear(); views[view].onShow?.(options); return; }
  const opener = document.activeElement;
  navigation.go(view, window.scrollY);
  routeOpeners.set(navigation.index(), opener);
  try { history.pushState({ besrahRoute: view, besrahIndex: navigation.index() }, ''); } catch { /* route stack still works */ }
  showRoute(view, options);
}
// Tabs of one service replace the history entry (no stacking), so Back still leaves the service.
function swap(view) {
  if (!ROUTES.includes(view) || view === navigation.current()) return;
  navigation.replace(view);
  try { history.replaceState({ besrahRoute: view, besrahIndex: navigation.index() }, ''); } catch { /* route stack still works */ }
  showRoute(view);
}
function updateBack() { tg.setBack(sheet.isOpen || state.get().view !== 'home' ? onBack : null); }
function onBack() {
  if (sheet.isOpen) { sheet.close(); return; }
  if (navigation.index() === 0) return;
  if (history.state?.besrahIndex === navigation.index()) history.back();
  else { const entry = navigation.back(); if (entry) showRoute(entry.view, {}, entry.scroll); }
}
// A page with steps of its own (the trip map: origin → destination → route) records them in the history, so Back, the
// Android back button and Telegram's BackButton walk through the steps instead of leaving the page. The entry's state
// carries `besrahView` (the step); a view reads it back with applyViewToken.
const viewEntry = () => { const { besrahSheet, besrahSheetPage, besrahView, ...rest } = history.state ?? {}; return rest; };
function viewToken() { return history.state?.besrahView ?? null; }
function pushView(view, token) {
  if (navigation.current() !== view || sheet.isOpen) return;
  try { history.pushState(token ? { ...viewEntry(), besrahView: token } : viewEntry(), ''); } catch { /* the page still works, Back just leaves it */ }
}
function markView(view, token) {
  if (navigation.current() !== view || sheet.isOpen) return;
  try { history.replaceState(token ? { ...viewEntry(), besrahView: token } : viewEntry(), ''); } catch { /* as above */ }
}
window.addEventListener('popstate', event => {
  // Sheet entries belong to the sheet host. Closing one returns to the unchanged route index.
  if (event.state?.besrahSheet) return;
  if (event.state?.besrahIndex === navigation.index()) {
    // Same page: only a step inside it moved. `consumed` = the view used the press for something else (it stopped route
    // following), so the step it is on is written again and the person stays where they are.
    const current = views[navigation.current()];
    if (current?.applyViewToken?.(event.state.besrahView ?? null) === 'consumed') pushView(navigation.current(), current.viewToken?.() ?? null);
    return;
  }
  const from = navigation.index();
  const entry = navigation.restore(event.state?.besrahIndex);
  if (!entry) return;
  showRoute(entry.view, { restoring: true, viewToken: event.state?.besrahView ?? null }, entry.scroll);
  const opener = routeOpeners.get(from);
  if (opener?.isConnected) opener.focus({ preventScroll: true });
});

/* ── nearest station: coordinates stay in this function and are never sent or stored ── */
let locating = false;
async function locate() {
  const s = state.get();
  if (locating) return;
  if (s.status !== 'ready') {
    if (s.status === 'error') return reload();
    return toast({ title: 'فهرست ایستگاه ها در حال دریافت است', text: 'چند لحظه بعد دوباره امتحان کنید.', icon: 'info_circle_fill' });
  }
  locating = true;
  if (state.get().view !== 'metro') go('metro');
  views.metro.focusHero();
  boardSeq.cancel();
  state.set({ nearest: { phase: 'loading' } });
  let code = null;
  const geo = navigator.geolocation && { getCurrentPosition: (ok, fail, opts) => navigator.geolocation.getCurrentPosition(ok, error => { code = error?.code ?? null; fail(error); }, opts) };
  try {
    const { latitude, longitude } = await requestPosition(tg.inTelegram ? tg.app : undefined, geo);
    state.set({ userCoords: { latitude, longitude } });
    const hit = nearestStation(s.stations, latitude, longitude, s.maxKm);
    if (!hit) { state.set({ nearest: { phase: 'error', reason: 'too_far' } }); announce('ایستگاهی در نزدیکی شما پیدا نشد'); return; }
    const station = { name: hit.station.name, lines: hit.station.lines };
    state.set({ nearest: { phase: 'ok', station, km: hit.km, boardPhase: isSupported(station) ? 'loading' : undefined } });
    announce(`نزدیک ترین ایستگاه ${station.name}`);
    if (isSupported(station) && !views.metro.isUnified()) {
      const result = await boardSeq.run(signal => api.next(station.name, { signal, limit: 10 }));
      if (result.stale) return;
      const nearest = state.get().nearest;
      if (result.ok) state.set({ nearest: { ...nearest, boardPhase: 'ok', board: result.value }, asOf: result.value.as_of });
      else state.set({ nearest: { ...nearest, boardPhase: 'error' } });
    }
  } catch {
    const denied = code === 1 || (tg.inTelegram && tg.app?.LocationManager?.isInited && tg.app.LocationManager.isAccessGranted === false);
    state.set({ nearest: { phase: 'error', reason: denied ? 'denied' : 'unavailable' } });
  } finally { locating = false; }
}

/* ── hero summary for the last viewed (or first favourite) station ── */
function pickRecent() {
  const known = new Set(state.get().stations.filter(isSupported).map(s => s.name));
  const last = store.last();
  if (last && known.has(last)) return { station: last, source: 'last' };
  const fav = store.favourites().find(n => known.has(n));
  return fav ? { station: fav, source: 'favourite' } : null;
}
async function loadRecent() {
  const pick = pickRecent();
  if (views.metro?.isUnified()) {
    heroSeq.cancel();
    state.set({ recent: pick ? { ...pick, phase: 'idle' } : null });
    return;
  }
  if (!pick) { state.set({ recent: null }); return; }
  state.set({ recent: { ...pick, phase: 'loading' } });
  const result = await heroSeq.run(signal => api.next(pick.station, { signal, limit: 10 }));
  if (result.stale) return;
  const current = state.get().recent;
  if (current?.station !== pick.station) return;
  if (result.ok) state.set({ recent: { ...current, phase: 'ok', board: result.value }, asOf: result.value.as_of });
  else state.set({ recent: { ...current, phase: 'error' } });
}

/* ── stations ── */
async function loadStations() {
  state.set({ status: 'loading' });
  const result = await stationsSeq.run(signal => api.stations(signal));
  if (result.stale) return;
  if (!result.ok) { state.set({ status: 'error' }); return; }
  const data = result.value;
  store.prune(data.stations.map(s => s.name));
  state.set({ status: 'ready', stations: data.stations, order: data.line1Order, order2: data.line2Order ?? [], maxKm: data.maxNearestKm ?? 10 });
  if (state.get().view === 'metro') loadRecent();
}
const reload = () => loadStations();
// Search ranks stations by route position on either line (line 1 first).
const combinedOrder = () => { const { order, order2 } = state.get(); return [...order, ...order2.filter(n => !order.includes(n))]; };

const actions = {
  go, swap, back: onBack, viewToken, pushView, markView, openStation, stationSheet: stationSheetHere, locate, openRoadmap, reload, unsupported, setTheme, applyMotion,
  locateStation: locate,
  async metroModeChanged(active) {
    // Unified quick actions need station identity, not two extra summary boards.
    boardSeq.cancel(); heroSeq.cancel();
    if (active || state.get().view !== 'metro') return;
    loadRecent();
    const nearest = state.get().nearest, name = nearest?.station?.name;
    if (!name || nearest.board || !isSupported(nearest.station)) return;
    state.set({ nearest: { ...nearest, boardPhase: 'loading' } });
    const result = await boardSeq.run(signal => api.next(name, { signal, limit: 10 }));
    if (result.stale || state.get().nearest?.station?.name !== name) return;
    const current = state.get().nearest;
    state.set({ nearest: { ...current, boardPhase: result.ok ? 'ok' : 'error', ...(result.ok ? { board: result.value } : {}) } });
  },
  heroAction(action) {
    if (action.id === 'locate') locate();
    else if (action.id === 'open') openStation(action.station);
    else if (action.id === 'about') go('about');
  },
  // «از جورین بپرس»: the server understands the question (rules first, a model only when unclear); Jorin then opens
  // the matching page with the person's own words. The reply is a fixed sentence built on the server.
  async ask(text) {
    const view = state.get().view;
    const follow = askSession.resolve(text, view);
    if (follow) {
      askSeq.cancel();
      let message;
      if (follow.kind === 'missing') message = 'ابتدا غذا یا کالای موردنظر را از جورین بپرسید؛ سپس می‌توانید نتیجه را تغییر دهید.';
      else if (follow.kind === 'unsupported') message = 'مرتب‌سازی نزدیک‌ترین برای این جست‌وجوی کالا پشتیبانی نمی‌شود؛ از بخش خرید حضوری استفاده کنید.';
      else if (views[follow.view]?.refineAsk?.(follow.refinement)) {
        askSession.remember(view);
        message = follow.refinement === 'price'
          ? 'نتایج همین جست‌وجو را بر اساس قیمت مرتب می‌کنم؛ هزینهٔ نهایی ممکن است متفاوت باشد.'
          : 'نتایج را بر اساس فاصله مرتب می‌کنم؛ اگر موقعیت در دسترس نباشد، جست‌وجوی عادی ادامه دارد.';
      } else message = 'این تغییر در حالت فعلی جست‌وجو قابل انجام نیست؛ ابتدا جست‌وجوی غذا یا کالا را باز کنید.';
      return toast({ title: 'از جورین بپرس', text: message, icon: 'ellipsis_bubble', tone: 'info', life: 4800 });
    }
    askSession.clear();
    // A slow answer first shows «در حال فهم پرسش…»; only the newest request may update the toast or navigate.
    let waiting = null;
    const wait = setTimeout(() => { waiting = toast({ title: 'در حال فهم پرسش…', icon: 'ellipsis_bubble', tone: 'loading', life: 0 }); }, 450);
    const outcome = await askSeq.run(async signal => {
      // Cancellation must clean up immediately, even if the response body never settles.
      const cancelWaiting = () => { clearTimeout(wait); waiting?.dismiss?.(); waiting = null; };
      signal.addEventListener('abort', cancelWaiting, { once: true });
      try { return await api.ask(text, signal); }
      finally { signal.removeEventListener('abort', cancelWaiting); }
    });
    clearTimeout(wait);
    if (outcome.stale) { waiting?.dismiss?.(); return; }
    const say = options => waiting?.update ? waiting.update(options) : toast(options);
    if (!outcome.ok) {
      return say({ title: 'از جورین بپرس', text: outcome.error?.kind === 'rate_limited' ? 'پرسش‌ها زیاد شد؛ چند ثانیه بعد دوباره بپرسید.' : 'الان نتوانستم پرسش را بفهمم؛ دوباره امتحان کنید.', icon: 'info_circle_fill', tone: 'warning', life: 4200 });
    }
    const result = outcome.value;
    const route = askRoute(result);
    say({ title: 'از جورین بپرس', text: result.reply, icon: route.kind === 'none' ? 'questionmark_circle' : 'ellipsis_bubble', tone: 'info', life: route.kind === 'none' ? 6000 : 4200 });
    if (route.kind === 'view') { go(route.view, route.options); askSession.remember(route.view); }
    else if (route.kind === 'station') openStation(route.name);
  },
  serviceAction(service) {
    askSeq.cancel(); askSession.clear();
    if (!isLive(service)) return toast({ title: service.title, text: 'این سرویس هنوز در دسترس نیست. زمان عرضه ای اعلام نشده است.', icon: 'info_circle_fill' });
    const a = service.action;
    if (a.type === 'view') go(a.view, { mode: a.mode });
    else if (a.type === 'locate') locate();
  },
};

// Personal Snapp Pay. Login, refresh and barcode issuance use the Jorin server.
const snappPay = typeof api.snappPayLogin === 'function' ? createSnappPay({ api, store }) : null;
// The person's own Snapp account (rating, debt, discount codes, past rides): memory only, shared by Profile, trip and جورین‌کالا.
const snappInsights = createSnappInsights({ api, store });
store.subscribe?.(key => { if (key === 'snapp' && !store.snappSession?.()) snappInsights.clear(); });
const ctx = { state, store, serviceStore, actions, api, sheet, snappPay, snappInsights };
views.home = createHomeView(ctx);
views.metro = createMetroView(ctx);
views.bus = createBusView(ctx);
views.food = createFoodView(ctx);
views.trip = createTripView(ctx);
views.shop = createShopView(ctx);
views.peyk = createPeyk(ctx);
views.basket = createBasket(ctx);
views.settings = createSettingsView(ctx);
views.saved = createSavedView(ctx);
views.services = createServicesView(ctx);
views.favourites = createFavouritesView(ctx);
views.about = createAboutView(ctx);
views.profile = createProfileView(ctx);
views.places = createPlacesView(ctx);
// Jorin Transit is one service with two tabs; both views get the same switcher under their header.
for (const id of ['metro']) {
  views[id].el.querySelector('.metro-head')?.after(segmented({ tabs: TRANSPORT_TABS, active: id, label: 'بخش های جورین', onSelect: tab => actions.swap(tab) }));
}

/* ── header: search + menu ── */
const search = createServiceSearch({
  host: $('#search-host'), input: $('#q'), clearButton: $('#q-clear'), popup: $('#suggest'), listbox: $('#suggest-list'), live: $('#suggest-live'),
  onPick: actions.serviceAction, onAsk: text => actions.ask(text),
});

rotatePlaceholder({ input: $('#q'), phrases: ['جست‌وجو', 'مترو مشهد', 'خط‌های اتوبوس', 'جورین‌راه', 'غذا و کافه', 'جورین‌کالا'] });

let menuApi = null;
function paintMenu() {
  const content = $('#menu-content');
  const pref = store.themePref();
  const item = (label, onClick, extra = {}) => h('button', { type: 'button', role: extra.role ?? 'menuitem', 'aria-checked': extra.checked, onClick: () => { onClick(); menuApi?.close(); } }, extra.icon && icon(extra.icon), h('span', { class: 'app-menu__label', text: label }), extra.checked === 'true' && icon('checkmark', 'app-menu__check'));
  content.replaceChildren(
    h('div', { class: 'cm-menu__label', role: 'presentation', text: 'پوسته' }),
    item('خودکار', () => setTheme('auto'), { role: 'menuitemradio', checked: String(pref === 'auto'), icon: 'circle_lefthalf_inset_filled' }),
    item('روشن', () => setTheme('light'), { role: 'menuitemradio', checked: String(pref === 'light'), icon: 'sun_max' }),
    item('تیره', () => setTheme('dark'), { role: 'menuitemradio', checked: String(pref === 'dark'), icon: 'moon' }),
    h('hr', { class: 'cm-divider', role: 'separator' }),
    item('تنظیمات', () => go('settings'), { icon: 'gearshape' }),
    item('پروفایل', () => go('profile'), { icon: 'person_crop_circle_fill' }),
    item('درباره و حریم خصوصی', () => go('about'), { icon: 'info_circle' }));
  content.querySelectorAll('[aria-checked="true"]').forEach(b => b.setAttribute('aria-selected', 'true'));
}

/* ── start ── */
// Offline shell (same worker as metro reminders): registered after load so it never delays the first screen.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const registerWorker = () => navigator.serviceWorker.register('reminder-sw.js', { scope: './' }).catch(() => {});
  if (document.readyState === 'complete') registerWorker();
  else window.addEventListener('load', registerWorker, { once: true });
}
panel.append(views.home.el);
views.home.onShow?.();
requestAnimationFrame(() => { const boot = document.getElementById('boot'); if (!boot) return; boot.classList.add('is-done'); setTimeout(() => boot.remove(), 400); });
panel.setAttribute('aria-label', TITLES.home);
paintMenu();
init(document);
Object.values(views).forEach(v => v.mount?.());
menuApi = $('#menu')._hm7morph ?? morph($('#menu-btn'), $('#menu'));
lens = lensTabs(nav, index => { const view = NAV_VIEWS[index]; if (view && view !== state.get().view) go(view); });
bridgeHaptics(tg);
tg.setBack(null);
window.addEventListener('pageshow', () => syncTelegramColors());
loadStations();
// The weekly routine's one question («ناهار امروز را با خودتان آورده‌اید؟»), shortly after the app opens and when the person
// comes back to it later in the day. Answered or dismissed, it does not come back for that meal today.
let routineAsk = null;
const askRoutine = () => { if (!routineAsk?.el?.isConnected && !document.hidden) routineAsk = showRoutinePrompt({ store, actions }); };
setTimeout(askRoutine, 1200);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(askRoutine, 600); });

}
void bootWithSessions();
