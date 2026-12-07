// What a linked Snapp account adds beyond prices and rides, read the way Snapp's passenger web app reads it (checked live
// on the owner's account, 2026-12-07; see docs/providers/SNAPP-PASSENGER-API-2026-12.md):
//  - Snapp's map place search (the same search as in Snapp's app: OSM-based, with entrance gates of large places),
//  - the account's saved places, to bring into «آدرس‌های من»,
//  - before cancelling: Snapp's heads-up (how far the driver has come),
//  - after a driver accepts: the driver's rating and finished rides, and the driver's live position and arrival time.
// Pure parsers; the calls are in snapp.ts (server pass-through) and apps/miniapp/snapp-device.js (from the phone).

// Snapp's map search key is public in its web app (VITE_API_SMAPP_KEY) but, like the other web-app constants, comes from the
// environment (BESRAH_SNAPP_MAP_KEY), not the repository. The search also needs the person's session.
export const SNAPP_MAP_SEARCH = 'https://api.snappmaps.ir/client-search/v1/v2/place/autocomplete/json';

const text = (v: unknown, n = 140) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n) : '');
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const inIran = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 24 && lat <= 40.5 && lon >= 43.5 && lon <= 64;
const round5 = (x: number) => Math.round(x * 1e5) / 1e5;

// Snapp gives the OSM tag of each result ("amenity:hospital"); the same kinds our own place index uses.
const KIND: Record<string, [label: string, icon: string]> = {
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
const GROUP: Record<string, [string, string]> = { highway: ['خیابان', 'place'], shop: ['فروشگاه', 'shop'], office: ['اداره', 'office'], building: ['ساختمان', 'place'],
  leisure: ['تفریحی', 'park'], tourism: ['گردشگری', 'museum'], healthcare: ['درمانی', 'clinic'], place: ['محله', 'place'], landuse: ['محدوده', 'place'] };
export function kindOf(type: unknown): { category: string; icon: string } {
  const [group = '', value = ''] = typeof type === 'string' ? type.split(':') : [];
  const k = KIND[value] ?? GROUP[group] ?? ['مکان', 'place'];
  return { category: k[0], icon: k[1] };
}

export interface SnappGate { name: string; lat: number; lon: number }
export interface SnappMapPlace {
  name: string; lat: number; lon: number; precision: 'poi'; source: 'snapp_map';
  category: string; icon: string; area: string | null; distanceM: number | null;
  /** Named entrances of large places (hospital, university gates), as Snapp's map knows them. */
  gates: SnappGate[];
}
const HIDDEN = new Set(['smapp:autocorrection', 'smapp:suggestion']);   // Snapp's app drops these too

export function parseMapSearch(body: any, limit = 10): SnappMapPlace[] {
  const list = Array.isArray(body?.predictions) ? body.predictions : [];
  const out: SnappMapPlace[] = [];
  for (const p of list.slice(0, 40)) {
    if (!p || typeof p !== 'object' || HIDDEN.has(p.type)) continue;
    const lat = num(p.location?.latitude), lon = num(p.location?.longitude);
    const name = text(p.structured_formatting?.main_text, 80) || text(p.name, 80);
    if (!name || !inIran(lat, lon)) continue;
    const gates: SnappGate[] = [];
    for (const g of Array.isArray(p.gateways) ? p.gateways.slice(0, 6) : []) {
      const glat = num(g?.location?.latitude), glon = num(g?.location?.longitude), gname = text(g?.name, 60);
      if (gname && inIran(glat, glon)) gates.push({ name: gname, lat: round5(glat), lon: round5(glon) });
    }
    const d = num(p.distance);
    out.push({ name, lat: round5(lat), lon: round5(lon), precision: 'poi', source: 'snapp_map', ...kindOf(p.type),
      area: text(p.structured_formatting?.secondary_text, 120) || text(p.description, 120) || null,
      distanceM: Number.isFinite(d) && d >= 0 ? Math.round(d) : null, gates });
    if (out.length >= limit) break;
  }
  return out;
}

export interface SnappSavedPlace { name: string; lat: number; lon: number; address: string | null }
/** GET /api-base/v2/passenger/place → data.places[{ name, location{ lat, lng, formatted_address } }]. */
export function parseSavedPlaces(body: any): SnappSavedPlace[] {
  const list = Array.isArray(body?.data?.places) ? body.data.places : [];
  const out: SnappSavedPlace[] = [];
  for (const p of list.slice(0, 30)) {
    const lat = num(p?.location?.lat), lon = num(p?.location?.lng), name = text(p?.name, 32);
    if (!name || !inIran(lat, lon)) continue;
    out.push({ name, lat: round5(lat), lon: round5(lon), address: text(p.location?.formatted_address, 120) || text(p.detailed_address, 120) || null });
  }
  return out;
}

export interface CancelHeadsup { title: string; content: string; progress: number | null }
/** GET /api-base/v3/passenger/ride/{id}/cancellation-headsup → what Snapp tells the passenger before cancelling. */
export function parseHeadsup(body: any): CancelHeadsup | null {
  const d = body?.data?.progress_display ?? body?.data;
  const title = text(d?.title, 160), content = text(d?.content, 300);
  if (!title && !content) return null;
  const p = num(d?.progress);
  return { title, content, progress: Number.isFinite(p) && p >= 0 && p <= 100 ? Math.round(p) : null };
}

export interface DriverInfo { rating: number | null; rides: string | null; /** time with Snapp as Snapp words it («۳ سال و ۱۲ ماه») */ tenure: string | null; badges: string[] }
/** GET /api/v1/passenger/ride/{id}/extra-info → data.driver_info (rating, finished rides, badges). The photo is not kept. */
export function parseDriverInfo(body: any): DriverInfo | null {
  const d = body?.data?.driver_info;
  if (!d || typeof d !== 'object') return null;
  const r = num(d.rating);
  const badges = (Array.isArray(d.driver_badge?.badges) ? d.driver_badge.badges : []).map((b: any) => text(b?.title, 40)).filter(Boolean).slice(0, 4);
  return { rating: Number.isFinite(r) && r > 0 && r <= 5 ? Math.round(r * 10) / 10 : null, rides: text(d.finish_rides, 20) || null, tenure: text(d.age, 30) || null, badges };
}

/** Snapp's live driver position host (its web app's "murche" client) and path. */
export const SNAPP_LOCATIONS = 'https://locations.snapp.site';
export interface DriverLocation { lat: number; lon: number; /** degrees clockwise from north, when Snapp gives it */ bearing: number | null; /** Snapp's own words («۵ دقیقه») */ eta: string | null;
  /** the same arrival time in seconds (eta.value), for a clock time */ etaS: number | null; timestamp: number | null }
/**
 * GET locations.snapp.site/v4/passenger/ride/{id}/driver-location → data{ location{ lat, lng, bearing, accuracy, timestamp }, eta{ formatted }, state, ride_id }
 * (as Snapp's web app reads it; it polls every `location_interval` seconds). null when Snapp has no position (yet).
 */
export function parseDriverLocation(body: any): DriverLocation | null {
  const d = body?.data ?? body;
  const l = d?.location;
  const lat = num(l?.lat), lon = num(l?.lng);
  if (!inIran(lat, lon)) return null;
  const b = num(l?.bearing), t = num(l?.timestamp);
  return { lat: round5(lat), lon: round5(lon), bearing: Number.isFinite(b) && b >= 0 && b <= 360 ? Math.round(b) : null,
    eta: text(d?.eta?.formatted, 40) || null, etaS: etaSeconds(d?.eta?.value), timestamp: Number.isFinite(t) && t > 0 ? t : null };
}
const etaSeconds = (v: unknown) => { const n = num(v); return Number.isFinite(n) && n >= 0 && n < 4 * 3600 ? Math.round(n) : null; };

// ── Cars around a point (what Snapp's map draws only when zoomed past 14.5, and never counts) ──
/** Snapp's service types as its price answer names them (categories: car 1, 24, 2; bike 7, 18; box 5). */
export const SNAPP_VEHICLE_LABEL: Record<number, string> = { 1: 'اسنپ', 2: 'اکوپلاس', 5: 'باکس', 7: 'موتور', 9: 'رُز', 18: 'موتور اشتراکی', 24: 'اشتراکی' };
export interface NearbyCars {
  /** per service type that has cars: how many and how far the nearest one is (metres, straight line) */
  services: Array<{ type: number; label: string; count: number; nearestM: number }>;
  /** the cars themselves for the map (no ids), nearest first, at most 40 */
  cars: Array<{ lat: number; lon: number; bearing: number | null; type: number }>;
  /** an area where Snapp lets passengers board only at certain gates (e.g. the Haram), with those gates */
  area: { name: string; gates: Array<{ name: string; lat: number; lon: number }> } | null;
}
const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
};
/** POST locations.snapp.site/v1/passenger/pin/service {lat, lng, service_type:1, vehicles:1, …} → data{service_types[{type, vehicles[{lat,lng,bearing}]}], area_gate_ways{name, gates[{name, coordinates:[lng,lat]}]}} */
export function parseNearby(body: any, at: { lat: number; lon: number }): NearbyCars | null {
  const d = body?.data ?? body;
  if (!d || !Array.isArray(d.service_types)) return null;
  const services: NearbyCars['services'] = [], cars: NearbyCars['cars'] = [];
  for (const g of d.service_types.slice(0, 20)) {
    const type = num(g?.type);
    if (!Number.isInteger(type) || g?.is_enabled === false || !Array.isArray(g?.vehicles)) continue;
    let count = 0, nearest = Infinity;
    for (const v of g.vehicles.slice(0, 60)) {
      const lat = num(v?.lat), lon = num(v?.lng);
      if (!inIran(lat, lon)) continue;
      const b = num(v?.bearing), m = metres(at, { lat, lon });
      count++; nearest = Math.min(nearest, m);
      cars.push({ lat: round5(lat), lon: round5(lon), bearing: Number.isFinite(b) && b >= 0 && b <= 360 ? Math.round(b) : null, type, m } as any);
    }
    if (count) services.push({ type, label: SNAPP_VEHICLE_LABEL[type] ?? 'دیگر', count, nearestM: nearest });
  }
  cars.sort((a: any, b: any) => a.m - b.m);
  const a = d.area_gate_ways;
  const gates = Array.isArray(a?.gates) ? a.gates.slice(0, 8).map((g: any) => ({ name: text(g?.name, 60), lat: num(g?.coordinates?.[1]), lon: num(g?.coordinates?.[0]) }))
    .filter((g: any) => g.name && inIran(g.lat, g.lon)).map((g: any) => ({ ...g, lat: round5(g.lat), lon: round5(g.lon) })) : [];
  return { services: services.sort((x, y) => x.nearestM - y.nearestM), cars: cars.slice(0, 40).map(({ m, ...c }: any) => c),
    area: gates.length && text(a?.name, 80) ? { name: text(a.name, 80), gates } : null };
}

// ── The person's own Snapp account beyond rides (verified 2026-12-07 with the owner's session) ──
const intOf = (v: unknown) => { const n = num(typeof v === 'string' ? v.replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0)).replace(/[,٬\s]/g, '') : v); return Number.isFinite(n) ? Math.round(n) : null; };

export interface SnappAccountSummary {
  /** passenger rating as Snapp shows it (e.g. 4.7) and the badges («وقت‌شناس»…) */
  rating: { score: number | null; badges: string[] } | null;
  /** cancellation fees and other debt, in toman; banned when Snapp blocks new rides until it is paid */
  debt: { toman: number; banned: boolean } | null;
  /** discount codes and rewards the person has not opened yet */
  vouchers: { count: number; discount: number; reward: number } | null;
  /** Snapp Club points */
  points: number | null;
}
/** GET api-base/v1/passenger/rating → data{rating:"4.7", badges[{title}]} */
export function parseRating(body: any): SnappAccountSummary['rating'] {
  const d = body?.data; if (!d) return null;
  const score = num(d.rating);
  const badges = Array.isArray(d.badges) ? d.badges.slice(0, 6).map((b: any) => text(b?.name ?? b?.title, 40)).filter(Boolean) : [];
  return { score: Number.isFinite(score) && score >= 0 && score <= 5 ? Math.round(score * 10) / 10 : null, badges };
}
/** GET api-base/api/v1/passenger/totaldebt → data{total (rial), banned} */
export function parseDebt(body: any): SnappAccountSummary['debt'] {
  const d = body?.data; if (!d) return null;
  const rial = intOf(d.total_v2?.numeric_price ?? d.total);
  return rial === null ? null : { toman: Math.max(0, Math.round(rial / 10)), banned: d.banned === true };
}
/** GET api-base/v2/passenger/user/voucher/unseen → data{count, discount_count, reward_count} */
export function parseVouchers(body: any): SnappAccountSummary['vouchers'] {
  const d = body?.data; if (!d) return null;
  const c = intOf(d.count); if (c === null) return null;
  return { count: Math.max(0, c), discount: Math.max(0, intOf(d.discount_count) ?? 0), reward: Math.max(0, intOf(d.reward_count) ?? 0) };
}
/** GET api-loyalty/v1/user/point → data{point} */
export const parsePoints = (body: any): number | null => { const p = intOf(body?.data?.point); return p === null || p < 0 ? null : p; };

/** One past ride, with no names, addresses or driver: what the person paid between two points, and when. */
export interface SnappPastRide { at: string; finished: boolean; service: string; priceToman: number | null; from: { lat: number; lon: number }; to: { lat: number; lon: number } }
/** GET api-base/v2/passenger/ride/history?page=N → data.rides[{latest_ride_status (5 finished, 6 cancelled), final_price (rial), origin{lat,lng}, destination{lat,lng}, created_at, service_type{type}}] (15 a page) */
export function parseHistory(body: any): SnappPastRide[] | null {
  const rides = body?.data?.rides; if (!Array.isArray(rides)) return null;
  const out: SnappPastRide[] = [];
  for (const r of rides.slice(0, 30)) {
    const fl = num(r?.origin?.lat), fo = num(r?.origin?.lng), tl = num(r?.destination?.lat), to = num(r?.destination?.lng);
    const at = typeof r?.created_at === 'string' && !Number.isNaN(Date.parse(r.created_at)) ? new Date(r.created_at).toISOString() : null;
    if (!at || !inIran(fl, fo) || !inIran(tl, to) || r?.is_delivery === true) continue;
    const rial = intOf(r.final_price ?? r.price?.numeric_price);
    out.push({ at, finished: r.latest_ride_status === 5, service: text(r?.service_type?.type, 6) || '1', priceToman: rial && rial > 0 ? Math.round(rial / 10) : null,
      from: { lat: round5(fl), lon: round5(fo) }, to: { lat: round5(tl), lon: round5(to) } });
  }
  return out;
}

// ── One search across Snapp's services (Snappfood, SnappMarket, SnappShop, Snapp Pay) ──
export interface SnappSuperItem { venture: string; ventureName: string; title: string; priceToman: number; oldPriceToman: number | null; discountPct: number;
  vendor: string; ratings: number; delivery: string; badge: string; ad: boolean; url: string | null }
const SUPER_HOSTS = /^(?:[a-z0-9-]+\.)*(?:snappfood\.ir|snapp\.market|snappshop\.ir|snapppay\.ir|snapp\.ir|snapp\.taxi)$/;
const safeUrl = (u: unknown) => { try { const x = new URL(String(u)); return x.protocol === 'https:' && SUPER_HOSTS.test(x.hostname) ? x.toString().slice(0, 600) : null; } catch { return null; } };
/** POST superapp/homepage/v1/search/ventures {location{lat,long}, keyword, query_id} → mixed{ventures_info[{venture_slug, venture_name}], search_items[…]}; prices in toman */
export function parseSuperSearch(body: any): { ventures: Array<{ slug: string; name: string }>; items: SnappSuperItem[] } | null {
  const m = body?.mixed ?? body?.data?.mixed; if (!m || !Array.isArray(m.search_items)) return null;
  const ventures = (Array.isArray(m.ventures_info) ? m.ventures_info : []).slice(0, 10).map((v: any) => ({ slug: text(v?.venture_slug, 20), name: text(v?.venture_name, 30) })).filter((v: any) => v.slug && v.name);
  const nameOf = new Map(ventures.map((v: any) => [v.slug, v.name]));
  const items: SnappSuperItem[] = [];
  for (const i of m.search_items.slice(0, 80)) {
    const price = intOf(i?.price_after_discount ?? i?.price), old = intOf(i?.price), title = text(i?.title, 120), venture = text(i?.venture_slug, 20);
    if (!title || !venture || price === null || price <= 0) continue;
    const disc = intOf(i?.discount) ?? 0;
    items.push({ venture, ventureName: (nameOf.get(venture) as string) ?? venture, title, priceToman: price, oldPriceToman: old !== null && old > price ? old : null,
      discountPct: disc > 0 && disc < 100 ? disc : 0, vendor: text(i?.vendor_name, 80), ratings: Math.max(0, intOf(i?.number_of_rate) ?? 0),
      delivery: text(i?.delivery_price, 30), badge: text(i?.badge_text, 30), ad: i?.is_ad === true, url: safeUrl(i?.referral_url) });
  }
  return { ventures, items };
}
