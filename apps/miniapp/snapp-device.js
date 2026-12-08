// Snapp from the person's own phone. Inside the Besrah Android app (window.BesrahNative.snappRequest) the SMS-code login
// and the ride prices and requests go straight from the phone to Snapp over the person's own connection: the phone number, the code
// and the session never pass through Besrah's server. Browsers and Telegram cannot do this (Snapp's API does not allow
// other sites), so there the same calls go through api/snapp/* with the session still kept on the device.
// Same requests and answers as packages/core/src/providers/snapp.ts.
import { ApiError } from './api.js';

const CAPTCHA_REQUIRED = { 2001: 'numeric', 2002: 'alphabetic', 2003: 'alphanumeric', 2201: 'numeric', 2202: 'alphabetic', 2203: 'alphanumeric' };
const CAPTCHA_WRONG = new Set([2101, 2102, 2103]);
const CAPTCHA_TYPES = ['numeric', 'alphabetic', 'alphanumeric'];
/** Every Snapp ride type except intercity (31), which also needs a passenger count and a bidding choice. */
export const requestableService = id => Number.isInteger(id) && id > 0 && id < 1000 && id !== 31;
const fail = (kind, reason, status = 0) => Object.assign(new ApiError(kind), { reason, status });

let seq = 0;
const waiting = new Map();
/** One native request; resolves { status, body } (status 0 = no connection). */
export function nativeSnapp(native, key, body, bearer = '', extra = '', timeoutMs = 20000) {
  return new Promise(resolve => {
    const id = `s${++seq}`;
    const timer = setTimeout(() => { waiting.delete(id); resolve({ status: 0, body: null }); }, timeoutMs);
    timer.unref?.();
    waiting.set(id, { resolve, timer });
    const w = globalThis.window ?? globalThis;
    w.__besrahSnappDone ??= (doneId, status, text) => {
      const job = waiting.get(doneId); if (!job) return;
      clearTimeout(job.timer); waiting.delete(doneId);
      let parsed = null; try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
      job.resolve({ status: Number(status) || 0, body: parsed });
    };
    try { native.snappRequest(id, key, body ? JSON.stringify(body) : '', bearer, extra); }
    catch { clearTimeout(timer); waiting.delete(id); resolve({ status: 0, body: null }); }
  });
}

// ── The requested ride: same reading as parseRide in packages/core/src/providers/snapp.ts. ──
export const RIDE_PHASE = { 1: 'searching', 2: 'accepted', 3: 'arrived', 4: 'boarded', 5: 'finished', 6: 'cancelled', 7: 'cancelled_by_driver', 8: 'cancelled', 9: 'no_driver', 10: 'failed',
  11: 'cancelled', 12: 'boarded', 13: 'cancelled', 14: 'finished', 15: 'finished', 16: 'boarded', 17: 'boarded', 18: 'searching', 19: 'cancelled', 20: 'finished', 21: 'finished' };
/**
 * Snapp's own reason when it refuses something (e.g. an unpaid debt, a ride already running, a service not offered here):
 * the first Persian sentence in its usual answer fields, cleaned and short; null when there is none.
 */
export function snappMessage(body) {
  if (!body || typeof body !== 'object') return null;
  const d = body.data && typeof body.data === 'object' ? body.data : {};
  const first = list => (Array.isArray(list) ? list[0]?.message ?? list[0] : null);
  for (const v of [body.message, d.message, body.error?.message, d.error?.message, body.error, d.error, first(body.errors), first(d.errors), body.title, d.title, body.description, d.description]) {
    const t = typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    if (t && /[؀-ۿ]/.test(t)) return t;
  }
  return null;
}
/** Phases after which nothing changes any more: polling stops. */
export const RIDE_DONE = new Set(['finished', 'cancelled', 'cancelled_by_driver', 'no_driver', 'failed']);
export const cancelStep = state => (state === 1 || state === 18 ? 'waiting' : state === 2 || state === 3 ? 'inride' : null);
const shortText = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 140) : '');
/** Snapp's waiting messages (e.g. how many drivers the request went to) from its event stream; same as in core. */
export function waitingMessages(events, rideId) {
  const list = events?.data?.events ?? events?.events;
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const e of list.slice(0, 30)) {
    if (e?.type !== 'passenger_waiting_message' || (rideId && e?.data?.ride_id && String(e.data.ride_id) !== rideId)) continue;
    for (const m of Array.isArray(e?.data?.messages) ? e.data.messages.slice(0, 5) : []) { const t = shortText(m); if (t && !out.includes(t)) out.push(t); }
  }
  return out;
}
export function parseRide(body, events = null) {
  const root = body?.data ?? body;
  const ride = root?.ride ?? root?.started_ride ?? null;
  const info = ride?.ride_info;
  if (!ride || !info || typeof info !== 'object') return { phase: 'none', state: null, rideId: null, driver: null, messages: [], price: null };
  const state = Number.isInteger(info.current_state) ? info.current_state : null;
  const d = ride.driver;
  const plate = typeof d?.plate_number_url === 'string' && /^https:\/\/[a-z0-9.-]*snapp[a-z0-9.-]*\//i.test(d.plate_number_url) ? d.plate_number_url.slice(0, 300) : null;
  return {
    phase: state === null ? 'unknown' : RIDE_PHASE[state] ?? 'unknown', state,
    rideId: typeof info.ride_id === 'string' || typeof info.ride_id === 'number' ? String(info.ride_id).slice(0, 64) : null,
    driver: d !== null && typeof d === 'object' && state !== null && state >= 2 ? { name: shortText(d.driver_name) || null, vehicle: shortText(d.vehicle_model) || null, plateImage: plate } : null,
    messages: waitingMessages(events, typeof info.ride_id === 'string' || typeof info.ride_id === 'number' ? String(info.ride_id) : null),
    price: Number.isFinite(info.final_price) ? Math.round(info.final_price) : null,
  };
}

/** Snapp's price slider («فلکسی»), read as Snapp's own app does; same as parseFlexi in packages/core. */
export const validFlexiStep = v => Number.isInteger(v) && Math.abs(v) <= 1000;
export function parseFlexi(f) {
  if (!f || f.is_upfront_enabled !== true || !Array.isArray(f.prices)) return null;
  // As Snapp's app: every price Snapp sends (no range limit on steps), low to high, the default step clamped to the ends.
  const steps = [];
  for (const p of f.prices.slice(0, 100)) {
    if (validFlexiStep(p?.step) && typeof p.final === 'number' && p.final > 0 && !steps.some(q => q.step === p.step)) {
      steps.push({ step: p.step, priceToman: Math.round(p.final / 10) });
    }
  }
  if (steps.length < 2) return null;
  steps.sort((a, b) => a.step - b.step);
  const first = steps[0].step, last = steps[steps.length - 1].step, w = typeof f.config?.default_step === 'number' ? f.config.default_step : 0;
  const c = first <= last ? Math.min(last, Math.max(first, w)) : Math.min(first, Math.max(last, w));
  return { steps, defaultStep: steps.reduce((best, p) => (Math.abs(p.step - c) < Math.abs(best - c) ? p.step : best), first) };
}

export function parsePrice(body) {
  const data = body?.data;
  if (!data || !Array.isArray(data.services)) return null;
  const services = [];
  for (const s of data.services.slice(0, 20)) {
    const id = typeof s?.id === 'number' ? s.id : null, name = typeof s?.info?.name === 'string' ? s.info.name.trim().slice(0, 40) : '';
    if (id === null || !name) continue;
    const flexi = parseFlexi(s.flexi);
    const base = typeof s.price?.final === 'number' && s.price.final > 0 ? Math.round(s.price.final / 10) : null;
    const priceToman = flexi ? flexi.steps.find(p => p.step === flexi.defaultStep).priceToman : base;
    const eta = Array.isArray(s.estimation?.eta) && typeof s.estimation.eta[0] === 'number' ? s.estimation.eta[0] : null;
    const lower = typeof s.price?.final_lower === 'number' && s.price.final_lower > 0 ? Math.round(s.price.final_lower / 10) : null;
    const arriveAt = Array.isArray(s.estimation?.time_to_arrive) && typeof s.estimation.time_to_arrive[0] === 'string' && /^\d{1,2}:\d{2}$/.test(s.estimation.time_to_arrive[0]) ? s.estimation.time_to_arrive[0] : null;
    services.push({ id, name, description: typeof s.info?.description === 'string' ? s.info.description.trim().slice(0, 60) : '',
      priceToman, etaMin: eta, enabled: s.enabled !== false && priceToman !== null, ...(flexi ? { flexi } : {}),
      surged: Array.isArray(s.properties) && s.properties.includes('surged'),
      ...(lower !== null && priceToman !== null && lower < priceToman ? { priceLowerToman: lower } : {}), ...(arriveAt ? { arriveAt } : {}) });
  }
  return { services, ttlS: typeof data.ttl === 'number' && data.ttl > 0 ? Math.min(600, Math.round(data.ttl)) : 120 };
}

export const normalizePhone = raw => {
  const d = String(raw ?? '').replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06f0)).replace(/[\s\-()]/g, '');
  const m = /^(?:\+98|0098|98|0)?(9\d{9})$/.exec(d);
  return m ? `+98${m[1]}` : null;
};
const uuid = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

/** The api object with Snapp's login and price calls made by the phone itself; candidates stay on the server (OSM). */
// ── What a linked account adds (read-only): same parsers as packages/core/src/providers/snapp-account.ts. ──
const acText = (v, n = 140) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n) : '');
const acNum = v => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const acIran = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 24 && lat <= 40.5 && lon >= 43.5 && lon <= 64;
const r5 = x => Math.round(x * 1e5) / 1e5;
const KIND = {
  hospital: ['بیمارستان', 'hospital'], university: ['دانشگاه', 'university'], college: ['دانشکده', 'university'], school: ['مدرسه', 'school'],
  kindergarten: ['مهدکودک', 'school'], clinic: ['درمانگاه', 'clinic'], doctors: ['مطب', 'clinic'], dentist: ['دندان‌پزشکی', 'clinic'],
  pharmacy: ['داروخانه', 'pharmacy'], police: ['پلیس', 'police'], fire_station: ['آتش‌نشانی', 'fire'], bus_station: ['ایستگاه اتوبوس', 'bus_station'],
  bus_stop: ['ایستگاه اتوبوس', 'bus_station'], station: ['ایستگاه', 'station'], subway_entrance: ['ورودی مترو', 'station'], aerodrome: ['فرودگاه', 'airport'],
  place_of_worship: ['مکان مذهبی', 'mosque'], park: ['بوستان', 'park'], garden: ['باغ', 'park'], neighbourhood: ['محله', 'place'], suburb: ['محله', 'place'],
  quarter: ['محله', 'place'], city: ['شهر', 'place'], town: ['شهر', 'place'], village: ['روستا', 'place'], mall: ['مرکز خرید', 'mall'],
  marketplace: ['بازار', 'market'], supermarket: ['فروشگاه', 'shop'], hotel: ['هتل', 'hotel'], guest_house: ['اقامتگاه', 'hotel'],
  restaurant: ['رستوران', 'food'], fast_food: ['فست‌فود', 'food'], cafe: ['کافه', 'food'], bank: ['بانک', 'bank'], atm: ['خودپرداز', 'bank'],
  fuel: ['جایگاه سوخت', 'fuel'], parking: ['پارکینگ', 'parking'], library: ['کتابخانه', 'library'], museum: ['موزه', 'museum'],
  cinema: ['سینما', 'cinema'], theatre: ['تئاتر', 'cinema'], townhall: ['شهرداری', 'gov'], courthouse: ['دادگستری', 'gov'], post_office: ['اداره پست', 'post'],
  sports_centre: ['مجموعه ورزشی', 'sport'], stadium: ['ورزشگاه', 'sport'], office: ['اداره', 'office'], government: ['اداره دولتی', 'gov'],
};
const GROUP = { highway: ['خیابان', 'place'], shop: ['فروشگاه', 'shop'], office: ['اداره', 'office'], building: ['ساختمان', 'place'],
  leisure: ['تفریحی', 'park'], tourism: ['گردشگری', 'museum'], healthcare: ['درمانی', 'clinic'], place: ['محله', 'place'], landuse: ['محدوده', 'place'] };
export function kindOf(type) {
  const [group = '', value = ''] = typeof type === 'string' ? type.split(':') : [];
  const k = KIND[value] ?? GROUP[group] ?? ['مکان', 'place'];
  return { category: k[0], icon: k[1] };
}
const HIDDEN = new Set(['smapp:autocorrection', 'smapp:suggestion']);
export function parseMapSearch(body, limit = 10) {
  const out = [];
  for (const p of (Array.isArray(body?.predictions) ? body.predictions : []).slice(0, 40)) {
    if (!p || typeof p !== 'object' || HIDDEN.has(p.type)) continue;
    const lat = acNum(p.location?.latitude), lon = acNum(p.location?.longitude);
    const name = acText(p.structured_formatting?.main_text, 80) || acText(p.name, 80);
    if (!name || !acIran(lat, lon)) continue;
    const gates = [];
    for (const g of Array.isArray(p.gateways) ? p.gateways.slice(0, 6) : []) {
      const glat = acNum(g?.location?.latitude), glon = acNum(g?.location?.longitude), gname = acText(g?.name, 60);
      if (gname && acIran(glat, glon)) gates.push({ name: gname, lat: r5(glat), lon: r5(glon) });
    }
    const d = acNum(p.distance);
    out.push({ name, lat: r5(lat), lon: r5(lon), precision: 'poi', source: 'snapp_map', ...kindOf(p.type),
      area: acText(p.structured_formatting?.secondary_text, 120) || acText(p.description, 120) || null,
      distanceM: Number.isFinite(d) && d >= 0 ? Math.round(d) : null, gates });
    if (out.length >= limit) break;
  }
  return out;
}
export function parseSavedPlaces(body) {
  const out = [];
  for (const p of (Array.isArray(body?.data?.places) ? body.data.places : []).slice(0, 30)) {
    const lat = acNum(p?.location?.lat), lon = acNum(p?.location?.lng), name = acText(p?.name, 32);
    if (name && acIran(lat, lon)) out.push({ name, lat: r5(lat), lon: r5(lon), address: acText(p.location?.formatted_address, 120) || acText(p.detailed_address, 120) || null });
  }
  return out;
}
export function parseHeadsup(body) {
  const d = body?.data?.progress_display ?? body?.data;
  const title = acText(d?.title, 160), content = acText(d?.content, 300);
  if (!title && !content) return null;
  const p = acNum(d?.progress);
  return { title, content, progress: Number.isFinite(p) && p >= 0 && p <= 100 ? Math.round(p) : null };
}
export function parseDriverInfo(body) {
  const d = body?.data?.driver_info;
  if (!d || typeof d !== 'object') return null;
  const r = acNum(d.rating);
  const badges = (Array.isArray(d.driver_badge?.badges) ? d.driver_badge.badges : []).map(b => acText(b?.title, 40)).filter(Boolean).slice(0, 4);
  return { rating: Number.isFinite(r) && r > 0 && r <= 5 ? Math.round(r * 10) / 10 : null, rides: acText(d.finish_rides, 20) || null, tenure: acText(d.age, 30) || null, badges };
}
/** The accepted driver's live position: same as parseDriverLocation in snapp-account.ts. */
export function parseDriverLocation(body) {
  const d = body?.data ?? body, l = d?.location;
  const lat = acNum(l?.lat), lon = acNum(l?.lng);
  if (!acIran(lat, lon)) return null;
  const b = acNum(l?.bearing), t = acNum(l?.timestamp);
  return { lat: r5(lat), lon: r5(lon), bearing: Number.isFinite(b) && b >= 0 && b <= 360 ? Math.round(b) : null,
    eta: acText(d?.eta?.formatted, 40) || null, etaS: acEta(d?.eta?.value), timestamp: Number.isFinite(t) && t > 0 ? t : null };
}
const acEta = v => { const n = acNum(v); return Number.isFinite(n) && n >= 0 && n < 4 * 3600 ? Math.round(n) : null; };

/** Cars around a point and a gated area's boarding gates: same as parseNearby in snapp-account.ts. */
export const SNAPP_VEHICLE_LABEL = { 1: 'اسنپ', 2: 'اکوپلاس', 5: 'باکس', 7: 'موتور', 9: 'رُز', 18: 'موتور اشتراکی', 24: 'اشتراکی' };
const metres = (a, b) => {
  const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
};
export function parseNearby(body, at) {
  const d = body?.data ?? body;
  if (!d || !Array.isArray(d.service_types)) return null;
  const services = [], cars = [];
  for (const g of d.service_types.slice(0, 20)) {
    const type = acNum(g?.type);
    if (!Number.isInteger(type) || g?.is_enabled === false || !Array.isArray(g?.vehicles)) continue;
    let count = 0, nearest = Infinity;
    for (const v of g.vehicles.slice(0, 60)) {
      const lat = acNum(v?.lat), lon = acNum(v?.lng);
      if (!acIran(lat, lon)) continue;
      const b = acNum(v?.bearing), m = metres(at, { lat, lon });
      count++; nearest = Math.min(nearest, m);
      cars.push({ lat: r5(lat), lon: r5(lon), bearing: Number.isFinite(b) && b >= 0 && b <= 360 ? Math.round(b) : null, type, m });
    }
    if (count) services.push({ type, label: SNAPP_VEHICLE_LABEL[type] ?? 'دیگر', count, nearestM: nearest });
  }
  cars.sort((a, b) => a.m - b.m);
  const a = d.area_gate_ways;
  const gates = Array.isArray(a?.gates) ? a.gates.slice(0, 8).map(g => ({ name: acText(g?.name, 60), lat: acNum(g?.coordinates?.[1]), lon: acNum(g?.coordinates?.[0]) }))
    .filter(g => g.name && acIran(g.lat, g.lon)).map(g => ({ ...g, lat: r5(g.lat), lon: r5(g.lon) })) : [];
  return { services: services.sort((x, y) => x.nearestM - y.nearestM), cars: cars.slice(0, 40).map(({ m, ...c }) => c),
    area: gates.length && acText(a?.name, 80) ? { name: acText(a.name, 80), gates } : null };
}
/* Same as the account parsers in snapp-account.ts (rating, debt, vouchers, points, history, super-app search). */
const intOf = v => { const n = acNum(typeof v === 'string' ? v.replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0)).replace(/[,٬\s]/g, '') : v); return Number.isFinite(n) ? Math.round(n) : null; };

/** GET api-base/v1/passenger/rating → data{rating:"4.7", badges[{title}]} */
export function parseRating(body) {
  const d = body?.data; if (!d) return null;
  const score = acNum(d.rating);
  const badges = Array.isArray(d.badges) ? d.badges.slice(0, 6).map((b) => acText(b?.name ?? b?.title, 40)).filter(Boolean) : [];
  return { score: Number.isFinite(score) && score >= 0 && score <= 5 ? Math.round(score * 10) / 10 : null, badges };
}
/** GET api-base/api/v1/passenger/totaldebt → data{total (rial), banned} */
export function parseDebt(body) {
  const d = body?.data; if (!d) return null;
  const rial = intOf(d.total_v2?.numeric_price ?? d.total);
  return rial === null ? null : { toman: Math.max(0, Math.round(rial / 10)), banned: d.banned === true };
}
/** GET api-base/v2/passenger/user/voucher/unseen → data{count, discount_count, reward_count} */
export function parseVouchers(body) {
  const d = body?.data; if (!d) return null;
  const c = intOf(d.count); if (c === null) return null;
  return { count: Math.max(0, c), discount: Math.max(0, intOf(d.discount_count) ?? 0), reward: Math.max(0, intOf(d.reward_count) ?? 0) };
}
/** GET api-loyalty/v1/user/point → data{point} */
export const parsePoints = body => { const p = intOf(body?.data?.point); return p === null || p < 0 ? null : p; };

/** GET api-base/v2/passenger/ride/history?page=N → past rides without names, addresses or drivers (status 5 finished, 6 cancelled; price in rial). */
export function parseHistory(body) {
  const rides = body?.data?.rides; if (!Array.isArray(rides)) return null;
  const out = [];
  for (const r of rides.slice(0, 30)) {
    const fl = acNum(r?.origin?.lat), fo = acNum(r?.origin?.lng), tl = acNum(r?.destination?.lat), to = acNum(r?.destination?.lng);
    const at = typeof r?.created_at === 'string' && !Number.isNaN(Date.parse(r.created_at)) ? new Date(r.created_at).toISOString() : null;
    if (!at || !acIran(fl, fo) || !acIran(tl, to) || r?.is_delivery === true) continue;
    const rial = intOf(r.final_price ?? r.price?.numeric_price);
    out.push({ at, finished: r.latest_ride_status === 5, service: acText(r?.service_type?.type, 6) || '1', priceToman: rial && rial > 0 ? Math.round(rial / 10) : null,
      from: { lat: r5(fl), lon: r5(fo) }, to: { lat: r5(tl), lon: r5(to) } });
  }
  return out;
}
const SUPER_HOSTS = /^(?:[a-z0-9-]+\.)*(?:snappfood\.ir|snapp\.market|snappshop\.ir|snapppay\.ir|snapp\.ir|snapp\.taxi)$/;
const safeUrl = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' && SUPER_HOSTS.test(x.hostname) ? x.toString().slice(0, 600) : null; } catch { return null; } };
/** POST superapp/homepage/v1/search/ventures → one search across Snappfood, SnappMarket, SnappShop and Snapp Pay (prices in toman). */
export function parseSuperSearch(body) {
  const m = body?.mixed ?? body?.data?.mixed; if (!m || !Array.isArray(m.search_items)) return null;
  const ventures = (Array.isArray(m.ventures_info) ? m.ventures_info : []).slice(0, 10).map(v => ({ slug: acText(v?.venture_slug, 20), name: acText(v?.venture_name, 30) })).filter(v => v.slug && v.name);
  const nameOf = new Map(ventures.map(v => [v.slug, v.name]));
  const items = [];
  for (const i of m.search_items.slice(0, 80)) {
    const price = intOf(i?.price_after_discount ?? i?.price), old = intOf(i?.price), title = acText(i?.title, 120), venture = acText(i?.venture_slug, 20);
    if (!title || !venture || price === null || price <= 0) continue;
    const disc = intOf(i?.discount) ?? 0;
    items.push({ venture, ventureName: nameOf.get(venture) ?? venture, title, priceToman: price, oldPriceToman: old !== null && old > price ? old : null,
      discountPct: disc > 0 && disc < 100 ? disc : 0, vendor: acText(i?.vendor_name, 80), ratings: Math.max(0, intOf(i?.number_of_rate) ?? 0),
      delivery: acText(i?.delivery_price, 30), badge: acText(i?.badge_text, 30), ad: i?.is_ad === true, url: safeUrl(i?.referral_url) });
  }
  return { ventures, items };
}

/** One past ride, with no names, addresses or driver: what the person paid between two points, and when. */

// ── One search across Snapp's services (Snappfood, SnappMarket, SnappShop, Snapp Pay) ──

const RIDE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function withDeviceSnapp(api, native, { now = () => Date.now() } = {}) {
  let config = null;
  const canRequestRide = (native.version?.() ?? 0) >= 3;
  // Older app builds cannot read the ride's state from the phone; then the server passes it through (session not kept).
  const canTrackRide = (native.version?.() ?? 0) >= 4;
  // Bridge 5 reads Snapp's map search, saved places, the cancel heads-up and the driver's rating from the phone.
  const canReadAccount = (native.version?.() ?? 0) >= 5;
  const canNearby = (native.version?.() ?? 0) >= 6;   // 6: Snapp's pickup pin (cars around, boarding gates)
  const canInsights = (native.version?.() ?? 0) >= 7; // 7: rating, debt, vouchers, points, ride history, super-app search
  async function accountGet(key, session, extra = '', body = null) {
    if (!session?.access) throw fail('unauthenticated', 'unauthorized', 401);
    const r = await nativeSnapp(native, key, body, session.access, extra);
    if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
    if (r.status === 429) throw fail('rate_limited', 'rate_limited', 429);
    if (r.status < 200 || r.status >= 300 || !r.body) throw fail('server', 'unavailable', r.status);
    return r.body;
  }
  const cfg = async () => (config ??= await api.snappConfig());
  const methods = new Map();            // phone -> { method, captchaType } Snapp gave with the code, memory only
  const attestation = c => ({ method: c ? c.type : 'skip', platform: c ? 'captcha' : 'skip' });
  const captchaBody = async c => (c ? { client_id: (await cfg()).captchaClient, solution: c.solution, ref_id: c.refId, type: c.type } : undefined);
  async function freshCaptcha(type, wrong = false) {
    const r = await nativeSnapp(native, 'captcha', null, '', `${type}/${(await cfg()).captchaClient}`);
    const d = r.body?.data ?? r.body;
    if (r.status !== 200 || typeof d?.image !== 'string' || typeof d?.ref_id !== 'string') throw fail('server', 'unavailable');
    return { status: 'captcha', wrong, captcha: { type, image: d.image, refId: d.ref_id } };
  }
  const captchaAnswer = code => freshCaptcha(CAPTCHA_REQUIRED[code] ?? CAPTCHA_TYPES[(code % 10) - 1] ?? 'numeric', CAPTCHA_WRONG.has(code));
  const codeOf = r => (typeof r.body?.status === 'number' ? r.body.status : r.status);
  let rideBusy = false, rideQuietUntil = 0;
  // A fresh access token from the refresh token (Snapp rotates both); throws «unauthenticated» when the link has ended.
  async function refreshed(s) {
    const c = await cfg();
    const f = await nativeSnapp(native, 'refresh', { grant_type: 'refresh_token', client_id: c.clientId, client_secret: c.clientSecret, device_id: s.deviceId, refresh_token: s.refresh });
    if (f.status !== 200 || typeof f.body?.access_token !== 'string') throw fail('unauthenticated', 'unauthorized', 401);
    return { access: f.body.access_token, refresh: typeof f.body.refresh_token === 'string' ? f.body.refresh_token : s.refresh, deviceId: s.deviceId };
  }
  return {
    ...api,
    deviceSnapp: true,
    snappRequestAvailable: canRequestRide,
    async snappRequest(from, to, serviceId, session, flexiStep) {
      if (!canRequestRide || !session?.access || !requestableService(serviceId) || (flexiStep !== undefined && !validFlexiStep(flexiStep))) throw fail('server', 'unavailable');
      // One ride request at a time from this phone, and none again for a short while after Snapp took one (as the server does).
      if (rideBusy || now() < rideQuietUntil) throw fail('rate_limited', 'in_flight', 429);
      rideBusy = true;
      try {
        const body = { origin_lat: from.lat, origin_lng: from.lon, destination_lat: to.lat, destination_lng: to.lon,
          service_type: serviceId, preferences: {}, is_paid_by_recipient: false, ...(flexiStep ? { flexi_step: flexiStep } : {}) };
        let s = session, rotated = null;
        let r = await nativeSnapp(native, 'ride', body, s.access);
        // 401/403: Snapp refused the stale access token, so no ride exists; a fresh token and one more try are safe.
        if (r.status === 401 || r.status === 403) {
          s = rotated = await refreshed(s);
          r = await nativeSnapp(native, 'ride', body, s.access);
          if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
        }
        const accepted = r.status === 204 || (r.status >= 200 && r.status < 300
          && r.body && typeof r.body === 'object' && !(r.body.status >= 400));
        if (!accepted) {
          const e = fail(r.status === 429 ? 'rate_limited' : 'server', r.status === 0 ? 'no_answer' : r.status === 429 ? 'rate_limited' : 'refused', r.status);
          const said = snappMessage(r.body);
          if (said) e.providerMessage = said;
          if (rotated) e.session = rotated;
          throw e;
        }
        rideQuietUntil = now() + 20_000;
        return { status: 'requested', ...(rotated ? { session: rotated } : {}) };
      } finally { rideBusy = false; }
    },
    async snappRideStatus(session) {
      if (!canTrackRide) return api.snappRideStatus(session);
      if (!session?.access) throw fail('unauthenticated', 'unauthorized', 401);
      const r = await nativeSnapp(native, 'ride-status', null, session.access);
      if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
      if (r.status === 429) throw fail('rate_limited', 'rate_limited', 429);
      if (r.status === 404 || r.status === 204) return parseRide(null);
      if (r.status < 200 || r.status >= 300) throw fail('server', 'unavailable', r.status);
      const ev = await nativeSnapp(native, 'ride-events', null, session.access);
      return parseRide(r.body, ev.status === 200 ? ev.body : null);
    },
    async snappRideCancel(session, rideId, state) {
      if (!canTrackRide) return api.snappRideCancel(session, rideId, state);
      const step = cancelStep(state);
      if (!session?.access || !step || !/^[A-Za-z0-9_-]{1,64}$/.test(String(rideId ?? ''))) throw fail('server', 'unavailable');
      const r = await nativeSnapp(native, 'ride-cancel', {}, session.access, `${rideId}/${step}`);
      if (r.status < 200 || r.status >= 300 || (r.body && r.body.status >= 400)) throw fail('server', 'unavailable', r.status);
      return { status: 'cancelled' };
    },
    async snappOtp(phone, captcha) {
      const cellphone = normalizePhone(phone);
      if (!cellphone) throw fail('server', 'bad_phone', 400);
      const r = await nativeSnapp(native, 'otp', { cellphone, attestation: attestation(captcha), extra_methods: [], captcha: await captchaBody(captcha) });
      if (r.status >= 200 && r.status < 300 && r.body) {
        methods.set(cellphone, { method: typeof r.body.method === 'string' ? r.body.method : null, captchaType: CAPTCHA_TYPES.includes(r.body.captcha_type) ? r.body.captcha_type : null });
        return { status: 'sent', ttlS: typeof r.body.ttl === 'number' ? r.body.ttl : null };
      }
      const code = codeOf(r);
      if (CAPTCHA_REQUIRED[code] || CAPTCHA_WRONG.has(code)) return captchaAnswer(code);
      throw fail(code === 429 ? 'rate_limited' : 'server', code === 429 ? 'rate_limited' : code === 400 ? 'bad_phone' : 'unavailable', r.status);
    },
    async snappVerify(phone, code, captcha) {
      const cellphone = normalizePhone(phone), token = String(code ?? '').replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06f0)).trim();
      if (!cellphone || !/^\d{4,6}$/.test(token)) throw fail('server', cellphone ? 'bad_code' : 'bad_phone', 400);
      // As in Snapp's web app: when Snapp said the code check needs a captcha, a fresh one comes first.
      const wants = methods.get(cellphone)?.captchaType;
      if (!captcha && wants) return freshCaptcha(wants);
      const c = await cfg(), deviceId = uuid();
      const r = await nativeSnapp(native, 'verify', { attestation: attestation(captcha), grant_type: methods.get(cellphone)?.method ?? 'sms', client_id: c.clientId, client_secret: c.clientSecret,
        cellphone, token, referrer: 'pwa', device_id: deviceId, captcha: await captchaBody(captcha) });
      if (r.status >= 200 && r.status < 300 && typeof r.body?.access_token === 'string' && typeof r.body?.refresh_token === 'string') {
        methods.delete(cellphone);
        return { status: 'linked', session: { access: r.body.access_token, refresh: r.body.refresh_token, deviceId }, phoneHint: cellphone.slice(-4) };
      }
      const st = codeOf(r);
      if (CAPTCHA_REQUIRED[st] || CAPTCHA_WRONG.has(st)) return captchaAnswer(st);
      throw fail(st === 429 ? 'rate_limited' : 'server', st === 429 ? 'rate_limited' : [400, 401, 1012, 1041].includes(st) ? 'wrong_code' : 'unavailable', r.status);
    },
    async snappPlaces(session, q, near, signal) {
      if (!canReadAccount) return api.snappPlaces(session, q, near, signal);
      const at = near && Number.isFinite(near.lat) && Number.isFinite(near.lon) ? `${near.lat.toFixed(5)},${near.lon.toFixed(5)}` : '';
      const qs = new URLSearchParams({ language: 'fa', input: String(q).slice(0, 80), ...(at ? { gps_location: at, origin_location: at } : {}) });
      // The map key comes from Besrah's config (from the environment), as the other Snapp web-app constants do.
      const mapKey = (await cfg()).mapKey;
      if (typeof mapKey !== 'string' || !/^[0-9a-f]{16,64}$/i.test(mapKey)) throw fail('server', 'unavailable');
      return { schemaVersion: 1, source: 'snapp_map', places: parseMapSearch(await accountGet('map-search', session, qs.toString(), { mapKey })) };
    },
    async snappSavedPlaces(session, signal) {
      if (!canReadAccount) return api.snappSavedPlaces(session, signal);
      return { schemaVersion: 1, places: parseSavedPlaces(await accountGet('saved-places', session)) };
    },
    async snappRideHeadsup(session, rideId) {
      if (!canReadAccount) return api.snappRideHeadsup(session, rideId);
      if (!RIDE_ID_RE.test(String(rideId ?? ''))) throw fail('server', 'unavailable');
      return { schemaVersion: 1, headsup: parseHeadsup(await accountGet('ride-headsup', session, String(rideId))) };
    },
    async snappDriverLocation(session, rideId) {
      if (!canReadAccount) return api.snappDriverLocation(session, rideId);
      if (!session?.access || !RIDE_ID_RE.test(String(rideId ?? ''))) throw fail('server', 'unavailable');
      const r = await nativeSnapp(native, 'ride-driver-location', null, session.access, String(rideId));
      if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
      if (r.status === 404 || r.status === 204) return { schemaVersion: 1, location: null };
      if (r.status < 200 || r.status >= 300) throw fail('server', 'unavailable', r.status);
      return { schemaVersion: 1, location: parseDriverLocation(r.body) };
    },
    async snappAccountSummary(session, pages = 0, signal) {
      if (!canInsights) return api.snappAccountSummary(session, pages, signal);
      if (!session?.access) throw fail('server', 'unavailable');
      const get = async (key, parse, extra = '') => {
        const r = await nativeSnapp(native, key, null, session.access, extra);
        if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
        return r.status >= 200 && r.status < 300 ? parse(r.body) : null;
      };
      const [rating, debt, vouchers, points] = await Promise.all([get('rating', parseRating), get('debt', parseDebt), get('vouchers', parseVouchers), get('points', parsePoints)]);
      const n = Math.max(0, Math.min(4, Number(pages) || 0)), hist = [];
      for (let i = 1; i <= n; i++) hist.push(...((await get('history', parseHistory, String(i))) ?? []));
      return { schemaVersion: 1, summary: { rating, debt, vouchers, points }, rides: hist };
    },
    async snappSuperSearch(session, q, at, signal) {
      if (!canInsights) return api.snappSuperSearch(session, q, at, signal);
      if (!session?.access || !Number.isFinite(at?.lat) || !Number.isFinite(at?.lon)) throw fail('server', 'unavailable');
      const id = uuid();
      const r = await nativeSnapp(native, 'super-search', { location: { lat: at.lat, long: at.lon }, keyword: String(q).slice(0, 60), query_id: id }, session.access);
      if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
      const parsed = r.status >= 200 && r.status < 300 ? parseSuperSearch(r.body) : null;
      if (!parsed) throw fail('server', 'unavailable', r.status);
      return { schemaVersion: 1, ...parsed };
    },
    async snappNearby(session, at, signal) {
      if (!canNearby) return api.snappNearby(session, at, signal);
      if (!session?.access || !Number.isFinite(at?.lat) || !Number.isFinite(at?.lon)) throw fail('server', 'unavailable');
      const r = await nativeSnapp(native, 'nearby', { formatted_address: 0, lat: at.lat, lng: at.lon, service_type: 1, vehicles: 1, pickup_suggestions: 0 }, session.access);
      if (r.status === 401 || r.status === 403) throw fail('unauthenticated', 'unauthorized', r.status);
      if (r.status < 200 || r.status >= 300) throw fail('server', 'unavailable', r.status);
      return { schemaVersion: 1, nearby: parseNearby(r.body, at) };
    },
    async snappRideDriver(session, rideId) {
      if (!canReadAccount) return api.snappRideDriver(session, rideId);
      if (!RIDE_ID_RE.test(String(rideId ?? ''))) throw fail('server', 'unavailable');
      return { schemaVersion: 1, driver: parseDriverInfo(await accountGet('ride-driver', session, String(rideId))) };
    },
    async snappPrice(from, to, session) {
      if (!session) throw fail('server', 'no_shared_session', 503);
      const body = { points: [{ lat: String(from.lat), lng: String(from.lon) }, { lat: String(to.lat), lng: String(to.lon) }], price_ride_recom: false, options: {}, locale: 'fa', os: 6, version: 0 };
      let s = session, rotated = null;
      let r = await nativeSnapp(native, 'price', body, s.access);
      if (r.status === 401 || r.status === 403) {
        s = rotated = await refreshed(s);
        r = await nativeSnapp(native, 'price', body, s.access);
      }
      if (r.status === 429) throw fail('rate_limited', 'rate_limited', 429);
      const parsed = r.status === 200 ? parsePrice(r.body) : null;
      if (!parsed) throw fail('server', 'unavailable', r.status);
      return { schemaVersion: 1, source: 'snapp_live', sessionKind: 'user', viaDevice: true, retrievedAt: new Date(now()).toISOString(), ttlS: parsed.ttlS, services: parsed.services, ...(rotated ? { session: rotated } : {}) };
    },
  };
}
