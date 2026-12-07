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
export interface DriverLocation { lat: number; lon: number; /** degrees clockwise from north, when Snapp gives it */ bearing: number | null; /** Snapp's own words («۵ دقیقه») */ eta: string | null; timestamp: number | null }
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
    eta: text(d?.eta?.formatted, 40) || null, timestamp: Number.isFinite(t) && t > 0 ? t : null };
}
