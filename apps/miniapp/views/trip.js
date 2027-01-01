// Jorin's main page: the map first, then door-to-door routing between two real places (anywhere in Iran: car, walk and
// Snapp; metro and bus only inside Mashhad, reached from the header icons). Origin, then destination, then the trip (Snapp's order).
// Rahyab: door-to-door trip between two real places. Metro legs come from the timetable model, walk and car legs from a routing
// service, the two station-entry constants are labelled assumptions. A leg nobody measured is shown as unknown, never as a number.
// Location is read only after an explicit tap and goes only to this app's server (which asks the routing service for the route).
import { loadingMark, skeletonCards } from '../ui/loading.js';
import { openOutside } from '../ui/open-url.js';
import { persianPlaces } from '../persian.js';
import { h, backButton, icon } from '../ui/dom.js';
import { canOpenLocationSettings, locationAdvice, openLocationSettings, resolveUserCoords } from '../logic.js';
import { fa } from '../format.js';
import { createMapPicker } from '../ui/map-picker.js';
import { placeRow, placeLabel, PLACE_ICONS } from '../ui/places.js';
import { decodePolyline, followState } from '../ui/polyline.js';
import { navModel, navState, distanceText, headingOf, arrowGlyph } from '../ui/nav.js';
import { createRidePicker } from '../ui/ride-picker.js';
import { etaWords } from '../ui/ride-status.js';
import { createTapsiRequest } from '../ui/tapsi-ride.js';
import { createRideTogether } from '../ui/ride-together.js';
import { BRANDS, brandMark, openRideApp } from '../ui/ride-brand.js';
import { createBusStopPanel } from '../ui/bus-stop.js';
import { snappNearbyBlock, tapsiNearbyBlock, snappSearchPart, snappUsualBlock, createSnappRequest } from '../ui/snapp-link.js';
import { usualPrice } from '../snapp-insights.js';
import { cheapestSnapp } from '../snapp-search.js';
import { animateList, registerBottomSheet } from '../ui/libs.js';

const DEBOUNCE_MS = 400;
// The pin's height on the full-screen map (matches `.view--trip .tp-map__pin { top: 42% }`), above the card.
// ROUTE_Y: with both ends set the card sits half open, so the route is fitted into the band above it (as in Tapsi).
const PIN_Y = 0.42, NAV_Y = 0.62, ROUTE_Y = 0.33;
const BASIS = { routed: 'اندازه گیری مسیریاب', model: 'مدل برنامهٔ قطار', assumption: 'فرض', unknown: 'نامعلوم' };
const KIND = { metro: 'قطار شهری مشهد', bus: 'اتوبوس شهری مشهد', car: 'خودروی شخصی', walk: 'پیاده' };
const REASONS = {
  router_not_configured: 'سرویس مسیریابی پیاده و خودرو فعال نیست؛ فقط ایستگاه ها و ساعت حرکت قطار نمایش داده می شود و زمان رسیدن به مقصد نامعلوم است.',
  bus_arrival_unknown: 'اتوبوس مناسب پیدا شد، ولی سامانهٔ شهرداری زمان رسیدنش را گزارش نکرده است؛ زمان رسیدن نامشخص است.',
  walk_legs_unavailable: 'مدت پیاده روی تا ایستگاه اندازه گیری نشد؛ زمان رسیدن به مقصد نامعلوم است.',
  metro_unavailable_for_this_trip: 'برای این سفر قطار مناسبی در مدل پیدا نشد؛ فقط گزینهٔ بدون مترو نمایش داده می شود.',
  no_supported_option: 'برای این دو نقطه گزینهٔ قابل اتکایی نداریم.', no_candidate: 'برای این دو نقطه گزینهٔ قابل اتکایی نداریم.',
  walk_limit_excluded_metro: 'مسیرهای مترو بیشتر از سقف پیاده روی شما (در پروفایل) پیاده روی داشتند و کنار گذاشته شدند.',
  walk_limit_excluded_all: 'هیچ مسیری با سقف پیاده روی شما پیدا نشد. سقف را در پروفایل بالاتر ببرید.',
  metro_unavailable: 'مدل مترو اکنون در دسترس نیست.', metro_disabled: 'مدل مترو اکنون در دسترس نیست.',
};

// Why a typed place has no address result. Only real states from the server; nothing is guessed.
export const GEOCODER_EMPTY = {
  no_match: 'این نشانی پیدا نشد؛ نام خیابان یا محله را دقیق تر بنویسید، ایستگاه را از فهرست انتخاب کنید یا پیوند اشتراک نقطه از برنامهٔ نقشه را بچسبانید.',
  outside_coverage: 'نشانی پیدا شده از جایی که روی نقشه نگاه می‌کنید دور بود و استفاده نشد؛ نقشه را به شهر مقصد ببرید و دوباره جست‌وجو کنید.',
  not_enabled: 'جست وجوی نشانی برای کلید فعلی فعال نیست؛ ایستگاه را از فهرست انتخاب کنید، موقعیت خودتان را بدهید یا پیوند اشتراک نقطه را بچسبانید.',
  unavailable: 'جست وجوی نشانی اکنون پاسخ نداد؛ کمی بعد دوباره تلاش کنید یا ایستگاه را از فهرست انتخاب کنید.',
  not_configured: 'جست وجوی نشانی فعال نیست و فقط نام ایستگاه ها جست وجو می شود؛ می توانید پیوند اشتراک نقطه از برنامهٔ نقشه را هم بچسبانید.',
  skipped: 'مکانی پیدا نشد؛ نام دقیق تری بنویسید.',
  ok: 'مکانی پیدا نشد؛ نام دقیق تری بنویسید.',
};
export const COORDINATE_ERRORS = {
  invalid: 'این عددها مختصات معتبری نیستند. مثال درست: ۳۶٫۲۹۴۲۱، ۵۹٫۵۹۶۷۸ (دست کم سه رقم اعشار) یا پیوند اشتراک نقشه.',
  outside_coverage: 'این مختصات بیرون از محدودهٔ مشهد است.',
};
const PRECISION = { geocoded: 'نشانی (نقطهٔ تقریبی؛ روی نقشه بررسی کنید)', station: 'ایستگاه مترو', coordinates: 'مختصات واردشده (دقیق)', poi: 'مکان' };
// The fare as the server reports it. A missing or unknown fare is said to be unknown, never shown as free.
export function fareLine(fare) {
  if (!fare || fare.state !== 'known' || !Number.isSafeInteger(fare.toman) || fare.toman < 0) return 'کرایه: نامعلوم';
  if (fare.basis === 'walking') return 'کرایه: ندارد (پیاده)';
  const toman = fare.toman.toLocaleString('fa-IR');
  return `کرایه: ${toman} تومان${fare.rides > 1 ? ` (${fare.rides.toLocaleString('fa-IR')} سفر مترو)` : ''} · نرخ ثابت مترو، گزارش مالک`;
}
const CHOICE = { earliest: 'زودترین رسیدن', other_mode: 'گزینهٔ دیگر: روش دیگر', other_station: 'گزینهٔ دیگر: ایستگاه سوار شدن دیگر' };

export const durationLabel = seconds => {
  if (!Number.isFinite(seconds) || seconds < 0) return 'نامعلوم';
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${fa(m)} دقیقه` : `${fa(Math.floor(m / 60))} ساعت${m % 60 ? ` و ${fa(m % 60)} دقیقه` : ''}`;
};
// Search results with a linked Snapp account: stations and typed coordinates first, then Snapp's map search (the same search
// as in Snapp's app, with the gates of large places), then our own place index for anything Snapp did not return.
const haversineM = (a, b) => { const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2; return 12742000 * Math.asin(Math.min(1, Math.sqrt(x))); };
export function mergePlaces(snapp = [], own = [], limit = 12) {
  const first = own.filter(p => p.precision === 'station' || p.precision === 'coordinates');
  const rest = own.filter(p => !first.includes(p) && !snapp.some(q => haversineM(p, q) < 120));
  return [...first, ...snapp.slice(0, 8), ...rest].slice(0, limit);
}
// Street-level camera, as in Snapp and Neshan (owner 2026-12-07: the map opened too far out, at the whole city):
// opening the map, then the person's own position or a saved address, close enough to read street names and place badges.
export const TRIP_ZOOM = Object.freeze({ open: 16, here: 17 });
export const meters = m => (m < 1000 ? `${fa(Math.max(10, Math.round(m / 10) * 10))} متر` : `${fa((m / 1000).toFixed(1).replace('.', '٫'))} کیلومتر`);
const clock = value => fa(value);
// replaceChildren stringifies null; keep only real nodes.
const nodes = (...items) => items.flat(Infinity).filter(Boolean);

// One line per option: what you actually do, in order. Station entry/exit stay inside the metro step; their minutes are
// listed in the legs with the «فرض» label.
const faLine = v => String(v).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
export function chain(legs) {
  const parts = [];
  for (const leg of legs) {
    if (leg.type === 'walk') parts.push(leg.durationS == null ? 'پیاده (مدت نامعلوم)' : `پیاده ${durationLabel(leg.durationS)}`);
    else if (leg.type === 'metro') parts.push(`مترو خط ${fa(leg.line)} ${durationLabel(leg.durationS)}`);
    else if (leg.type === 'bus') parts.push(`اتوبوس ${faLine(leg.line)} ${durationLabel(leg.durationS)}`);
    else if (leg.type === 'car') parts.push(`خودرو ${durationLabel(leg.durationS)}`);
  }
  return parts.join(' ← ');
}
// How much of the total is measured, modelled or assumed; any unknown leg means the total itself is unknown.
export function certainty(o) {
  if (!Number.isFinite(o.totalS) || o.legs.some(l => l.basis === 'unknown')) return '';
  const by = { routed: 0, model: 0, assumption: 0 };
  for (const l of o.legs) if (Number.isFinite(l.durationS) && l.basis in by) by[l.basis] += l.durationS;
  const parts = [['routed', 'اندازه گیری مسیریاب'], ['model', 'مدل برنامهٔ قطار'], ['assumption', 'فرض']]
    .filter(([k]) => by[k] >= 30).map(([k, label]) => `${durationLabel(by[k])} ${label}`);
  return parts.length > 1 ? `منشأ زمان کل: ${parts.join('، ')}.` : '';
}

/** The wait at the stop: the live municipal report, the bus after a missed one, or the city-average estimate. */
export function busWaitText(leg) {
  if (leg.waitBasis === 'live' && Number.isFinite(leg.waitAtStopS)) return `انتظار در ایستگاه: ${leg.waitAtStopS < 60 ? 'کمتر از یک دقیقه' : durationLabel(leg.waitAtStopS)} (زندهٔ سامانهٔ شهرداری)`;
  if (leg.waitBasis === 'next_estimate' && Number.isFinite(leg.waitAtStopS)) return `انتظار: حدود ${durationLabel(leg.waitAtStopS)} برای اتوبوس بعدی (تخمینی)`;
  if (leg.waitBasis === 'estimate' && Number.isFinite(leg.waitAtStopS)) return `انتظار: حدود ${durationLabel(leg.waitAtStopS)} (تخمینی، میانگین شهری)`;
  if (leg.waitS === null || leg.waitS === undefined) return 'انتظار: نامشخص';
  return `انتظار: ${leg.waitS < 60 ? 'در حال رسیدن' : `${durationLabel(leg.waitS)} (سامانهٔ شهرداری)`}`;
}

/** "HH:MM" (or "HH:MM:SS") -> seconds of the day; null when it is not a clock. */
const daySec = v => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(v ?? '')); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : null; };
/** Seconds of the day -> "HH:MM" in Persian digits (wrapping past midnight). */
export const clockAt = sec => { if (!Number.isFinite(sec)) return ''; const t = ((Math.round(sec / 60) % 1440) + 1440) % 1440; return fa(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`); };
/**
 * When each leg starts (seconds of the day), walking the option's legs from its leave clock; metro legs carry their own
 * clock. For a bus leg also when the bus reaches the boarding stop (the live report, the bus after it, or the
 * city-average wait), so the card can say «اتوبوس ساعت … به ایستگاه می‌رسد». An unknown duration stops the clock.
 */
export function timeline(o) {
  let t = daySec(o?.leaveAt);
  return (o?.legs ?? []).map(leg => {
    if (leg.type === 'metro') {
      const dep = daySec(leg.departAt), arr = daySec(leg.arriveAt);
      t = arr ?? (dep !== null && Number.isFinite(leg.durationS) ? dep + leg.durationS : null);
      return { start: dep, busAt: null };
    }
    const at = { start: t, busAt: null };
    if (t === null) return at;
    if (leg.type === 'bus') {
      const wait = Number.isFinite(leg.waitAtStopS) ? leg.waitAtStopS : null;
      at.busAt = wait === null ? null : t + wait;
      t = wait === null || !Number.isFinite(leg.durationS) ? null : t + wait + leg.durationS;
    } else t = Number.isFinite(leg.durationS) ? t + leg.durationS : null;
    return at;
  });
}
const MODE_OF = { walk: 'walk', metro: 'metro', bus: 'bus', car: 'car' };
/** The bus's own arrival at the boarding stop, on its own line. */
export function busArrivalText(leg, at) {
  const when = clockAt(at?.busAt);
  if (!when) return null;
  if (leg.waitBasis === 'live') return `اتوبوس حدود ساعت ${when} به ایستگاه می‌رسد (زندهٔ سامانهٔ شهرداری)`;
  if (leg.waitBasis === 'next_estimate') return `اتوبوس بعدی حدود ساعت ${when} می‌رسد (تخمینی)`;
  return `زمان رسیدن اتوبوس گزارش نشده؛ حدود ساعت ${when} حساب شده (میانگین شهری)`;
}

// One row per leg: a mark for the way of travelling, a bold title, every fact on its own short line, the start time.
function legRow(leg, at = {}, { onStop = null } = {}) {
  const row = (title, lines, basis, mode = null) => h('li', { class: ['tp-leg', `tp-leg--${basis}`, mode && `tp-leg--${mode}`] },
    mode ? brandMark(mode, 'sm') : h('span', { class: 'tp-leg__dot', 'aria-hidden': 'true' }),
    h('span', { class: 'tp-leg__body' }, h('b', { text: title }), ...lines.filter(Boolean).map(t => (typeof t === 'string' ? h('span', { text: t }) : t))),
    h('span', { class: 'tp-leg__side' }, clockAt(at.start) ? h('time', { class: 'tp-leg__at', text: clockAt(at.start) }) : null, h('span', { class: 'tp-basis', text: BASIS[basis] })));
  switch (leg.type) {
    case 'walk':
      return leg.durationS == null
        ? row(`پیاده از ${leg.from} تا ${leg.to}`, [`مدت اندازه گیری نشده، فاصلهٔ هوایی حدود ${meters(leg.straightLineM)} (زمان نیست)`], 'unknown', 'walk')
        : leg.basis === 'estimate' ? row(`پیاده از ${leg.from} تا ${leg.to}`, [`حدود ${durationLabel(leg.durationS)}`, `${meters(leg.straightLineM)} فاصلهٔ هوایی (تخمینی)`], 'assumption', 'walk')
        : row(`پیاده از ${leg.from} تا ${leg.to}`, [`${durationLabel(leg.durationS)} · ${meters(leg.distanceM)}`], 'routed', 'walk');
    case 'station_access': return row('ورود به ایستگاه تا سکو', [durationLabel(leg.durationS)], 'assumption');
    case 'station_egress': return row('خروج از سکو تا بیرون ایستگاه', [durationLabel(leg.durationS)], 'assumption');
    case 'metro':
      return row(`مترو خط ${fa(leg.line)}${leg.service ? `، سرویس ${leg.service}` : ''} به سمت ${leg.toward}`,
        [`سوار شدن: ${leg.from}، ساعت ${clock(leg.departAt)}`, `پیاده شدن: ${leg.to}، ساعت ${clock(leg.arriveAt)}`, `${durationLabel(leg.durationS)} در قطار`], 'model', 'metro');
    case 'bus': {
      const stop = Number.isInteger(leg.station) && onStop
        ? h('button', { type: 'button', class: 'tp-leg__stop', onClick: () => onStop({ number: leg.station, name: leg.from }) }, `سوار شدن: ${fa(leg.from)} (شمارهٔ ${faLine(leg.station)})`)
        : `سوار شدن: ${fa(leg.from)}`;
      return row(`اتوبوس خط ${faLine(leg.line)} به سمت ${leg.toward}`,
        [stop, busArrivalText(leg, at), busWaitText(leg), `پیاده شدن: ${fa(leg.to)}، ${fa(leg.stops)} ایستگاه بعد`, `حدود ${durationLabel(leg.durationS)} سواری (تخمینی)`], 'assumption', 'bus');
    }
    case 'car': return row('با خودروی شخصی', [`${durationLabel(leg.durationS)} · ${meters(leg.distanceM)}`, 'با ترافیک لحظه‌ای مسیریاب'], 'routed', 'car');
    default: return null;
  }
}
/** The option at a glance: one chip per main movement (no station entry/exit), each with its mark and minutes. */
function chainStrip(legs) {
  const parts = chain(legs).split(' ← ');
  const modes = legs.filter(l => MODE_OF[l.type]).map(l => MODE_OF[l.type]);
  return h('ol', { class: 'tp-chain', 'aria-label': chain(legs) }, parts.map((t, i) => h('li', { class: 'tp-chain__step' }, brandMark(modes[i] ?? 'walk', 'xs'), h('span', { text: t }))));
}

// Tapsi's own page opens in the real browser (Telegram's openLink inside Telegram), as vendor links do elsewhere in the app.
function openExternal(url) {
  if (typeof window === 'undefined') return;
  openOutside(url);
}

// A navigation mark drawn with the HMSymbol icon font (mirrored for «slight right»).
function navMark(arrow, extra = '') {
  const [name, flip] = arrowGlyph(arrow);
  return h('span', { class: [extra === 'tp-nav-then__mark' ? null : 'tp-nav-arrow', extra].filter(Boolean), 'aria-hidden': 'true' }, icon(name, flip ? 'tp-nav-flip' : ''));
}

export function createTripView(ctx) {
  let assistantPriority;
  const setting = k => ctx?.store?.setting?.(k);
  const { actions, api, store, sheet, snappInsights } = ctx;
  const S = { step: 'from', gps: true, from: null, to: null, result: null, status: 'idle', locating: 'idle', pick: { from: { q: '', status: 'idle', places: [] }, to: { q: '', status: 'idle', places: [] } } };
  let timers = { from: 0, to: 0 }, controllers = { from: null, to: null }, tripController = null;
  const el = h('div', { class: 'view view--trip', dataset: { view: 'trip' } });
  // A collapsed sheet can hide the results below the two address rows. Keep the route status in its header.
  const waitingCopy = h('div', { class: 'tp-wait__copy' });
  const routeWait = h('div', { class: 'tp-wait', hidden: true, role: 'status', 'aria-atomic': 'true' });
  const form = h('div', { class: 'tp-form' }), out = h('div', { class: 'tp-out', 'aria-live': 'polite' });
  animateList(out);

  async function search(key) {
    clearTimeout(timers[key]); controllers[key]?.abort(); controllers[key] = new AbortController();
    const mine = controllers[key], pick = S.pick[key], q = pick.q.trim();
    if (q.length < 2) { pick.status = 'idle'; pick.places = []; drawPick(key); return; }
    pick.status = 'loading'; drawPick(key);
    const session = store?.snappSession?.(), near = searchNear();
    // Snapp's search ranks by the point it is given and, with none, answers for the whole country: always send one.
    const viaSnapp = session && typeof api.snappPlaces === 'function' ? api.snappPlaces(session, q, snappNear(), mine.signal).catch(() => null) : null;
    try {
      const [own, snapp] = await Promise.allSettled([api.places(q, mine.signal, near), viaSnapp]);
      if (mine !== controllers[key]) return;
      const sp = snapp.status === 'fulfilled' && Array.isArray(snapp.value?.places) ? snapp.value.places : [];
      if (own.status === 'rejected' && !sp.length) throw own.reason;
      const data = own.status === 'fulfilled' ? own.value : { places: [] };
      pick.places = persianPlaces(mergePlaces(sp, data.places)); pick.status = pick.places.length ? 'ok' : 'empty'; pick.geocoder = data.geocoder; pick.coordinates = data.coordinates;
    }
    catch (error) { if (mine !== controllers[key] || error?.kind === 'aborted') return; pick.places = []; pick.status = 'error'; }
    drawPick(key);
  }

  const inputs = {}, selects = {};
  // Explicit station choice from the network already loaded by the app: works with no search service at all.
  const stationList = () => {
    const st = ctx.state?.get?.() ?? {}, all = Array.isArray(st.stations) ? st.stations.filter(x => Number.isFinite(x?.lat) && Number.isFinite(x?.lon) && x.name) : [];
    const byName = new Map(all.map(x => [x.name, x]));
    const group = (order, line) => (Array.isArray(order) && order.length ? order.map(n => byName.get(n)).filter(Boolean) : all.filter(x => x.lines?.includes(line)));
    return [[1, group(st.order, 1)], [2, group(st.order2, 2)]].filter(([, list]) => list.length);
  };
  function fillSelect(key) {
    const sel = selects[key], groups = stationList();
    if (!sel || sel.dataset.filled === String(groups.reduce((n, [, l]) => n + l.length, 0))) return;
    sel.replaceChildren(h('option', { value: '', text: groups.length ? 'یا ایستگاه را از فهرست انتخاب کنید' : 'فهرست ایستگاه ها هنوز بارگذاری نشده' }),
      ...groups.map(([line, list]) => h('optgroup', { label: `خط ${fa(line)}` }, list.map(x => h('option', { value: `${line}:${x.name}`, text: x.name })))));
    sel.disabled = !groups.length;
    sel.dataset.filled = String(groups.reduce((n, [, l]) => n + l.length, 0));
  }
  function pickStation(key, value) {
    const name = String(value || '').replace(/^\d:/, ''), x = stationList().flatMap(([, l]) => l).find(s => s.name === name);
    if (!x) return;
    choose(key, { lat: x.lat, lon: x.lon, name: `ایستگاه ${x.name}`, precision: 'station' });
  }
  const lists = { from: h('div', { class: 'tp-list', role: 'listbox' }), to: h('div', { class: 'tp-list', role: 'listbox' }) };
  const chosen = { from: h('p', { class: 'tp-chosen' }), to: h('p', { class: 'tp-chosen' }) };
  function drawPick(key) {
    const pick = S.pick[key];
    lists[key].replaceChildren(...nodes(pick.status === 'loading' ? [h('p', { class: 'fd-note', text: 'در حال جست وجو…' })]
      : pick.status === 'error' ? [h('p', { class: 'fd-note', role: 'alert', text: 'جست وجوی مکان انجام نشد.' })]
      : pick.status === 'empty' ? [h('p', { class: 'fd-note', role: 'status', text: COORDINATE_ERRORS[pick.coordinates] ?? GEOCODER_EMPTY[pick.geocoder] ?? GEOCODER_EMPTY.ok })]
      : [...pick.places.map(place => {
        const row = h('button', { type: 'button', role: 'option', class: 'tp-place', onClick: () => choose(key, place) }, h('b', { text: place.name }), h('span', { text: placeDetail(place) }));
        if (!Array.isArray(place.gates) || !place.gates.length) return row;
        // A hospital or campus has several doors far apart: the route can start or end at the right one.
        return h('div', { class: 'tp-place-wrap' }, row, h('div', { class: 'tp-gates', role: 'group', 'aria-label': `درهای ${place.name}` },
          h('small', { text: 'ورودی‌ها:' }),
          ...place.gates.map(g => h('button', { type: 'button', class: 'tp-gate', onClick: () => choose(key, { ...place, name: `${place.name}، ${g.name}`, lat: g.lat, lon: g.lon, gates: [] }) }, g.name))));
      }),
        // A station match alone can hide why no address came back; say it once, under the list.
        pick.geocoder && pick.geocoder !== 'ok' && pick.geocoder !== 'skipped' && !pick.places.some(p => p.kind === 'address') && GEOCODER_EMPTY[pick.geocoder] && pick.geocoder !== 'no_match'
          ? h('p', { class: 'fd-note', text: GEOCODER_EMPTY[pick.geocoder] }) : null]));
  }
  function placeDetail(place) {
    if (place.precision === 'coordinates') return place.nearStation ? `${PRECISION.coordinates}؛ نزدیک ترین ایستگاه: ${place.nearStation.name}، فاصلهٔ هوایی ${meters(place.nearStation.distanceM)}` : PRECISION.coordinates;
    if (place.precision === 'station' && Array.isArray(place.lines) && place.lines.length) return `${PRECISION.station}، خط ${place.lines.map(fa).join(' و ')}`;
    if (place.precision === 'poi') return [place.category || PRECISION.poi, place.area, Number.isFinite(place.distanceM) ? `${meters(place.distanceM)} از مرکز نقشه` : null, place.source === 'snapp_map' ? 'نقشهٔ اسنپ' : null].filter(Boolean).join(' · ');
    return PRECISION[place.precision] ?? '';
  }
  function choose(key, place, { auto = false } = {}) {
    cancelPendingTrip();
    clearTimeout(timers[key]); controllers[key]?.abort(); controllers[key] = null;
    tripController?.abort(); tripController = null;
    snappController?.abort(); snappController = null;
    S.snappTrip = null;
    S[key] = { lat: place.lat, lon: place.lon, name: place.name, precision: place.precision };
    if (key === 'from') S.gps = false;
    drawOrigin();
    S.pick[key] = { q: '', status: 'idle', places: [] }; inputs[key].value = '';
    if (selects[key]) selects[key].value = '';
    drawPick(key); drawChosen(); S.result = null; S.status = 'idle'; drawOut(); drawSubmit();
    // A point chosen from a list (search, station, saved address) is shown on the map, close up and under the pin, so the
    // person can see it is the right place (the owner's check: «دانشگاه آزاد» must land on the campus, not a square).
    // The route view later fits both ends.
    if (!auto) {
      try { map.recenter?.(S[key], 16, { animate: true }); map.redraw?.(); }
      catch { /* the map is not built yet (first draw) */ }
    }
    advance(auto);
  }
  // Snapp's order: the origin first, then the destination, then the trip. A step that is already settled is skipped.
  // A point confirmed on the map (`auto`) runs the trip at once when both ends are set, as Snapp shows the ride options.
  function advance(auto) {
    const next = !S.from && S.step === 'from' ? 'from' : !S.to ? 'to' : 'done';
    setStep(next);
    // As in Tapsi: once both ends are known the pin goes, the map pulls back to show the whole way, and the trip is asked
    // for at once (a destination picked from a list too, not only one confirmed on the map).
    if (next === 'done') {
      try { showRoute(); } catch { /* the map is not built yet (first draw) */ }
      if (S.status === 'idle' && (S.from || S.gps)) plan();
    }
  }
  function drawChosen() {
    map?.redraw();
    if (typeof chosenCopy !== 'undefined') for (const key of ['from', 'to']) {
      const v = S[key];
      chosenCopy[key].replaceChildren(h('span', { text: v ? v.name : key === 'from' && S.gps ? 'موقعیت فعلی من' : 'انتخاب نشده' }));
    }
    for (const key of ['from', 'to']) {
      const v = S[key];
      if (key === 'from' && !v && S.gps) {
        // Default origin: where the user is. It is only read when they press the search button (an explicit tap).
        chosen[key].replaceChildren(h('span', { text: 'موقعیت فعلی من' }), h('i', { class: 'tp-chosen__tag', text: 'هنگام جست وجو دریافت می شود' }),
          h('button', { type: 'button', class: 'tp-link', onClick: () => { S.gps = false; drawChosen(); drawSubmit(); drawOrigin(); inputs.from?.focus?.(); } }, 'مبدأ دیگر'));
        continue;
      }
      chosen[key].replaceChildren(...nodes(v ? [h('span', { text: v.name }), v.precision === 'gps' ? h('i', { class: 'tp-chosen__tag', text: 'موقعیت دقیق شما' }) : v.precision === 'geocoded' ? h('i', { class: 'tp-chosen__tag', text: 'نقطه تقریبی' }) : v.precision === 'coordinates' ? h('i', { class: 'tp-chosen__tag', text: 'مختصات واردشده' }) : null,
        h('button', { type: 'button', class: 'tp-clear', 'aria-label': 'پاک کردن', onClick: () => { cancelPendingTrip(); S[key] = null; if (key === 'from') S.gps = true; S.result = null; S.status = 'idle'; drawChosen(); drawOut(); drawSubmit(); drawOrigin(); } }, icon('xmark'))] : [h('span', { class: 'tp-chosen__empty', text: 'انتخاب نشده' })]));
    }
  }

  async function locate({ signal } = {}) {
    if (S.locating === 'locating') return false;
    S.locating = 'locating'; drawLocate();
    let ok = false;
    try {
      const c = await resolveUserCoords(globalThis.window?.Telegram?.WebApp);
      if (signal?.aborted) return false;
      S.from = { lat: Math.round(c.latitude * 1e5) / 1e5, lon: Math.round(c.longitude * 1e5) / 1e5, name: 'موقعیت من', precision: 'gps' }; S.locating = 'ok'; ok = true; map?.recenter(S.from, TRIP_ZOOM.here);
    } catch (error) {
      if (signal?.aborted) return false;
      S.locating = ['denied', 'timeout'].includes(error?.kind) ? error.kind : 'unavailable';
      if (S.locating === 'denied') S.denials = (S.denials ?? 0) + 1;
    }
    S.result = null;
    if (!signal) { S.status = 'idle'; drawOut(); }
    drawChosen(); drawLocate(); drawSubmit(); drawOrigin();
    return ok;
  }
  // The map's «my location» button: the first press finds the position; pressing again (as in other map apps) zooms in
  // close on it so the exact spot can be seen.
  async function locateOnMap() {
    const fix = S.from?.precision === 'gps' ? S.from : null;
    if (fix && Date.now() - (S.locatedAt ?? 0) < 60_000) { map?.recenter(fix, 18, { animate: true }); return true; }
    const ok = await locate();
    if (ok) S.locatedAt = Date.now();
    return ok;
  }
  const tg = () => globalThis.window?.Telegram?.WebApp;
  const locateNote = h('p', { class: 'fd-note', role: 'status' });
  const locateBtn = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => locate() }, 'موقعیت من');
  // Shown only after a second refusal, and only where Telegram can open its own location settings.
  const settingsBtn = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], hidden: true, onClick: () => openLocationSettings(tg()) }, 'باز کردن تنظیمات موقعیت');
  function drawLocate() {
    locateBtn.textContent = S.locating === 'locating' ? 'در حال دریافت موقعیت…' : 'موقعیت من';
    locateBtn.disabled = S.locating === 'locating';
    const repeated = (S.denials ?? 0) > 1;
    locateNote.textContent = ['denied', 'timeout', 'unavailable'].includes(S.locating) ? `${locationAdvice(S.locating, { repeated, inTelegram: Boolean(tg()?.initData) })} مبدأ را جست وجو کنید.`
      : S.locating === 'ok' ? 'موقعیت دقیق شما فقط برای محاسبهٔ همین مسیر به سرور جورین و سرویس مسیریابی نشان فرستاده می شود و ذخیره نمی شود.' : '';
    settingsBtn.hidden = !(S.locating === 'denied' && repeated && canOpenLocationSettings(tg()));
  }

  const submit = h('button', { type: 'button', class: 'cm-btn tp-submit', onClick: () => (sameTrip() ? showRoute() : plan()) }, 'مسیر را پیدا کن');
  function drawSubmit() { submit.disabled = !(S.to && (S.from || S.gps)) || S.status === 'loading';
    // The trip is already asked for (or shown): the button would only repeat it, so the ride list takes its place.
    submit.classList.toggle('is-done', sameTrip()); submit.textContent = S.status === 'loading' ? 'در حال محاسبه…' : 'مسیر را پیدا کن'; }

  // Live Snapp price for the same trip: the person's own session when they linked Snapp in Profile, else the shared check.
  // A rotated session comes back and replaces the stored one; an expired link is removed and said so; no price, no block.
  let snappController = null;
  // One Snapp ask with the person's own session (rotated sessions are kept; the device keeps the session).
  const snappAsk = async (a, b) => { const data = await api.snappPrice(a, b, store?.snappSession?.() ?? null); if (data.session) store.setSnappSession(data.session); return data; };
  // ── The mini-map under «کمترین قیمت ممکن»: every point that will be priced, filled in as Snapp answers ──
  // pts: { kind: 'origin' | 'destination', lat, lon, tone, price, text, ref }. view: 'pickup' (around the origin) or 'dropoff'.
  const SCAN_MAX = { 1: 6, 2: 9, 3: 12 };
  const kToman = v => (v / 1000).toLocaleString('fa-IR', { maximumFractionDigits: 1 });
  const scanMarkers = () => {
    const sc = S.snappScan; if (!sc) return [];
    return [{ lat: sc.trip.from.lat, lon: sc.trip.from.lon, kind: 'from' }, { lat: sc.trip.to.lat, lon: sc.trip.to.lon, kind: 'to' },
      ...sc.pts.map(p => ({ lat: p.lat, lon: p.lon, kind: 'scan', tone: p.tone, text: p.text }))];
  };
  const scanMap = createMapPicker({ inline: true, label: 'نقطه', zoom: 17, choices: [], quiet: true, markers: scanMarkers });
  const tabPickup = h('button', { type: 'button', class: 'cm-chip', onClick: () => setScanView('pickup') }, 'نقاط سوار شدن');
  const tabDropoff = h('button', { type: 'button', class: 'cm-chip', onClick: () => setScanView('dropoff') }, 'نقاط پیاده شدن');
  const scanLegend = h('p', { class: 'snapp-mini__legend', role: 'note' });
  const scanBox = h('section', { class: 'snapp-mini', 'aria-label': 'نقطه‌هایی که قیمتشان را از اسنپ می‌پرسیم' },
    h('div', { class: 'snapp-mini__map' }, scanMap.el), h('div', { class: 'snapp-mini__bar', role: 'group', 'aria-label': 'بخش نقشه' }, tabPickup, tabDropoff), scanLegend);
  let scanStarted = false;
  const ensureScanMap = () => { if (!scanStarted) { scanStarted = true; scanMap.start(); } };
  function scanFit() {
    const sc = S.snappScan; if (!sc) return;
    const pts = sc.view === 'dropoff' ? [sc.trip.to, ...sc.pts.filter(p => p.kind === 'destination')] : [sc.trip.from, ...sc.pts.filter(p => p.kind === 'origin')];
    const run = () => { scanMap.fit?.(pts, { pad: 38, reserve: 8 }); scanMap.redraw?.(); };
    // The map has no size until it is in the page: fit again a moment later.
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { run(); setTimeout(run, 280); }); else run();
  }
  function drawScanBar() {
    const sc = S.snappScan; if (!sc) return;
    const n = sc.pts.filter(p => p.kind === (sc.view === 'dropoff' ? 'destination' : 'origin')).length;
    for (const [b, v] of [[tabPickup, 'pickup'], [tabDropoff, 'dropoff']]) b.setAttribute('aria-pressed', sc.view === v ? 'true' : 'false');
    scanLegend.textContent = `${n.toLocaleString('fa-IR')} نقطه کنار ${sc.view === 'dropoff' ? 'مقصد' : 'مبدأ'}؛ عدد هر نقطه قیمت اسنپ به هزار تومان است (سبز ارزان‌تر، قرمز گران‌تر).`;
  }
  function setScanView(view) {
    const sc = S.snappScan; if (!sc || sc.view === view) return;
    sc.view = view; drawScanBar(); scanFit();
  }
  // The tone of a priced point against what it competes with: the asked trip for a pickup, the best pickup so far for a drop-off.
  const toneOf = p => (p.isBest ? 'best' : p.price === null ? 'none' : p.price < p.ref ? 'cheap' : p.price > p.ref ? 'dear' : 'same');
  function scanAsking() {
    const sc = S.snappScan; if (!sc) return;
    for (const p of sc.pts) if (p.tone === 'asking') p.tone = 'pending';
    const next = sc.pts.find(p => p.tone === 'pending');
    if (next) { next.tone = 'asking'; if (next.kind === 'destination' && sc.view !== 'dropoff') { sc.view = 'dropoff'; drawScanBar(); scanFit(); } }
  }
  async function findCheapest(level = 1) {
    const trip = S.snappTrip; if (!trip || S.snappSearch?.status === 'running') return;
    level = level === 2 || level === 3 ? level : 1;
    S.snappSearch = { status: 'running', step: 0, total: 0, level }; S.snappScan = { trip, level, base: null, pts: [], view: 'pickup' }; drawScanBar(); ensureScanMap(); drawSearch();
    try {
      const c = await api.snappCandidates(trip.from, trip.to, undefined, level);
      if (S.snappTrip !== trip) return;
      const max = SCAN_MAX[level];
      const result = await cheapestSnapp({ from: trip.from, to: trip.to, origins: c.origins.slice(0, max), destinations: c.destinations.slice(0, max), ask: snappAsk,
        isCancelled: () => S.snappTrip !== trip,
        onPlan: plan => {
          const sc = S.snappScan; if (!sc || S.snappTrip !== trip) return;
          sc.pts = [...plan.origins.map(o => ({ kind: 'origin', lat: o.lat, lon: o.lon, tone: 'pending', price: null, text: '', ref: null })),
            ...plan.destinations.map(d => ({ kind: 'destination', lat: d.lat, lon: d.lon, tone: 'pending', price: null, text: '', ref: null }))];
          drawScanBar(); scanFit();
        },
        onStep: (step, total, low, d) => {
          if (S.snappTrip !== trip) return;
          const sc = S.snappScan;
          if (sc && d) {
            const p = d.kind === 'base' ? null : sc.pts.find(x => x.kind === d.kind && x.lat === d.point.lat && x.lon === d.point.lon);
            if (d.kind === 'base') sc.base = d.price;
            else if (p) {
              const bestPickup = Math.min(...[sc.base, ...sc.pts.filter(x => x.kind === 'origin' && x.price !== null).map(x => x.price)].filter(Number.isFinite));
              p.price = d.failed ? null : d.price; p.text = p.price === null ? '' : kToman(p.price); p.ref = d.kind === 'origin' ? sc.base : bestPickup; p.tone = toneOf(p);
            }
            scanAsking(); scanMap.redraw?.();
          }
          if (d?.failed) return;
          S.snappSearch = { status: 'running', step, total, low, level }; drawSearch();
        } });
      if (S.snappTrip !== trip) return;
      const sc = S.snappScan, best = result.best;
      if (sc && best && best.saving >= 1000) for (const p of sc.pts) {
        if ((best.pickup && p.kind === 'origin' && p.lat === best.pickup.lat && p.lon === best.pickup.lon) || (best.dropoff && p.kind === 'destination' && p.lat === best.dropoff.lat && p.lon === best.dropoff.lon)) { p.isBest = true; p.tone = 'best'; }
      }
      if (sc) { for (const p of sc.pts) if (p.tone === 'asking') p.tone = 'pending'; sc.view = 'pickup'; drawScanBar(); scanFit(); }
      S.snappSearch = { status: 'done', result, level };
    } catch (error) {
      if (S.snappTrip !== trip) return;
      S.snappScan = null;
      S.snappSearch = { status: 'error', message: error?.reason === 'no_roads' ? 'نقشهٔ خیابان‌ها برای این جست‌وجو هنوز روی سرور نیست.' : '' };
    }
    drawSearch(); map.redraw?.();
  }
  // Only the «کمترین قیمت» part changes while the search runs: rebuilding the whole result list each step made the page flash.
  const searchHandlers = () => ({ onFind: findCheapest, onMore: findCheapest, onRequest: sheet && typeof api.snappRequest === 'function' ? requestSnapp : null, onShow: showBest });
  function drawSearch() {
    const slot = out.querySelector('.snapp-search');
    if (!slot) { drawOut(); return; }
    const search = S.snappSearch ?? { status: 'idle' };
    const next = snappSearchPart(search, searchHandlers()), now = slot.querySelector('.snapp-scan');
    const wantMini = Boolean(S.snappScan) && search.status !== 'idle' && search.status !== 'error';
    if (wantMini && scanBox.parentNode !== slot) { slot.prepend(scanBox); ensureScanMap(); scanFit(); }
    if (!wantMini && scanBox.parentNode === slot) scanBox.remove();
    // A running search keeps its bar and texts (the bar then slides instead of jumping); anything else is swapped.
    if (now && next.classList.contains('snapp-scan')) {
      now.querySelector('.snapp-scan__bar span').style.inlineSize = next.querySelector('.snapp-scan__bar span').style.inlineSize;
      now.querySelector('.snapp-scan__text').textContent = next.querySelector('.snapp-scan__text').textContent;
      const low = next.querySelector('.snapp-scan__low'), oldLow = now.querySelector('.snapp-scan__low');
      if (low && oldLow) oldLow.textContent = low.textContent; else if (low) now.append(low);
      return;
    }
    for (const c of [...slot.children]) if (c !== scanBox) c.remove();
    slot.append(next);
  }
  function bestMarks() {
    const b = S.snappSearch?.status === 'done' ? S.snappSearch.result?.best : null;
    return b && b.saving >= 1000 ? [b.pickup && { lat: b.pickup.lat, lon: b.pickup.lon, kind: 'alt' }, b.dropoff && { lat: b.dropoff.lat, lon: b.dropoff.lon, kind: 'alt' }] : [];
  }
  function showBest(best) {
    const pts = [best.pickup ?? S.snappTrip?.from, best.dropoff ?? S.snappTrip?.to].filter(Boolean);
    if (pts.length) { map.fit?.(pts); map.redraw?.(); }
    openSheet?.(false);
  }
  function requestSnapp(service, suggestion, { together = false, step = undefined, autoSend = false } = {}) {
    const trip = S.snappTrip;
    if (!sheet || !trip || !S.result || reopenLiveRide()) return;
    const from = suggestion?.pickup ?? trip.from;
    const to = suggestion?.dropoff ?? trip.to;
    const request = createSnappRequest({
      api, store, service, from, to, together, step, autoSend, onPhase: ridePhase('snapp', from),
      fromName: suggestion?.pickup?.street || (suggestion?.pickup ? 'مبدأ پیشنهادی' : S.from?.name),
      toName: suggestion?.dropoff?.street || (suggestion?.dropoff ? 'مقصد پیشنهادی' : S.to?.name),
      onClose: () => sheet.close(),
      // The accepted driver on Jorin's map: the first position frames the driver and the pickup, later ones only move the car.
      onDriverLocation: followDriver(from),
    });
    openRideSheet(request, 'snapp-request-title');
    if (!autoSend) request.quote();
  }

  // Cars around the pickup (Snapp's own pin service): a few seconds after the price, never blocking it.
  async function loadNearby(from, session, mine) {
    if (!session || typeof api.snappNearby !== 'function') return;
    try {
      const data = await api.snappNearby(session, from, mine?.signal);
      if (mine !== snappController) return;
      S.snappNearby = data.nearby; map.redraw?.(); drawOut();
    } catch { /* the price stands without the cars */ }
  }
  // What the person paid before for about the same trip (their own Snapp history, classic service), next to today's price.
  async function loadUsual(from, to, mine) {
    if (!snappInsights) return;
    try {
      const c = await snappInsights.load();
      if (mine !== snappController || !c) return;
      S.snappUsual = usualPrice(c.rides, from, to, { service: '1' }); if (S.snappUsual) drawOut();
    } catch { /* the price stands without it */ }
  }
  // Tapsi's price for the same trip: independent of Snapp (it needs no account link here), shown under Snapp's.
  let tapsiController = null;
  async function tapsiPrice(from, to) {
    S.tapsi = null;
    if (typeof api.tapsiPrice !== 'function') return;
    tapsiController?.abort?.(); tapsiController = typeof AbortController === 'function' ? new AbortController() : null; const mine = tapsiController;
    try {
      // The person's own Tapsi when linked (their prices, and needed to request); else the server's shared session.
      const session = store?.tapsiSession?.() ?? null;
      let data;
      try { data = await api.tapsiPrice(from, to, mine?.signal, session); }
      catch (e) { if (!session || e?.status !== 401) throw e; store.setTapsiSession(null); data = await api.tapsiPrice(from, to, mine?.signal); }
      if (mine !== tapsiController) return;
      if (data.session) store.setTapsiSession(data.session);
      S.tapsi = { data, trip: { from, to } };
      loadTapsiNearby(from, mine);
    } catch (error) {
      if (mine !== tapsiController || error?.kind === 'aborted') return;
      S.tapsi = null;   // no shared session, outside Tapsi's cities or Tapsi unreachable: the page simply shows no Tapsi block
    }
    drawOut();
  }
  // Tapsi's free cars around the pickup, beside Snapp's, each in its own colour.
  async function loadTapsiNearby(from, mine) {
    if (typeof api.tapsiNearby !== 'function') return;
    try {
      const data = await api.tapsiNearby(from, mine?.signal, store?.tapsiSession?.() ?? null);
      if (mine !== tapsiController) return;
      if (data.session) store.setTapsiSession(data.session);
      S.tapsiNearby = data.nearby; map.redraw?.();
    } catch { /* the prices stand without the cars */ }
  }
  // The cars around the pickup move: both services are asked again every ten seconds while the result is on screen.
  const CARS_MS = 10000;
  let carsTimer = null, carsController = null;
  async function refreshCars() {
    const trip = S.snappTrip ?? S.tapsi?.trip;
    if (!trip?.from || S.step !== 'done' || S.liveRide || S.rideSearch || (typeof document !== 'undefined' && document.hidden)) return;
    carsController?.abort?.(); carsController = typeof AbortController === 'function' ? new AbortController() : null; const mine = carsController;
    const session = store?.snappSession?.() ?? null;
    const still = () => mine === carsController && S.step === 'done' && (S.snappTrip ?? S.tapsi?.trip) === trip;
    await Promise.allSettled([
      session && typeof api.snappNearby === 'function' ? api.snappNearby(session, trip.from, mine?.signal).then(d => { if (still()) S.snappNearby = d.nearby; }) : null,
      typeof api.tapsiNearby === 'function' && S.tapsi ? api.tapsiNearby(trip.from, mine?.signal, store?.tapsiSession?.() ?? null).then(d => { if (still()) { if (d.session) store.setTapsiSession(d.session); S.tapsiNearby = d.nearby; } }) : null,
    ].filter(Boolean));
    if (still()) { map.redraw?.(); drawOut(); }
  }
  function startCars() { if (carsTimer || typeof setInterval !== 'function') return; carsTimer = setInterval(refreshCars, setting('dataSaver') ? 30000 : CARS_MS); carsTimer.unref?.(); }
  function stopCars() { clearInterval(carsTimer); carsTimer = null; carsController?.abort?.(); carsController = null; }
  async function snappPrice(from, to) {
    S.snapp = null; S.snappSearch = null; S.snappScan = null; S.snappNearby = null; S.snappUsual = null; S.snappTrip = { from, to };
    if (typeof api.snappPrice !== 'function') return;
    snappController?.abort?.(); snappController = typeof AbortController === 'function' ? new AbortController() : null; const mine = snappController;
    const session = store?.snappSession?.() ?? null;
    try {
      const data = await api.snappPrice(from, to, session, mine?.signal);
      if (mine !== snappController) return;
      if (data.session) store.setSnappSession(data.session);
      S.snapp = { data };
      loadNearby(from, session, mine);
      loadUsual(from, to, mine);
    } catch (error) {
      if (mine !== snappController || error?.kind === 'aborted') return;
      if (session && error?.status === 401) { store.setSnappSession(null); S.snapp = { note: 'اتصال حساب اسنپ منقضی شد؛ در پروفایل دوباره وارد شوید.' }; }
      else if (!session && error?.reason === 'no_shared_session') S.snapp = { note: 'برای دیدن قیمت لحظه‌ای اسنپ و کمترین قیمت ممکن، در پروفایل وارد حساب اسنپ خودتان شوید.' };
      else S.snapp = null;
    }
    drawOut();
  }
  // The trip is asked for by itself once both ends are set; pressing «مسیر را پیدا کن» again for the same two points
  // only shows the route again instead of asking twice.
  function tripKey() { return S.from && S.to ? `${S.from.lat},${S.from.lon}>${S.to.lat},${S.to.lon}` : null; }
  function sameTrip() { return Boolean(tripKey()) && S.plannedKey === tripKey() && (S.status === 'loading' || S.status === 'ok'); }
  async function plan({ keepNav = false } = {}) {
    if (!(S.to && (S.from || S.gps))) return;
    tripController?.abort(); tripController = new AbortController(); const mine = tripController;
    if (!S.from) {
      // One tap on the search button is the explicit request for the current position.
      S.status = 'loading'; drawOut(); drawSubmit();
      const ok = await locate({ signal: mine.signal });
      if (mine !== tripController) return;
      if (!ok) { S.gps = false; S.status = 'needorigin'; drawChosen(); drawOrigin(); drawOut(); drawSubmit(); inputs.from?.focus?.(); return; }
    }
    snappController?.abort(); snappController = null; S.snappTrip = null;
    tapsiController?.abort?.(); tapsiController = null; S.tapsi = null; S.tapsiNearby = null;
    // A new route while navigating keeps the old line on the map until the new one arrives.
    if (!keepNav) { S.status = 'loading'; S.result = null; drawOut(); drawSubmit(); }
    S.plannedKey = tripKey();
    try {
      const priority = assistantPriority ?? store?.prefs?.().transitPriority;
      const payload = { from: { lat: S.from.lat, lon: S.from.lon }, to: { lat: S.to.lat, lon: S.to.lon }, ...(store?.prefs?.().transitMaxWalkMin ? { maxWalkMin: store.prefs().transitMaxWalkMin } : {}), ...(priority ? { priority } : {}) };
      const result = await api.trip(payload, mine.signal);
      if (mine !== tripController) return;
      if (keepNav) { S.result = result; S.status = 'ok'; S.sel = 0; return; }
      stopFollow(); S.result = result; S.status = 'ok'; S.sel = 0;
      showRoute();
      snappPrice(payload.from, payload.to);
      tapsiPrice(payload.from, payload.to);
    } catch (error) {
      if (mine !== tripController || error?.kind === 'aborted') return;
      S.status = error?.kind === 'outside_coverage' ? 'outside' : error?.kind === 'rate_limited' ? 'busy' : 'error';
    }
    drawOut(); drawSubmit();
  }

  // The next real step for an option. Only in-app destinations that exist; no invented provider deep links.
  // "Start this trip" keeps a small, self-expiring summary on this device for the home screen (Live View pattern):
  // station names, line and times only; no coordinates or typed places.
  function startTrip(o) {
    const ride = o.legs.find(l => l.type === 'metro');
    const ok = store?.startActiveTrip?.({ kind: o.kind, title: o.title, leaveEpoch: o.leaveEpoch, arriveEpoch: o.arriveEpoch,
      ride: ride ? { line: ride.line, from: ride.from, to: ride.to, toward: ride.toward, departAt: ride.departAt, arriveAt: ride.arriveAt } : null });
    if (ok) actions?.go?.('home');
  }
  function optionActions(o) {
    const ride = o.legs.find(l => l.type === 'metro');
    const board = ride?.from && typeof actions?.openStation === 'function'
      ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => actions.openStation(ride.from) }, `تابلوی حرکت ایستگاه ${ride.from}`) : null;
    const start = typeof store?.startActiveTrip === 'function' && Number.isSafeInteger(o.leaveEpoch) && Number.isSafeInteger(o.arriveEpoch)
      ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => startTrip(o) }, 'نمایش در صفحهٔ خانه') : null;
    const follow = o.legs.some(l => typeof l.path === 'string' && decodePolyline(l.path).length > 1) && (S.sel ?? 0) === (S.result?.options ?? []).indexOf(o)
      // the one main action of a trip card, as «شروع» in navigation apps
      ? h('button', { type: 'button', class: ['cm-btn', 'tp-start'], onClick: () => (F.on ? stopFollow() : startFollow()) }, icon('location_north_up_right_circle_fill'), h('span', { text: F.on ? 'توقف مسیریابی' : 'شروع مسیریابی' })) : null;
    return board || start || follow ? h('div', { class: ['fd-actions', 'tp-actions'] }, follow, start, board) : null;
  }

  function optionCard(o, decision, i = 0, all = [o]) {
    const known = o.arriveAt !== null;
    const verdict = decision?.byOption?.[o.id];
    const first = all[0], later = i > 0 && known && Number.isFinite(first?.arriveEpoch) && Number.isFinite(o.arriveEpoch) ? o.arriveEpoch - first.arriveEpoch : null;
    const sure = certainty(o);
    return h('article', { class: ['tp-card', 'cm-card', `tp-card--${o.kind}`, (S.sel ?? 0) === i && all.length > 1 && 'is-selected'], dataset: { kind: o.kind },
      onClick: event => { if ((S.sel ?? 0) === i || event?.target?.closest?.('button, a, input, summary')) return; stopFollow(); S.sel = i; drawOut(); showRoute(); } },
      h('header', { class: 'tp-card__head' }, brandMark(o.kind, 'lg'), h('div', { class: 'tp-card__title' }, o.choice ? h('small', { class: 'tp-choice', text: CHOICE[o.choice] }) : null, h('h3', { text: o.title }), h('small', { class: 'tp-card__kind', text: KIND[o.kind] }))),
      verdict?.labels?.length ? h('p', { class: 'tp-labels' }, verdict.labels.map(l => h('span', { class: 'tp-label', text: l }))) : null,
      chainStrip(o.legs),
      known ? h('p', { class: 'tp-times' },
        h('span', null, h('small', { text: 'خروج تا' }), h('b', { text: clock(o.leaveAt) })), icon('arrow_left'),
        h('span', null, h('small', { text: 'رسیدن' }), h('b', { text: clock(o.arriveAt) })),
        h('span', { class: 'tp-total', text: durationLabel(o.totalS) }))
        : h('p', { class: 'tp-unknown', text: 'زمان رسیدن به مقصد نامعلوم است' }),
      later !== null && later >= 60 ? h('p', { class: 'tp-delta', text: `${durationLabel(later)} دیرتر از گزینهٔ اول می رسد.` }) : null,
      sure ? h('p', { class: 'tp-sure', text: sure }) : null,
      o.platformDepartures ? h('p', { class: 'fd-note', text: `قطارهای بعدی روی سکوی مبدأ: ${o.platformDepartures.map(d => clock(d.departAt)).join('، ')}` }) : null,
      h('ol', { class: 'tp-legs' }, (at => o.legs.map((leg, k) => legRow(leg, at[k], { onStop: openBusStop })))(timeline(o))),
      o.ifMissed ? h('p', { class: 'fd-note', text: `اگر این قطار را از دست بدهید: قطار بعدی ${clock(o.ifMissed.departAt)}${o.ifMissed.arriveAt ? `، رسیدن ${clock(o.ifMissed.arriveAt)}` : ''}.` }) : null,
      verdict?.claims?.length ? h('ul', { class: 'fd-notes tp-why' }, verdict.claims.map(t => h('li', { text: t }))) : null,
      o.kind === 'car' ? h('p', { class: 'tp-fare', text: 'کرایه ندارد (خودروی شخصی؛ فقط سوخت و پارکینگ).' }) : 'fare' in o ? h('p', { class: 'tp-fare', text: fareLine(o.fare) }) : null,
      o.notes.length ? h('ul', { class: 'fd-notes' }, o.notes.map(t => h('li', { text: t }))) : null,
      optionActions(o));
  }

  // The Core asks at most one question, only when two options are a real trade-off. The answer is a stated preference the user can change in Profile.
  function questionBlock(decision) {
    const q = decision?.question;
    if (!q?.answers?.length || !store?.setPrefs) return null;
    return h('section', { class: 'tp-question', 'aria-label': 'یک پرسش کوتاه' },
      h('b', { text: q.prompt }),
      h('div', { class: 'fd-row' }, q.answers.map(a => h('button', { type: 'button', class: 'cm-btn cm-btn--ghost cm-btn--sm', onClick: () => { assistantPriority = undefined; store.setPrefs({ ...store.prefs(), transitPriority: a.priority }); plan(); } }, a.label))),
      h('p', { class: 'fd-note', text: 'پاسخ شما فقط روی همین دستگاه ذخیره می شود و در پروفایل قابل تغییر است.' }));
  }
  // More whole trips (other bus lines, bus + metro, one change between buses), folded under the two cards. Choosing one
  // moves it into the cards so the map, the route line and navigation follow it.
  function alternativesBlock(r) {
    const more = Array.isArray(r.alternatives) ? r.alternatives : [];
    if (!more.length) return null;
    const pick = o => { stopFollow(); r.alternatives = more.filter(x => x !== o); r.options = [...r.options, o]; S.sel = r.options.length - 1; drawOut(); showRoute(); };
    return h('details', { class: ['tp-more', 'cm-card'] },
      h('summary', { text: `گزینه‌های دیگر (${fa(more.length)})` }),
      h('ul', { class: 'tp-more__list' }, more.map(o => h('li', { class: 'tp-more__item' },
        h('button', { type: 'button', class: 'tp-more__pick', onClick: () => pick(o) },
          h('b', { text: o.title }),
          h('span', { text: [chain(o.legs), o.arriveAt ? `رسیدن حدود ${clock(o.arriveAt)}` : 'زمان رسیدن نامعلوم', Number.isFinite(o.totalS) ? durationLabel(o.totalS) : null].filter(Boolean).join(' · ') }))))));
  }

  // «تاکسی اینترنتی»: Snapp and Tapsi side by side in their own colours, opening either app on this trip, and asking both at
  // once for someone in a hurry (Snapp from here, Tapsi in its own app; whichever finds a driver first, the other is cancelled).
  function ridesBlock() {
    const trip = S.snappTrip ?? S.tapsi?.trip;
    if (!S.result || !trip) return null;
    const faTime = t => new Date(t).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });
    const canSnapp = Boolean(sheet && typeof api.snappRequest === 'function' && api.snappRequestAvailable !== false && store?.snappSession?.() && S.snapp?.data);
    const canTapsi = Boolean(sheet && typeof api.tapsiRequest === 'function' && store?.tapsiSession?.() && S.tapsi?.data?.sessionKind === 'user');
    const classic = S.snapp?.data?.services?.find(v => v.id === 1 && v.enabled && Number.isInteger(v.priceToman));
    // One list, as in ride apps: both providers' services, cheapest first; the chosen one is requested with one button.
    S.ridePick ??= {};
    const picker = createRidePicker({
      snapp: S.snapp?.data ?? null, tapsi: S.tapsi?.data ?? null, state: S.ridePick, prefer: setting('rideFirst') ?? 'cheapest', boost: setting('rideBoost') ?? 0,
      can: p => (p === 'snapp' ? canSnapp : canTapsi),
      onRequest: (row, i) => (row.provider === 'snapp' ? requestSnapp(row.service, null, { step: row.stepOf(i), autoSend: true }) : requestTapsi(row.service, { step: row.stepOf(i), autoSend: true })),
      onOpenApp: p => openRideApp(p, { from: trip.from, to: trip.to, label: S.to?.name ?? '' }),
      onTogether: classic && S.tapsi?.data && canSnapp ? () => requestTogether(classic) : null,
      onLink: () => actions.go('profile'),
    });
    // Snapp's «کمترین قیمت ممکن» (moving the pickup a few steps) stays available under the list, unchanged.
    const snappExtra = S.snapp?.data && typeof api.snappCandidates === 'function'
      ? h('div', { class: 'snapp-search' }, ...(S.snappScan && S.snappSearch && S.snappSearch.status !== 'idle' && S.snappSearch.status !== 'error' ? [scanBox] : []),
        snappSearchPart(S.snappSearch ?? { status: 'idle' }, { onFind: findCheapest, onRequest: canSnapp ? requestSnapp : null, onShow: showBest, onMore: findCheapest })) : null;
    const note = S.snapp?.note && !S.snapp?.data ? h('p', { class: 'fd-note', role: 'status', text: S.snapp.note }) : null;
    const whose = [S.snapp?.data?.viaDevice ? 'اسنپ مستقیم از گوشی شما' : S.snapp?.data?.sessionKind === 'user' ? 'با حساب اسنپ شما' : null, S.tapsi?.data?.sessionKind === 'user' ? 'با حساب تپسی شما' : null].filter(Boolean);
    const when = [S.snapp?.data?.retrievedAt, S.tapsi?.data?.retrievedAt].filter(Boolean).map(t => Date.parse(t)).sort().at(-1);
    return h('section', { class: 'ride-section', 'aria-labelledby': 'tp-rides' },
      h('h2', { class: 'ride-section__title', id: 'tp-rides', text: 'تاکسی اینترنتی' }),
      picker?.el ?? null, note, snappExtra,
      when ? h('p', { class: 'fd-note', text: `قیمت‌ها همین الان${Number.isFinite(when) ? ` (${faTime(when)})` : ''} از خود ${[S.snapp?.data && 'اسنپ', S.tapsi?.data && 'تپسی'].filter(Boolean).join(' و ')} گرفته شده${whose.length ? ` (${whose.join('، ')})` : ''}؛ قیمت قطعی هنگام درخواست تعیین می‌شود.` }) : null);
  }
  // A placed ride (owner 2026-12-08): once the request is sent it is no longer a sheet that a swipe, a tap outside or Back
  // can take away. The status moves into a fixed panel at the foot of the map, the trip card steps aside, and the map keeps the
  // pickup, the driver coming to it and the minutes left in view. When the ride is over the panel says so and offers «بستن».
  const RIDE_Y = 0.27;   // the map's focus line while the ride panel covers its lower half
  const rideDone = h('button', { type: 'button', class: ['cm-btn', 'tp-ride__done'], hidden: true, onClick: () => endRide() }, 'بستن');
  const rideDock = h('section', { class: 'tp-ride', hidden: true, 'aria-label': 'سفر در جریان' });
  rideDock.hidden = true; rideDone.hidden = true;
  function dockRide(request, labelledBy, brand) {
    S.liveRide = { request, labelledBy, brand, docked: true };
    rideDock.dataset.brand = brand;
    rideDone.hidden = true;
    rideDock.replaceChildren(request.el, rideDone);
    rideDock.hidden = false; sheet_.hidden = true;
    el.classList.add('is-riding');
    map.setFocus?.(RIDE_Y);   // the pickup and the driver between the header and the panel
    watchLive();
    map.redraw();
  }
  function endRide() {
    const live = S.liveRide;
    if (live) live.request.close();
    S.liveRide = null; S.snappDriver = null; S.rideSearch = null; S.ridePickup = null;
    if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    rideDock.hidden = true; rideDock.replaceChildren(); rideDone.hidden = true;
    sheet_.hidden = false;
    el.classList.remove('is-riding');
    map.setFocus?.(S.step === 'done' ? ROUTE_Y : PIN_Y);
    map.redraw();
  }
  // The panel's end: the ride is over (finished, cancelled, no driver); its last status stays until «بستن».
  function syncRide() {
    const live = S.liveRide;
    if (!live?.docked) return;
    rideDone.hidden = Boolean(live.request.live);
    if (!live.request.live) { S.snappDriver = null; S.rideSearch = null; map.redraw(); }
  }
  // A request sent from its sheet moves into the panel right away; «both at once» has no phase callback, so this also looks
  // every few seconds.
  function dockIfSent() {
    if (shownRequest?.live && sheet?.isOpen !== false) sheet.close();
  }
  let liveTimer = null;
  function watchLive() {
    if (liveTimer) return;
    liveTimer = setInterval(() => {
      dockIfSent(); syncRide();
      if (!S.liveRide && !shownRequest) { clearInterval(liveTimer); liveTimer = null; }
    }, 1500);
    liveTimer.unref?.();
  }
  let shownRequest = null;
  function openRideSheet(request, labelledBy) {
    const brand = request.parts ? 'both' : labelledBy.startsWith('tapsi') ? 'tapsi' : 'snapp';
    // An open sheet only swaps its content (its old close callback never runs): a request still on the sheet is
    // withdrawn here, so two requests never run side by side out of one sheet.
    if (shownRequest && shownRequest !== request && !shownRequest.live && sheet.isOpen !== false) shownRequest.close();
    shownRequest = request;
    sheet.open(request.el, { labelledBy, onClosed: () => {
      if (shownRequest === request) shownRequest = null;
      if (request.live) { dockRide(request, labelledBy, brand); return; }
      request.close(); S.snappDriver = null; S.rideSearch = null; map.redraw();
    } });
    watchLive();
  }
  // True when a ride is in the panel: nothing else is asked for until it is over and closed.
  function reopenLiveRide() {
    const live = S.liveRide;
    if (!live) return false;
    if (!live.request.live) { endRide(); return false; }
    rideDock.focus?.();
    return true;
  }
  // The person's driver on the map: on the way, a dashed line to the pickup and the minutes left on a tag.
  function driverDot() {
    const d = S.snappDriver;
    const coming = d.phase === 'accepted';
    return { ...d, kind: 'driver', toward: coming ? S.ridePickup : null, tag: coming && Number.isInteger(d.etaMin) ? etaWords(d.etaMin) : null };
  }
  // While a driver is sought, rings spread from the pickup in the provider's colour and the free cars stay on the map.
  function ridePhase(brand, from) {
    return phase => {
      dockIfSent(); syncRide();
      const on = phase === 'searching';
      if (on === Boolean(S.rideSearch)) return;
      S.rideSearch = on ? { lat: from.lat, lon: from.lon, brand } : null;
      if (on) map.recenter?.(from, Math.max(15, TRIP_ZOOM.here ?? 15), { animate: true });
      map.redraw();
    };
  }
  // The driver of a Tapsi ride (or of whichever side of «both at once» won) on Jorin's map, like Snapp's.
  function followDriver(from) {
    return loc => {
      S.ridePickup = from;
      const first = loc && !S.snappDriver;
      S.snappDriver = loc;
      if (first) { map.setFocus?.(RIDE_Y); map.fit([loc, from], { pad: 76, reserve: 90 }); }   // clear of the header and the time tag
      map.redraw();
    };
  }
  function requestTapsi(service, { step = null, autoSend = false } = {}) {
    const trip = S.tapsi?.trip;
    if (!sheet || !trip || !S.result || reopenLiveRide()) return;
    const request = createTapsiRequest({ api, store, service, from: trip.from, to: trip.to, fromName: S.from?.name, toName: S.to?.name, onClose: () => sheet.close(), onDriverLocation: followDriver(trip.from), step, autoSend, onPhase: ridePhase('tapsi', trip.from) });
    openRideSheet(request, 'tapsi-request-title');
    if (!autoSend) request.quote();
  }
  // In a hurry. With both accounts linked: one sheet, one confirm for both, and the slower request is withdrawn on its own.
  // With Snapp only: Tapsi opens on the same trip in its own app (one tap there), and Snapp's request sheet opens here.
  function requestTogether(service) {
    const trip = S.snappTrip;
    if (!trip || reopenLiveRide()) return;
    const tapsiStd = S.tapsi?.data?.sessionKind === 'user' && store?.tapsiSession?.() && typeof api.tapsiRequest === 'function'
      ? S.tapsi.data.services.find(v => v.key === 'STANDARD' && v.enabled && Number.isInteger(v.priceToman)) : null;
    if (!tapsiStd) {
      openRideApp('tapsi', { from: trip.from, to: trip.to });
      requestSnapp(service, null, { together: true });
      return;
    }
    const both = createRideTogether({ api, store, snappService: service, tapsiService: tapsiStd, from: trip.from, to: trip.to, fromName: S.from?.name, toName: S.to?.name, onClose: () => sheet.close(), onDriverLocation: followDriver(trip.from) });
    openRideSheet(both, 'ride-together-title');
    both.quote();
  }
  // A bus stop tapped on the map or in a bus leg: its live arrivals over the map, and «مسیر تا اینجا».
  function openBusStop(stop) {
    if (!sheet || typeof api.busEta !== 'function') return;
    const canPlan = Number.isFinite(stop.lat) && Number.isFinite(stop.lon);
    const panel = createBusStopPanel({ api, stop, onPlan: canPlan ? (st, key) => {
      sheet.close();
      if (key === 'from') S.gps = false;
      choose(key, { lat: st.lat, lon: st.lon, name: /^\s*ایستگاه/.test(st.name) ? st.name : `ایستگاه ${st.name}`, precision: 'poi' }, { auto: true });
    } : null });
    sheet.open(panel.el, { labelledBy: panel.labelledBy, onClosed: () => panel.close() });
  }

  // The result card is patched part by part (owner 2026-12-08: «کل محتواش رفرش میشه»). The cars around the pickup are asked
  // every ten seconds and the prices arrive one after another; rebuilding the whole card each time made it flash, closed
  // «گزینه‌های دیگر», reset the ride list and moved the scroll. Now a part is rebuilt only when what it shows changed:
  // `sig` names its inputs (objects by identity), and the parts without a cheap name (cars around) compare their text.
  const outParts = new Map();   // key -> { sig, node }
  const objIds = new WeakMap(); let objSeq = 0;
  const idOf = v => (v !== null && typeof v === 'object' ? (objIds.get(v) ?? (objIds.set(v, ++objSeq), objSeq)) : String(v ?? '-'));
  function setOut(...kids) { outParts.clear(); out.replaceChildren(...kids); }
  function patchOut(parts) {
    const want = [];
    for (const [key, sig, build] of parts) {
      const had = outParts.get(key);
      let node = had?.node ?? null;
      if (!had || sig === null || had.sig !== sig) {
        const fresh = build() ?? null;
        // Text-compared parts keep the node on screen when the new one reads the same.
        node = sig === null && had?.node && fresh && had.node.textContent === fresh.textContent && had.node.className === fresh.className ? had.node : fresh;
        outParts.set(key, { sig, node });
      }
      if (node) want.push(node);
    }
    const keys = new Set(parts.map(p => p[0]));
    for (const k of [...outParts.keys()]) if (!keys.has(k)) outParts.delete(k);
    const have = [...out.children];
    if (have.length === want.length && have.every((n, i) => n === want[i])) return;
    // Only the parts that changed move; the others stay where they are (no re-insertion of the whole card).
    if (typeof out.insertBefore === 'function' && typeof out.removeChild === 'function') {
      want.forEach((n, i) => { const at = out.children[i] ?? null; if (at !== n) out.insertBefore(n, at); });
      while (out.children.length > want.length) out.removeChild(out.children[want.length]);
    } else out.replaceChildren(...want);
  }
  // What the «تاکسی اینترنتی» part depends on; the «کمترین قیمت» search inside it updates itself (drawSearch).
  const ridesSig = () => [idOf(S.result), idOf(S.snappTrip ?? S.tapsi?.trip), idOf(S.snapp), idOf(S.snapp?.data), idOf(S.tapsi), idOf(S.tapsi?.data),
    Boolean(store?.snappSession?.()), Boolean(store?.tapsiSession?.()), api.snappRequestAvailable !== false, setting('rideFirst'), setting('rideBoost'), Boolean(sheet)].join('|');

  // The view is reused on return. Don't leave a disabled button and a stale
  // waiting header behind after leaving the page or editing either endpoint.
  function cancelPendingTrip() {
    if (S.status !== 'loading') return;
    tripController?.abort(); tripController = null;
    if (S.locating === 'locating') { S.locating = 'idle'; drawLocate(); }
    S.status = 'idle'; drawOut(); drawSubmit();
  }
  let waitingFor;
  function drawOut() {
    queueMicrotask(() => map?.redraw?.());
    routeWait.hidden = S.status !== 'loading';
    if (S.status === 'loading') {
      // A redraw during the same wait must not restart the animation or announce it again.
      const phase = S.from ? 'route' : 'location';
      if (waitingFor === phase) return;
      if (!waitingFor) {
        routeWait.append(loadingMark(true), waitingCopy);
        setOut(skeletonCards(2));
      }
      waitingFor = phase;
      const endpoints = S.from?.name && S.to?.name
        ? h('small', { class: 'tp-wait__points' }, h('bdi', { text: S.from.name }),
          icon('arrow_left'), h('bdi', { text: S.to.name })) : null;
      waitingCopy.replaceChildren(
        h('strong', { text: S.from ? 'در حال محاسبهٔ مسیر…' : 'در حال دریافت موقعیت…' }), ...nodes(endpoints));
      return;
    }
    if (waitingFor) {
      waitingFor = null;
      routeWait.replaceChildren();
      waitingCopy.replaceChildren();
    }
    if (S.status === 'needorigin') { setOut(h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'موقعیت شما در دسترس نبود. مبدأ را جست وجو کنید یا ایستگاه را از فهرست بالا انتخاب کنید.' }))); return; }
    if (S.status === 'outside') { setOut(h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'مسیریابی فقط برای محدودهٔ مشهد است.' }))); return; }
    if (S.status === 'busy') { setOut(h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'درخواست ها زیاد است؛ چند ثانیه بعد دوباره تلاش کنید.' }), h('button', { type: 'button', class: 'cm-btn', onClick: () => plan() }, 'تلاش دوباره'))); return; }
    if (S.status === 'error') { setOut(h('div', { class: 'empty-state', role: 'alert' }, h('p', { text: 'مسیر محاسبه نشد؛ اتصال را بررسی کنید.' }), h('button', { type: 'button', class: 'cm-btn', onClick: () => plan() }, 'تلاش دوباره'))); return; }
    const r = S.result;
    if (!r) { setOut(); return; }
    const rid = idOf(r), sel = S.sel ?? 0, classic = S.snapp?.data?.services?.find(s => s.id === 1 && s.enabled)?.priceToman ?? null;
    patchOut([
      ['status', `${rid}`, () => (r.status !== 'ok' ? h('p', { class: 'tp-status', role: 'status', text: REASONS[r.reason] ?? 'نتیجه ناقص است.' }) : null)],
      ...(r.options.length
        ? r.options.map((o, i, all) => [`option:${i}`, [rid, idOf(o), idOf(all[0]), all.length, sel === i, Boolean(F.on)].join('|'), () => optionCard(o, r.decision, i, all)])
        : [['empty', `${rid}`, () => h('div', { class: 'empty-state' }, h('p', { text: REASONS[r.reason] ?? 'گزینه ای پیدا نشد.' }))]]),
      ['more', `${rid}|${(r.alternatives ?? []).length}|${r.options.length}`, () => alternativesBlock(r)],
      ['question', `${rid}|${idOf(r.decision)}`, () => questionBlock(r.decision)],
      ['rides', ridesSig(), () => ridesBlock()],
      ['usual', `${idOf(S.snappUsual)}|${classic}`, () => (S.snappUsual ? snappUsualBlock(S.snappUsual, classic) : null)],
      ['snappNear', null, () => (S.snappNearby ? snappNearbyBlock(S.snappNearby, { onGate: g => choose('from', { lat: g.lat, lon: g.lon, name: g.name, precision: 'poi' }) }) : null)],
      ['tapsiNear', null, () => (S.tapsiNearby ? tapsiNearbyBlock(S.tapsiNearby) : null)],
      ['notes', `${rid}`, () => (r.decision?.notes?.length ? h('ul', { class: 'fd-notes' }, r.decision.notes.map(t => h('li', { text: t }))) : null)],
      ['disclaimers', `${rid}`, () => h('ul', { class: 'fd-notes' }, [...(r.disclaimers ?? []), r.routing?.trafficLabel].filter(Boolean).map(t => h('li', { text: t })))],
    ]);
  }

  let originControls = null;
  // In the origin step the search stays open (Snapp lets you type the origin); elsewhere «my location» needs no search.
  function drawOrigin() { if (originControls) originControls.hidden = Boolean(S.gps && !S.from) && S.step !== 'from'; }
  const placeSlots = { from: h('div', { class: 'tp-places', hidden: true }), to: h('div', { class: 'tp-places', hidden: true }) };
  const pickerBlock = (key, label, extra) => {
    const input = h('input', { class: 'fd-input', type: 'search', enterkeyhint: 'search', autocomplete: 'off', placeholder: `${label}: نام ایستگاه یا نشانی`, 'aria-label': label });
    input.addEventListener('input', () => { S.pick[key].q = input.value; clearTimeout(timers[key]); timers[key] = setTimeout(() => search(key), DEBOUNCE_MS); });
    inputs[key] = input;
    const select = h('select', { class: ['fd-input', 'tp-station'], 'aria-label': `${label}: انتخاب ایستگاه از فهرست` });
    select.addEventListener('change', () => pickStation(key, select.value));
    selects[key] = select; fillSelect(key);
    const controls = h('div', { class: 'tp-controls' }, placeSlots[key], input, lists[key], select, extra ?? null);
    if (key === 'from') originControls = controls;
    return h('section', { class: 'tp-pick', 'aria-label': label }, h('h2', { text: label }), chosen[key], controls);
  };

  const pinTag = h('span', { class: 'tp-map__tag', 'aria-hidden': 'true' }, 'مبدأ');
  // The summary repeats the chosen names (the picker blocks hold the originals and stay hidden after their step).
  const chosenCopy = { from: h('p', { class: 'tp-chosen' }), to: h('p', { class: 'tp-chosen' }) };
  // Address search follows the map: looking at another city searches there (the server keeps Mashhad as the default).
  function snappNear() {
    const c = map?.center?.();
    return c && Number.isFinite(c.lat) && Number.isFinite(c.lon) ? { lat: Math.round(c.lat * 1e4) / 1e4, lon: Math.round(c.lon * 1e4) / 1e4 } : { lat: 36.297, lon: 59.606 };
  }
  function searchNear() {
    const c = map?.center?.();
    if (!c || (c.lat >= 35.9 && c.lat <= 36.7 && c.lon >= 59.0 && c.lon <= 60.2)) return undefined;
    return { lat: Math.round(c.lat * 1e4) / 1e4, lon: Math.round(c.lon * 1e4) / 1e4 };
  }
  // Navigation mode (as in Neshan / Google Maps / Snapp): only after the person taps «شروع مسیریابی» the device's own
  // position is watched. A banner at the top gives the next maneuver (the provider's own Persian instruction) and the
  // distance to it, a panel at the bottom the time and distance left and the arrival clock. The camera follows the
  // person low on the screen with a cone toward the direction of travel; touching the map frees it and «ادامهٔ مسیر»
  // brings it back. The screen stays on while navigating where the browser allows it. Fixes stay in memory on this
  // device and are sent nowhere; a new route is asked for (from the current position, like any search) only on
  // «مسیر جدید», or by itself for a car or walking trip that has clearly left the line (at most once a minute).
  const F = { on: false, fixes: [], watch: null, state: null, nav: null, model: null, error: '', weak: false, overview: false, followSince: 0, wake: null, reroutes: 0, lastReroute: 0, buzzed: null };
  const navTop = h('section', { class: 'tp-nav-top', role: 'status', 'aria-live': 'polite', hidden: true });
  const navBottom = h('section', { class: 'tp-nav-bottom', 'aria-label': 'مسیریابی', hidden: true });
  const recenterBtn = h('button', { type: 'button', class: ['cm-btn', 'tp-nav-recenter'], hidden: true, onClick: () => { F.overview = false; F.followSince = Date.now(); followCamera(true); drawNav(); } },
    icon('location_north_up_right_circle_fill'), h('span', { text: 'ادامهٔ مسیر' }));
  const allPoints = () => F.model?.points ?? routeLines().flatMap(l => l.points);
  const cameraFree = () => F.overview || ((map.touchedAt?.() ?? 0) > F.followSince && Date.now() - (map.touchedAt?.() ?? 0) < 12_000);
  const clockText = d => d instanceof Date ? fa(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`) : '';
  const btn = (text, onClick, cls = []) => h('button', { type: 'button', class: ['cm-btn', ...cls], onClick }, text);
  // append without the empty slots of optional parts (a bare null would show as the text «null» in a browser)
  const put = (node, ...kids) => node.append(...kids.filter(Boolean));
  function drawNav() {
    const st = F.state?.status, active = F.on || st === 'arrived' || Boolean(F.error);
    el.classList.toggle('is-navigating', active);
    document.body?.classList?.toggle?.('is-navigating', active);
    navTop.hidden = navBottom.hidden = !active;
    recenterBtn.hidden = !(F.on && st !== 'arrived' && cameraFree());
    navTop.replaceChildren(); navBottom.replaceChildren();
    if (!active) return;
    navTop.dataset.state = F.error ? 'error' : st ?? 'waiting';
    const end = btn(st === 'arrived' || F.error ? 'بستن' : 'پایان', () => stopFollow(), ['tp-nav-end']);
    if (F.error) { put(navTop, h('div', { class: 'tp-nav-main' }, navMark('!'), h('p', { class: 'tp-nav-text', text: F.error }))); put(navBottom, end); return; }
    const nav = F.nav;
    if (st === 'arrived') {
      put(navTop, h('div', { class: 'tp-nav-main' }, navMark('⚑'), h('p', { class: 'tp-nav-text' }, h('b', { text: 'به مقصد رسیدید' }))));
    } else if (st === 'off_route') {
      put(navTop, h('div', { class: 'tp-nav-main' }, navMark('⤺'),
        h('p', { class: 'tp-nav-text' }, h('b', { text: 'از مسیر خارج شدید' }), h('span', { text: F.rerouting ? 'در حال پیدا کردن مسیر جدید…' : 'برگردید یا مسیر جدید بگیرید.' }))),
        F.rerouting ? null : btn('مسیر جدید', reroute, ['tp-nav-reroute']));
    } else if (!nav) {
      put(navTop, h('div', { class: 'tp-nav-main' }, navMark('◌', 'tp-nav-arrow--wait'),
        h('p', { class: 'tp-nav-text' }, h('b', { text: F.weak ? 'سیگنال موقعیت ضعیف است' : 'در انتظار موقعیت شما…' }), h('span', { text: 'در فضای باز سریع تر پیدا می شود.' }))));
    } else {
      const b = nav.banner;
      put(navTop, h('div', { class: 'tp-nav-main' },
        navMark(b.arrow),
        h('p', { class: 'tp-nav-text' }, h('b', { class: 'tp-nav-dist', text: distanceText(b.distM) }), h('span', { text: b.text }))),
        b.then ? h('p', { class: 'tp-nav-then' }, h('span', { text: 'سپس' }), navMark(b.then.arrow, 'tp-nav-then__mark'), h('span', { text: b.then.text })) : null,
        F.weak ? h('p', { class: 'tp-nav-weak', text: 'سیگنال موقعیت ضعیف است؛ آخرین موقعیت نشان داده می شود.' }) : null);
    }
    const left = nav ? nav.remainingM : null;
    put(navBottom, end,
      h('div', { class: 'tp-nav-sum' },
        h('b', { class: 'tp-nav-time', text: st === 'arrived' ? 'رسیدید' : nav?.remainingS != null ? durationLabel(nav.remainingS) : nav ? 'زمان نامعلوم' : '—' }),
        h('span', { class: 'tp-nav-meta', text: [Number.isFinite(left) && st !== 'arrived' ? distanceText(left) : '', st === 'arrived' ? `ساعت رسیدن ${clockText(new Date())}` : nav?.arriveAt ? `رسیدن ${clockText(nav.arriveAt)}` : ''].filter(Boolean).join(' · ') })),
      st === 'arrived' ? null : btn(F.overview ? 'دنبال کردن' : 'نمای کلی', () => { F.overview = !F.overview; if (F.overview) showRoute(); else { F.followSince = Date.now(); followCamera(true); } drawNav(); }, ['cm-btn--ghost', 'tp-nav-overview']));
  }
  function followCamera(force = false) {
    const fix = F.fixes.at(-1);
    if (!fix || (!force && cameraFree())) return;
    map.recenter(fix, F.fixes.length === 1 || force ? Math.max(16, map.zoom?.() ?? 16) : undefined, { animate: true });
  }
  function onFix(c) {
    if (!F.on || !Number.isFinite(c?.latitude) || !Number.isFinite(c?.longitude)) return;
    F.error = ''; F.weak = false;
    F.fixes.push({ lat: c.latitude, lon: c.longitude, accuracy: Number.isFinite(c.accuracy) ? c.accuracy : 0, heading: Number.isFinite(c.heading) ? c.heading : null, speed: Number.isFinite(c.speed) ? c.speed : null });
    F.fixes = F.fixes.slice(-6);
    F.state = followState(allPoints(), F.fixes);
    F.nav = F.state.snap ? navState(F.model, F.state.snap.alongM) : null;
    // a short buzz once when a maneuver is 60 m ahead (only where the device supports it)
    const b = F.nav?.banner;
    if (b && b.distM < 60 && F.buzzed !== b.text) { F.buzzed = b.text; try { navigator.vibrate?.(120); } catch { /* not supported */ } }
    followCamera();
    drawNav(); map.redraw();
    if (F.state.status === 'arrived') { try { navigator.vibrate?.([80, 60, 80]); } catch { /* not supported */ } stopFollow({ keep: true }); return; }
    const o = S.result?.options?.[S.sel ?? 0];
    if (F.state.status === 'off_route' && !F.rerouting && (o?.kind === 'car' || o?.kind === 'walk') && F.reroutes < 5 && Date.now() - F.lastReroute > 60_000) reroute();
  }
  async function keepAwake(on) {
    if (on && setting('keepAwake') === false) return;
    // The Android app holds the screen on itself (FLAG_KEEP_SCREEN_ON); a browser uses the Wake Lock API.
    try { globalThis.window?.BesrahNative?.keepScreenOn?.(Boolean(on)); } catch { /* older app */ }
    try {
      if (on && !F.wake && navigator.wakeLock?.request) F.wake = await navigator.wakeLock.request('screen');
      if (!on && F.wake) { await F.wake.release?.(); F.wake = null; }
    } catch { F.wake = null; }
  }
  const onVisible = () => { if (F.on && document.visibilityState === 'visible') { F.wake = null; keepAwake(true); } };
  function startFollow() {
    if (F.on || !routeLines().length) return;
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;
    if (!geo?.watchPosition) { F.error = 'این دستگاه دنبال کردن موقعیت را پشتیبانی نمی کند.'; drawNav(); return; }
    F.model = navModel(S.result?.options?.[S.sel ?? 0]);
    F.on = true; F.fixes = []; F.state = null; F.nav = null; F.error = ''; F.weak = false; F.overview = false; F.followSince = Date.now(); F.buzzed = null;
    map.stopPulse?.(); map.setFocus?.(NAV_Y); openSheet(false);
    // Only a refusal ends following. «No fix» and timeouts are normal in tunnels and indoors: the watch keeps running,
    // the banner says the signal is weak, and the next fix clears it.
    F.watch = geo.watchPosition(p => onFix(p.coords), e => {
      if (e?.code === 1) { stopFollow(); F.error = 'دسترسی به موقعیت داده نشد؛ در تنظیمات اجازه بدهید.'; drawNav(); return; }
      if (!F.on) return;
      F.weak = true; drawNav();
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    keepAwake(true); document.addEventListener?.('visibilitychange', onVisible);
    drawNav(); drawOut();
  }
  function stopFollow(opts = {}) {
    if (F.watch !== null) navigator.geolocation?.clearWatch?.(F.watch);
    F.watch = null; F.on = false; F.error = ''; F.weak = false; F.rerouting = false;
    if (!opts.keep) { F.fixes = []; F.state = null; F.nav = null; F.model = null; F.reroutes = 0; }
    keepAwake(false); document.removeEventListener?.('visibilitychange', onVisible);
    map.setFocus?.(S.step === 'done' ? ROUTE_Y : PIN_Y);
    drawNav(); map.redraw(); drawOut();
  }
  async function reroute() {
    const here = F.fixes.at(-1);
    if (!here || F.rerouting) return;
    const kind = S.result?.options?.[S.sel ?? 0]?.kind, reroutes = F.reroutes + 1;
    F.rerouting = true; F.lastReroute = Date.now(); drawNav();
    S.gps = false; S.from = { lat: Math.round(here.lat * 1e5) / 1e5, lon: Math.round(here.lon * 1e5) / 1e5, name: 'موقعیت من', precision: 'gps' };
    drawChosen(); drawOrigin();
    await plan({ keepNav: true });
    F.rerouting = false;
    const i = S.result?.options?.findIndex(o => o.kind === kind) ?? -1;
    if (S.status !== 'ok' || i < 0) { stopFollow(); F.error = 'مسیر جدید پیدا نشد. دوباره امتحان کنید.'; drawNav(); return; }
    S.sel = i; drawOut();
    stopFollow({ keep: false }); startFollow(); F.reroutes = reroutes; F.lastReroute = Date.now();
    onFix({ latitude: here.lat, longitude: here.lon, accuracy: here.accuracy, heading: here.heading, speed: here.speed });
  }
  // The chosen option's legs as lines on the map: the planner's own route lines, never a guess between two points.
  function routeLines() {
    const o = S.result?.options?.[S.sel ?? 0];
    if (!o) return [];
    return o.legs.filter(l => typeof l.path === 'string').map(l => ({ kind: l.type === 'walk' ? 'walk' : l.type === 'car' ? 'car' : l.type === 'bus' ? 'bus' : 'metro', points: decodePolyline(l.path) })).filter(l => l.points.length > 1);
  }
  // The street under the pin, as ride apps show it in the search box («ابتدای پیروزی، بلوار سرافرازان…»): read from Tapsi's
  // reverse geocoding once the map stops; «در حال جست‌وجو…» while it moves. Never coordinates.
  const PIN = { text: '', status: 'idle', at: null, seq: 0 };
  let pinTimer = 0;
  function pinName(label) { return PIN.status === 'ok' && PIN.text ? PIN.text : `${label} روی نقشه`; }
  function drawPinAddress() {
    const text = PIN.status === 'moving' || PIN.status === 'loading' ? 'در حال جست‌وجو…' : PIN.status === 'ok' ? PIN.text : '';
    if (typeof addrBox !== 'undefined') {
      addrText.textContent = text || (S.step === 'to' ? 'جست‌وجوی مقصد' : 'جست‌وجوی مبدأ');
      addrBox.classList.toggle('is-busy', PIN.status === 'moving' || PIN.status === 'loading');
      addrBox.classList.toggle('is-empty', !text);
      addrBox.hidden = S.step === 'done';
    }
    for (const key of ['from', 'to']) {
      const input = inputs[key];
      if (!input) continue;
      input.placeholder = text || (key === 'from' ? 'جست‌وجوی مبدأ' : 'جست‌وجوی مقصد');
      input.classList.toggle('tp-input--address', Boolean(PIN.status === 'ok' && PIN.text));
    }
  }
  function pinMoved() {
    if (S.step === 'done') return;
    clearTimeout(pinTimer); PIN.seq++; PIN.status = 'moving'; drawPinAddress();
  }
  function readPinAddress(point) {
    if (S.step === 'done' || typeof api.tapsiAddress !== 'function' || !point) { PIN.status = 'idle'; drawPinAddress(); return; }
    clearTimeout(pinTimer);
    const seq = ++PIN.seq, kind = S.step === 'to' ? 'destination' : 'origin';
    PIN.status = 'loading'; drawPinAddress();
    pinTimer = setTimeout(async () => {
      try {
        const text = await api.tapsiAddress(point, kind);
        if (seq !== PIN.seq) return;
        PIN.text = text ?? ''; PIN.status = text ? 'ok' : 'idle'; PIN.at = point;
      } catch { if (seq === PIN.seq) { PIN.status = 'idle'; PIN.text = ''; } }
      drawPinAddress();
    }, 150);
  }
  function showRoute() {
    const pts = routeLines().flatMap(l => l.points);
    if (S.from) pts.push(S.from); if (S.to) pts.push(S.to);
    if (!F.on) { map.setFocus?.(ROUTE_Y); openSheet(false); }
    if (pts.length > 1) map.fit(pts, F.on ? undefined : { pad: 64, reserve: 96 });
    map.pulseRoute();
  }
  // The point being chosen is the pin itself: its earlier choice is not drawn as a second marker beside it.
  const map = createMapPicker({
    inline: true, label: 'نقطه', zoom: TRIP_ZOOM.open, focusY: PIN_Y, onLocate: () => locateOnMap(),
    // Metro stations (M) and every bus stop, tappable: the station's board or the stop's live arrivals open over the map.
    transit: { busStops: true, stations: () => (setting('mapTransit') === false ? [] : ctx.state?.get?.().stations ?? []), onStation: st => (actions?.stationSheet ?? actions?.openStation)?.(st.name), onBusStop: openBusStop },
    // while navigating only the destination is marked; the person's own dot is the start (as in other map apps)
    markers: () => [S.rideSearch && { ...S.rideSearch, kind: 'radar' }, !F.on && S.step !== 'from' && S.from && { ...S.from, kind: 'from' }, S.step !== 'to' && S.to && { ...S.to, kind: 'to' }, S.snappDriver && driverDot(), ...(S.snappDriver || setting('mapCars') === false ? [] : (S.snappNearby?.cars ?? []).map(c => ({ ...c, kind: 'car', brand: 'snapp' }))), ...(S.snappDriver || setting('mapCars') === false ? [] : (S.tapsiNearby?.cars ?? []).slice(0, 25).map(c => ({ ...c, kind: 'car', brand: 'tapsi' }))), ...bestMarks()].flat().filter(Boolean),
    routes: () => routeLines(),
    live: () => (F.on || F.state?.status === 'arrived' ? (F.fixes.length ? { ...F.fixes.at(-1), heading: headingOf(F.fixes) } : null) : null),
    onInteract: () => { S.touched = true; if (F.on) queueMicrotask(drawNav); },
    overlay: pinTag,
    onMove: () => pinMoved(),
    onSettle: point => readPinAddress(point),
    choices: [
      { text: 'تأیید مبدأ', name: () => pinName('مبدأ'), onPick: point => { S.gps = false; choose('from', point, { auto: true }); } },
      { text: 'تأیید مقصد', name: () => pinName('مقصد'), onPick: point => choose('to', point, { auto: true }) },
    ],
  });
  const [confirmFrom, confirmTo] = map.buttons;
  // One step at a time, as in Snapp: the origin panel, then the destination panel, then the summary with the trip.
  const fromBlock = pickerBlock('from', 'مبدأ', h('div', { class: 'fd-row' }, locateBtn,
    h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => { S.from = null; S.gps = true; drawChosen(); drawSubmit(); drawOrigin(); setStep(S.to ? 'done' : 'to'); } }, 'از جای فعلی خودم')));
  const toBlock = pickerBlock('to', 'مقصد');
  // Saved addresses (خانه، محل کار…) as one-tap origin or destination, as in Snapp and Tapsi. Rebuilt on every entry.
  const pickPlace = (key, p) => {
    if (key === 'from') S.gps = false;
    choose(key, { lat: p.lat, lon: p.lon, name: placeLabel(p), precision: 'coordinates' }, { auto: true });
    map.recenter(p, TRIP_ZOOM.here);
  };
  // Saved places as chips right under the search box (Tapsi's خانه / محل کار row), for the current step.
  const placeSlotsHead = h('div', { class: 'tp-chips', hidden: true });
  function drawHeadPlaces() {
    const list = typeof store?.places === 'function' ? store.places() : [];
    const key = S.step === 'to' ? 'to' : 'from';
    placeSlotsHead.replaceChildren(...list.slice(0, 8).map(p => h('button', { type: 'button', class: 'tp-chip', onClick: () => pickPlace(key, p) },
      icon(PLACE_ICONS[p.kind] ?? 'pin_fill'), h('span', { text: placeLabel(p) }))));
    placeSlotsHead.hidden = S.step === 'done' || !list.length;
  }
  function drawPlaces() {
    drawHeadPlaces();
    const has = typeof store?.places === 'function' && store.places().length > 0;
    for (const key of ['from', 'to']) {
      placeSlots[key].replaceChildren(...(has ? [placeRow({ store: key === 'from' ? store : { places: () => store.places() }, current: null, onPlace: p => pickPlace(key, p),
        onManage: () => actions.go('places'), label: key === 'from' ? 'مبدأ از آدرس‌های من' : 'مقصد از آدرس‌های من' })] : []));
      placeSlots[key].hidden = !has;
    }
  }

  const stepHint = h('h2', { class: 'tp-step-hint', role: 'status' });
  const backToFrom = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => setStep('from') }, 'تغییر مبدأ');
  const backToTo = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => setStep('to') }, 'تغییر مقصد');
  const swapBtn = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'tp-swap'], 'aria-label': 'جابه جایی مبدأ و مقصد', onClick: () => { cancelPendingTrip(); [S.from, S.to] = [S.to, S.from]; S.gps = !S.from && S.gps; S.result = null; S.status = 'idle'; drawChosen(); drawOut(); drawSubmit(); drawOrigin(); map.redraw(); } }, icon('swap'), 'جابه‌جایی');
  const summary = h('section', { class: 'tp-summary', 'aria-label': 'مبدأ و مقصد' },
    h('div', { class: 'tp-summary__row' }, h('i', { class: 'tp-dot tp-dot--from', 'aria-hidden': 'true' }), chosenCopy.from, backToFrom),
    h('div', { class: 'tp-summary__row' }, h('i', { class: 'tp-dot tp-dot--to', 'aria-hidden': 'true' }), chosenCopy.to, backToTo),
    swapBtn);
  // The step lives in the history (Back from the destination returns to the origin, from the route to the destination, and
  // only from the first step leaves the page). The entry's token always mirrors the step; `mute` keeps hand-overs that pass
  // through several steps in a row (a shop's destination) from writing the in-between ones.
  const stepToken = () => (S.step === 'to' || S.step === 'done' ? S.step : null);
  let mute = 0;
  function syncView({ replace = false } = {}) {
    if (mute) return;
    const want = stepToken(), have = actions.viewToken?.() ?? null;
    if (want === have) return;
    (replace ? actions.markView : actions.pushView)?.('trip', want);
  }
  function setStep(step) {
    if (step !== 'done') cancelPendingTrip();
    S.step = step;
    if (step !== 'done' && typeof openSheet === 'function') openSheet(false);
    drawOrigin();
    const label = step === 'from' ? 'مبدأ' : step === 'to' ? 'مقصد' : '';
    pinTag.textContent = label; pinTag.hidden = !label;
    map.el.dataset.step = step;
    confirmFrom.hidden = step !== 'from'; confirmTo.hidden = step !== 'to';
    fromBlock.hidden = step !== 'from'; toBlock.hidden = step !== 'to';
    summary.hidden = step !== 'done'; submit.hidden = step !== 'done';
    locateNote.hidden = step !== 'from';
    // As in ride apps: one question per step, the street under the pin in the search box, no instructions to read.
    stepHint.textContent = step === 'from' ? 'کجا هستید؟' : step === 'to' ? 'به کجا می‌روید؟' : '';
    stepHint.hidden = !stepHint.textContent;
    map.setBusStops?.(step === 'done');
    if (step !== 'done' && !F.on) map.setFocus?.(PIN_Y);
    if (typeof placeSlotsHead !== 'undefined') drawHeadPlaces();
    if (typeof addrBox !== 'undefined') drawPinAddress();
    drawChosen(); map.redraw();
    if (step !== 'done') readPinAddress(map.center?.());
    syncView();
  }
  // Back (or Forward) moved to a step recorded in the history. Returns what happened: 'same' (nothing to do),
  // 'changed', or 'consumed' (route following was running: Back ends it and the route overview stays).
  function applyViewToken(token) {
    const target = token === 'to' || token === 'done' ? token : 'from';
    if (target === S.step) return 'same';
    if (F.on) { stopFollow(); return 'consumed'; }
    mute++;
    try {
      if (target === 'done') {
        if (!(S.to && (S.from || S.gps))) return 'same';
        setStep('done');
        if (S.status === 'idle') plan();
        else showRoute();
      } else {
        // Back out of the route: what was asked for it goes, the points stay, and the map returns to the point being chosen.
        cancelPendingTrip();
        tripController?.abort(); tripController = null; snappController?.abort(); snappController = null; tapsiController?.abort?.(); tapsiController = null;
        S.snappTrip = null; S.tapsi = null; S.tapsiNearby = null; S.result = null; S.status = 'idle';
        setStep(target); drawOut(); drawSubmit();
        const point = S[target];
        if (point) { try { map.recenter?.(point, 17, { animate: true }); } catch { /* map not built yet */ } }
        map.redraw?.();
      }
    } finally { mute--; }
    return 'changed';
  }

  // The search box of the step: shows the street under the pin; a tap opens the card on the real search field.
  const addrText = h('span', { class: 'tp-addr__text' });
  const addrBox = h('button', { type: 'button', class: 'tp-addr', onClick: () => { openSheet(true); setTimeout(() => inputs[S.step === 'to' ? 'to' : 'from']?.focus?.(), 60); } },
    icon('magnifyingglass'), addrText);
  form.append(fromBlock, locateNote, settingsBtn, toBlock, summary, submit);
  // The page does not scroll: the map fills the screen and everything else lives in this card over it (as in Snapp).
  // The step's confirm button sits on top of the card; the card scrolls inside and can be pulled open for the results.
  const stepActions = h('div', { class: ['fd-actions', 'tp-step-actions'] }, confirmFrom, confirmTo);
  const grip = h('button', { type: 'button', class: 'tp-sheet__grip', 'aria-label': 'باز و بسته کردن جزئیات', 'aria-expanded': 'false',
    onClick: () => openSheet(grip.getAttribute('aria-expanded') !== 'true') });
  const sheetBody = h('div', { class: 'tp-sheet__body' }, form, out);
  // The card is pure-web-bottom-sheet (vendor/libs): drag it between three snap points, its content scrolls inside once it is
  // fully open. Until the element is defined (or if the module fails) CSS keeps it a plain scrolling card.
  const sheet_ = h('bottom-sheet', { class: 'tp-bsheet', 'nested-scroll': '', tabindex: '-1', 'aria-label': 'مبدأ، مقصد و گزینه‌های سفر' },
    h('div', { slot: 'snap', class: 'tp-snap tp-snap--top top' }), h('div', { slot: 'snap', class: 'tp-snap tp-snap--mid initial' }), h('div', { slot: 'snap', class: 'tp-snap tp-snap--low' }),
    h('div', { slot: 'header', class: 'tp-bsheet__head' }, grip, stepHint, addrBox, placeSlotsHead, stepActions, routeWait), sheetBody);
  registerBottomSheet();
  // Snap indices run from the bottom (0) to the top; the sheet reports where the finger left it.
  const SNAP_LOW = 0, SNAP_MID = 1, SNAP_TOP = 2;
  function openSheet(open) {
    grip.setAttribute('aria-expanded', String(open));
    try { sheet_.snapToPoint?.(open ? SNAP_TOP : SNAP_MID); } catch { /* not defined yet */ }
  }
  sheet_.addEventListener('snap-position-change', event => grip.setAttribute('aria-expanded', String(event?.detail?.snapIndex === SNAP_TOP)));
  for (const key of ['from', 'to']) inputs[key]?.addEventListener('focus', () => openSheet(true));

  el.append(
    // On this page the app's own header (logo + search pill) is hidden; this header takes its place in the same style.
    h('header', { class: ['metro-head', 'cm-frost', 'cm-header', 'tp-head'] },
      backButton('بازگشت', () => actions.back()),
      h('div', null, h('h1', null, 'جورین‌راه')),
      // The doors to the Mashhad metro and bus sections, right at the top of Besrah.
      h('nav', { class: 'tp-head-links', 'aria-label': 'بخش‌های جورین' },
        h('button', { type: 'button', class: 'tp-head-link', onClick: () => actions.go('metro') }, icon('tram_fill'), h('span', { text: 'مترو' })),
        h('button', { type: 'button', class: 'tp-head-link', onClick: () => actions.go('bus') }, icon('bus_fill'), h('span', { text: 'اتوبوس' })))),
    h('div', { class: 'tp-stage' }, map.el, navTop, recenterBtn, navBottom, rideDock),
    sheet_);
  drawChosen(); drawLocate(); drawSubmit(); drawOut(); ['from', 'to'].forEach(drawPick); drawOrigin(); setStep('from');
  // A destination handed over by another view (a Snapp Pay branch's or a food vendor's point): the map goes there, the
  // destination is set, any earlier trip is cleared, and the person chooses the origin (Snapp's order).
  const acceptDestination = to => {
    if (!to || !Number.isFinite(to.lat) || !Number.isFinite(to.lon) || to.lat < 24 || to.lat > 40.5 || to.lon < 43.5 || to.lon > 64) return false;
    const name = typeof to.name === 'string' && to.name.trim() ? to.name.trim().slice(0, 80) : 'مقصد انتخاب شده';
    S.from = null; S.gps = true; S.result = null; S.status = 'idle';
    S.step = 'to';   // so that choosing the destination does not jump past the origin
    mute++;
    try { choose('to', { lat: Math.round(to.lat * 1e5) / 1e5, lon: Math.round(to.lon * 1e5) / 1e5, name, precision: 'venue' }); setStep('from'); } finally { mute--; }
    syncView();
    map.recenter(S.to, 16);
    return true;
  };
  // The same place handed over as the ORIGIN (a shop or restaurant asked «مبدأ» in the route choice): the origin is set,
  // any earlier trip and destination are cleared, and the person chooses where to go.
  const acceptOrigin = from => {
    if (!from || !Number.isFinite(from.lat) || !Number.isFinite(from.lon) || from.lat < 24 || from.lat > 40.5 || from.lon < 43.5 || from.lon > 64) return false;
    const name = typeof from.name === 'string' && from.name.trim() ? from.name.trim().slice(0, 80) : 'مبدأ انتخاب شده';
    S.to = null; S.result = null; S.status = 'idle';
    S.step = 'from';
    mute++;
    try { choose('from', { lat: Math.round(from.lat * 1e5) / 1e5, lon: Math.round(from.lon * 1e5) / 1e5, name, precision: 'venue' }, { auto: true }); } finally { mute--; }
    syncView();
    map.recenter(S.from, 16);
    return true;
  };
  // «از جورین بپرس» hands over place names as typed; they fill the fields and run the usual place search, the person picks.
  const prefill = (key, text) => {
    if (typeof text !== 'string' || !text.trim() || !inputs[key]) return false;
    const value = text.trim().slice(0, 60);
    inputs[key].value = value; S.pick[key].q = value; search(key);
    return true;
  };
  // Opening Jorin's map: it goes to where the person is (as Tapsi does), the pin on them and their street in the box.
  // The origin stays «my current position» until they confirm or pick another; a refusal is quiet (the city centre stays).
  // `toNext`: the home card «کجا می روید؟ … از موقعیت فعلی شما» promises the destination question with the origin at the
  // person's position. When the position is found the origin is set to it and the page moves on to the destination;
  // otherwise it stays on the origin step (Snapp's order), as on every other entry. No keyboard is raised over the map.
  async function centerOnMe({ toNext = false } = {}) {
    if (S.step !== 'from' || S.from || (S.denials ?? 0) > 0 || setting('mapLocate') === false) return;
    S.touched = false;
    try {
      const c = await resolveUserCoords(tg());
      if (S.touched || S.step !== 'from' || S.from) return;   // the person moved the map or chose meanwhile
      const at = { lat: Math.round(c.latitude * 1e5) / 1e5, lon: Math.round(c.longitude * 1e5) / 1e5 };
      S.here = at;
      if (toNext) {
        S.from = { ...at, name: 'موقعیت من', precision: 'gps' }; S.gps = false;
        drawChosen(); drawSubmit(); drawOrigin(); setStep('to');
        map.recenter?.(at, TRIP_ZOOM.here, { animate: true }); map.redraw?.();
        return;
      }
      map.recenter?.(at, TRIP_ZOOM.here, { animate: true }); map.redraw?.();
    } catch (error) { if (error?.kind === 'denied') S.denials = (S.denials ?? 0) + 1; }
  }
  return { applyViewToken, viewToken: stepToken, el, onShow(options) { fillSelect('from'); fillSelect('to'); drawPlaces(); map.setBusStops?.(setting('mapTransit') !== false); map.start(); stopCars(); startCars();
    // Coming back through Back/Forward: the entry says which step it was.
    if (options?.restoring) { applyViewToken(options.viewToken ?? null); return; }
    assistantPriority = ['time','walk','cost','balanced'].includes(options?.assistantPriority) ? options.assistantPriority : undefined;
    syncView({ replace: true });   // a fresh entry for a page that kept its step: the entry takes the step it shows
    if (S.liveRide?.request.live) return;   // a ride is running: the map stays on it
    if (acceptDestination(options?.to)) return;
    if (acceptOrigin(options?.from)) return;
    if (!options?.fromText) centerOnMe({ toNext: options?.focus === 'to' && !options?.toText });
    const from = prefill('from', options?.fromText), to = prefill('to', options?.toText);
    if (from) { S.gps = false; drawChosen(); drawSubmit(); drawOrigin(); }   // a typed origin replaces «my location»
    // Snapp's order holds on every entry: the origin first. An origin typed in «از جورین بپرس» moves on to the destination,
    // and so does the home card once the person's position is found (centerOnMe above).
    if (from) setStep('to');
    if (to && from) inputs.to?.focus?.(); }, onHide() { assistantPriority = undefined; cancelPendingTrip(); stopCars(); stopFollow(); map.stop(); if (scanStarted) { scanStarted = false; scanMap.stop(); } tripController?.abort(); for (const k of ['from', 'to']) { controllers[k]?.abort(); clearTimeout(timers[k]); } } };
}
