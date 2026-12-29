import { isPizzaDish, pizzaProduct } from './pizza.js';
// Food search over the committed vendor/menu snapshot (data/food/food-index-v1.json.gz).
// Everything here is read-only and pure: no network, no provider call, no price invented. Unknown stays unknown.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { assessVertical, FOOD_VERTICAL_LABELS, isMealVertical, verticalMatches, type FoodVertical, type FoodVerticalFilter, type VerticalAssessment } from './verticals.js';

export const FOOD_INDEX_URL = new URL('../../../../data/food/food-index-v1.json.gz', import.meta.url);

/** [name, variation, price|null, discountedPrice|null, menuCategory, picture?] (the picture only in indexes built from the 2026-11 rescan) */
type RawItem = [string, string, number | null, number | null, string, string?];
interface RawVendor {
  id: string; s: 's' | 't'; c: string; n: string; b: string; t: string; la: number; lo: number; a: string;
  m: number | null; r: number | null; cc: number | null; o: 0 | 1 | null; cap: number | null; lk: string; i: RawItem[]; lg?: string;
}
// Provider pictures are passed on only from the providers' own image hosts (the Mini App's CSP allows exactly these).
const PICTURE = /^https:\/\/(cdn\.snappfood\.ir|cdn\.tapsi\.food)\/[\w./%-]{1,280}$/;
const picture = (u: unknown): string | null => (typeof u === 'string' && PICTURE.test(u) ? u : null);
interface RawIndex { v: 1; capturedFrom: number | null; capturedTo: number | null; vendors: RawVendor[] }

const DIGITS: Record<string, string> = { '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
/** Persian/Arabic folding used for both the index and the query: yeh/kaf variants, digits, ZWNJ, tatweel, diacritics, case. */
export function normalizeFa(input: string): string {
  return String(input ?? '').toLowerCase()
    .replace(/[٠-٩۰-۹]/g, d => DIGITS[d] ?? d)
    .replace(/[يى]/g, 'ی').replace(/[ك]/g, 'ک').replace(/[ةۀ]/g, 'ه').replace(/[أإآ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ی')
    .replace(/[\u200c\u200d\u200f\u200e\u0640\u064b-\u065f\u0670]/g, m => (m === '\u200c' ? ' ' : ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export interface FoodVendorRef { id: string }
interface IndexedVendor { raw: RawVendor; vText: string; iText: string[]; iName: string[]; iSide: boolean[]; assessment: VerticalAssessment }
export interface FoodIndex {
  readonly version?: string;
  readonly vendors: ReadonlyArray<IndexedVendor>;
  readonly byId: ReadonlyMap<string, IndexedVendor>;
  readonly capturedFrom: number | null; readonly capturedTo: number | null;
  readonly itemCount: number;
}

// Cutlery, sauces, drinks, bread and pickles are real menu lines but not "the dish": they are kept out of a dish search
// (a 3 000 toman spoon is not the cheapest chelo kabab) unless the query itself asks for them.
const SIDE_WORDS = /قاشق|چنگال|ظرف|بسته بندی|کیسه|سس|ترشی|زیتون|دوغ|نوشابه|نوشیدنی|آب معدنی|لواش|سنگک|بربری|تافتون|ماست|اضافات|افزودنی|هزینه|کالابرگ/;
const SIDE_START = /^(قاشق|چنگال|ظرف|بسته بندی|کیسه|سس|ترشی|زیتون|دوغ|نوشابه|آب معدنی|نان|ماست|پیاز|لیمو|سیب زمینی)( |$)/;
// An extra named anywhere in the item: «پنیر پیتزا اضافه», «قارچ اضافی», «تاپینگ …» are not the dish (2026-12-08 user pass:
// they headed the cheapest «پیتزا» list at 20,000 toman).
const SIDE_ANY = /(^| )(اضافه|اضافی|افزودنی|اکسترا|تاپینگ|پنیر پیتزا)( |$)/;
export function parseFoodIndex(bytes: Buffer): FoodIndex {
  const raw = JSON.parse(gunzipSync(bytes).toString('utf8')) as RawIndex;
  if (raw.v !== 1 || !Array.isArray(raw.vendors)) throw new Error('unsupported food index');
  const vendors = raw.vendors.map<IndexedVendor>(v => ({ raw: v, vText: normalizeFa(`${v.n} ${v.b} ${v.t}`), iText: v.i.map(it => normalizeFa(`${it[0]} ${it[1]} ${it[4]}`)),
    iName: v.i.map(it => normalizeFa(`${it[0]} ${it[1]}`)),
    iSide: v.i.map(it => SIDE_WORDS.test(normalizeFa(it[4])) || SIDE_START.test(normalizeFa(it[0])) || SIDE_ANY.test(normalizeFa(it[0]))),
    assessment: assessVertical(v.t, v.n, v.i.map(it => it[4])) }));
  return { version: createHash('sha256').update(bytes).digest('hex').slice(0, 20), vendors, byId: new Map(vendors.map(v => [v.raw.id, v])), capturedFrom: raw.capturedFrom, capturedTo: raw.capturedTo, itemCount: vendors.reduce((t, v) => t + v.raw.i.length, 0) };
}
export function loadFoodIndex(path: URL | string = FOOD_INDEX_URL): FoodIndex {
  return parseFoodIndex(readFileSync(typeof path === 'string' ? path : fileURLToPath(path)));
}

export type PriceState = 'known' | 'unknown';
export interface FoodItemDto { name: string; variation: string | null; category: string | null; priceToman: number | null; finalPriceToman: number | null; discounted: boolean; priceState: PriceState; image?: string | null }
const itemDto = (it: RawItem): FoodItemDto => {
  const price = it[2], disc = it[3];
  const final = disc !== null && price !== null && disc < price ? disc : price;
  return { name: it[0], variation: it[1] || null, category: it[4] || null, priceToman: price, finalPriceToman: final, discounted: final !== null && price !== null && final < price, priceState: price === null ? 'unknown' : 'known', image: picture(it[5]) };
};
const finalPrice = (it: RawItem): number | null => { const f = it[3] !== null && it[2] !== null && it[3] < it[2] ? it[3] : it[2]; return f; };

/** Rating pulled toward 8/10 until a vendor has enough reviews, so a perfect 10 from three people does not top the list. */
const weightedRating = (v: RawVendor): number => { const n = v.cc ?? 0, r = v.r ?? 8; return (r * n + 8 * 20) / (n + 20); };

const R = 6371008.8;
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = (d: number) => (d * Math.PI) / 180, dLat = rad(bLat - aLat), dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface FoodQuery {
  q?: string; source?: 's' | 't' | null; maxPrice?: number | null; minPrice?: number | null;
  near?: { lat: number; lon: number } | null; radiusM?: number | null; sort?: 'relevance' | 'price' | 'distance' | 'rating';
  limit?: number; offset?: number; vertical?: FoodVerticalFilter | null;
}
export interface FoodVendorDto {
  id: string; provider: 'snappfood' | 'tapsifood'; logo?: string | null; name: string; branch: string | null; category: string; vertical: FoodVertical; verticalLabel: string; verticalBasis: VerticalAssessment['basis']; address: string | null;
  lat: number; lon: number; distanceM: number | null; rating: number | null; commentCount: number | null;
  minOrderToman: number | null; minOrderState: 'known' | 'unknown';
  openSnapshot: { value: 'open' | 'closed' | 'unknown'; capturedAt: string | null; note: string };
  capturedAt: string | null; orderUrl: string; orderCode: string;
  matchedCount: number; matched: FoodItemDto[]; cheapestMatchedToman: number | null;
}
export interface FoodSearchResult {
  total: number; offset: number; limit: number; vendors: FoodVendorDto[];
  unknownPriceExcluded: number;
  snapshot: { capturedFrom: string | null; capturedTo: string | null; ageHours: number | null; stale: boolean };
  notes: string[];
}

const iso = (s: number | null) => {
  if (!Number.isFinite(s) || s === null || s <= 0) return null;
  const date = new Date(s * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
export const MENU_TTL = 48 * 3600000;
export function fresh(at: number, now: number) {
  return Number.isFinite(at) && at > 0 && at <= now && now - at < MENU_TTL;
}
const faDigits = (n: number): string => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);
/** Snapshot age for people: hours up to three days, then whole days. An unknown capture time is said to be unknown. */
export function ageNote(ageHours: number | null): string {
  if (ageHours === null) return 'زمان ثبت این داده معلوم نیست؛ آن را قدیمی در نظر بگیرید.';
  const age = ageHours < 72 ? `${faDigits(ageHours)} ساعت` : `${faDigits(Math.round(ageHours / 24))} روز`;
  return `این داده حدود ${age} پیش ثبت شده و قدیمی است.`;
}

function vendorDto(v: RawVendor, matched: RawItem[], total: number, near: FoodQuery['near']): FoodVendorDto {
  const open = v.o === null ? 'unknown' : v.o ? 'open' : 'closed';
  const classification = assessVertical(v.t, v.n, v.i.map(item => item[4]));
  const prices = matched.map(finalPrice).filter((p): p is number => p !== null);
  return {
    id: v.id, provider: v.s === 's' ? 'snappfood' : 'tapsifood', logo: picture(v.lg), name: v.n, branch: v.b || null, category: v.t, vertical: classification.vertical, verticalLabel: FOOD_VERTICAL_LABELS[classification.vertical], verticalBasis: classification.basis, address: v.a || null, lat: v.la, lon: v.lo,
    distanceM: near ? Math.round(distanceM(near.lat, near.lon, v.la, v.lo)) : null, rating: v.r, commentCount: v.cc,
    minOrderToman: v.m, minOrderState: v.m === null ? 'unknown' : 'known',
    openSnapshot: { value: open, capturedAt: iso(v.cap), note: 'وضعیت باز یا بسته فقط در زمان ثبت دادهٔ فروشگاه دیده شده است؛ وضعیت فعلی را در پلتفرم سفارش ببینید.' },
    capturedAt: iso(v.cap), orderUrl: v.lk, orderCode: v.c, matchedCount: total, matched: matched.slice(0, 4).map(itemDto),
    cheapestMatchedToman: prices.length ? Math.min(...prices) : null,
  };
}

type Hit = { v: IndexedVendor; items: RawItem[]; score: number; dist: number | null; cheapest: number | null; full: boolean };
/** Every vendor that matches the query, with the items that match in it (shared by the vendor and the item views). */
function collectHits(index: FoodIndex, query: FoodQuery) {
  const phrase = normalizeFa(query.q ?? '');
  const product = pizzaProduct(phrase);
  const tokens = (product && product.replace(' ', '') === phrase ? product : phrase).split(' ').filter(Boolean).slice(0, 6);
  // Plain pizza searches compare prepared dishes. Keep specific searches for ingredients intact.
  const pizza = tokens.length === 1 && tokens[0] === 'پیتزا';
  const askedForSide = !!product || tokens.some(t => SIDE_WORDS.test(t) || SIDE_START.test(t) || SIDE_ANY.test(t)) || SIDE_ANY.test(tokens.join(' '));
  const near = query.near ?? null;
  const radius = near && query.radiusM ? query.radiusM : null;
  const priced = query.maxPrice != null || query.minPrice != null;
  let unknownExcluded = 0;
  const hits: Hit[] = [];
  for (const v of index.vendors) {
    if (query.source && v.raw.s !== query.source) continue;
    if (!verticalMatches(v.assessment.vertical, query.vertical)) continue;
    let dist: number | null = null;
    if (near) { dist = distanceM(near.lat, near.lon, v.raw.la, v.raw.lo); if (radius && dist > radius) continue; }
    // a token must appear either in the item (name, variation, menu category) or in the vendor (name, branch, category)
    const vendorHits = tokens.filter(t => v.vText.includes(t));
    // Items that name every query word themselves outrank items that only sit in a vendor whose NAME matches
    // (a pizzeria's "pepperoni pastry" is not a pepperoni pizza).
    const items: RawItem[] = [], viaVendor: RawItem[] = [], named: RawItem[] = []; let best = 0, bestVia = 0, bestNamed = 0;
    for (let k = 0; k < v.raw.i.length; k++) {
      if (isMealVertical(v.assessment.vertical) && v.iSide[k] && !askedForSide) continue;
      const text = v.iText[k];
      let inItem = 0, ok = true;
      for (const t of tokens) { if (text.includes(t)) inItem++; else if (!vendorHits.includes(t)) { ok = false; break; } }
      if (!ok) continue;
      // A vendor name or a menu section alone is insufficient evidence of the dish.
      if (pizza && !isPizzaDish(v.iName[k])) continue;
      // Preserve phrase order for explicit ingredients: «پنیر پیتزا» differs from «پیتزا چهار پنیر».
      if (product && pizzaProduct(v.iName[k]) !== product) continue;
      const it = v.raw.i[k], p = finalPrice(it);
      if (priced) {
        // only count what the user asked for by name: an item that matched through the vendor name alone is not "unknown price of the dish"
        if (p === null) { if (inItem === tokens.length) unknownExcluded++; continue; }
        if (query.maxPrice != null && p > query.maxPrice) continue;
        if (query.minPrice != null && p < query.minPrice) continue;
      }
      const startsWith = tokens.length && text.startsWith(tokens[0]) ? 1 : 0, rank = inItem * 2 + startsWith;
      // An item that carries every query word in its OWN name is the dish; one that matches only because its menu category does
      // (a single grilled tomato filed under "chelo kabab") is kept as a fallback, never ranked above a real dish.
      if (tokens.length && inItem === tokens.length && tokens.every(t => v.iName[k]!.includes(t))) { named.push(it); bestNamed = Math.max(bestNamed, rank); }
      if (!tokens.length || inItem === tokens.length) { items.push(it); best = Math.max(best, rank); }
      else { viaVendor.push(it); bestVia = Math.max(bestVia, rank); }
    }
    if (named.length) { items.length = 0; items.push(...named); best = bestNamed; }
    const full = items.length > 0;
    if (!items.length && viaVendor.length) { items.push(...viaVendor); best = bestVia; }
    if (!items.length) { if (!tokens.length && !priced && v.raw.i.length === 0) { hits.push({ v, items: [], score: 0, dist, cheapest: null, full: true }); } continue; }
    const prices = items.map(finalPrice).filter((p): p is number => p !== null);
    hits.push({ v, items, score: best + vendorHits.length * 0.5 + Math.min(1, weightedRating(v.raw) / 10), dist, cheapest: prices.length ? Math.min(...prices) : null, full });
  }
  return { hits, tokens, near, priced, unknownExcluded };
}

function snapshotOf(index: FoodIndex, nowMs: number) {
  const capturedTo = iso(index.capturedTo);
  const at = capturedTo ? Date.parse(capturedTo) : NaN;
  const ageHours = Number.isFinite(at) && at <= nowMs ? Math.floor((nowMs - at) / 3600000) : null;
  return { capturedFrom: iso(index.capturedFrom), capturedTo, ageHours, stale: !fresh(at, nowMs) };
}
const PRICE_NOTES = [
  'قیمت ها و منو آخرین مشاهدهٔ ثبت شده از فروشگاه ها هستند، نه قیمت لحظه ای؛ پیش از سفارش در پلتفرم اصلی تأیید کنید.',
  'هزینهٔ ارسال، کارمزد، تخفیف روز و محدودهٔ ارسال به موقعیت شما در این فهرست نیست؛ مجموع پرداخت از اینجا محاسبه نمی شود.',
];

export function searchFood(index: FoodIndex, query: FoodQuery, nowMs = Date.now()): FoodSearchResult {
  const limit = Math.min(20, Math.max(1, Math.floor(query.limit ?? 10))), offset = Math.min(400, Math.max(0, Math.floor(query.offset ?? 0)));
  const { hits, tokens, near, priced, unknownExcluded } = collectHits(index, query);
  const sort = query.sort ?? (near && !tokens.length ? 'distance' : 'relevance');
  hits.sort((a, b) => {
    // a vendor that really lists the dish always beats one that only has a similar name
    if (a.full !== b.full) return a.full ? -1 : 1;
    if (sort === 'price') return (a.cheapest ?? Infinity) - (b.cheapest ?? Infinity) || b.score - a.score;
    if (sort === 'distance') return (a.dist ?? Infinity) - (b.dist ?? Infinity) || b.score - a.score;
    if (sort === 'rating') return weightedRating(b.v.raw) - weightedRating(a.v.raw) || b.score - a.score;
    return b.score - a.score || weightedRating(b.v.raw) - weightedRating(a.v.raw);
  });
  // within a vendor: cheapest known first when a budget is set or the list is sorted by price, otherwise best name match first
  const page = hits.slice(offset, offset + limit).map(h => {
    const items = priced || sort === 'price' ? h.items.slice().sort((a, b) => (finalPrice(a) ?? Infinity) - (finalPrice(b) ?? Infinity)) : h.items;
    return vendorDto(h.v.raw, items, h.items.length, near);
  });
  const snapshot = snapshotOf(index, nowMs);
  const notes = [...PRICE_NOTES];
  if (snapshot.stale) notes.unshift(ageNote(snapshot.ageHours));
  if (priced && unknownExcluded) notes.push(`${unknownExcluded} قلم بدون قیمت معلوم از نتیجهٔ بودجه کنار گذاشته شد؛ نبود قیمت به معنای صفر تومان نیست.`);
  return { total: hits.length, offset, limit, vendors: page, unknownPriceExcluded: unknownExcluded, snapshot, notes };
}

/** One dish in the item view: the item and the vendor that sells it. */
export interface FoodItemHit {
  item: FoodItemDto;
  vendor: Pick<FoodVendorDto, 'id' | 'provider' | 'logo' | 'name' | 'branch' | 'vertical' | 'verticalLabel' | 'distanceM' | 'rating' | 'orderUrl' | 'orderCode' | 'capturedAt'>;
}
export interface FoodItemsResult {
  total: number; offset: number; limit: number; items: FoodItemHit[]; unknownPriceExcluded: number;
  snapshot: FoodSearchResult['snapshot']; notes: string[];
}

/**
 * The item view: every matching dish across all menus, cheapest first (or nearest first), so the cheapest «چلو کباب» in the
 * city is one list and not one item per restaurant. Only items that carry the dish in their own name or menu are listed
 * (a vendor that merely has a similar name adds nothing), and an item without a known price is never put first: it is
 * left out and counted.
 */
export function searchFoodItems(index: FoodIndex, query: FoodQuery, nowMs = Date.now()): FoodItemsResult {
  const limit = Math.min(30, Math.max(1, Math.floor(query.limit ?? 20))), offset = Math.min(600, Math.max(0, Math.floor(query.offset ?? 0)));
  const { hits, near } = collectHits(index, query);
  const rows: Array<{ h: Hit; it: RawItem; p: number }> = [];
  let unknown = 0;
  for (const h of hits) {
    if (!h.full) continue;
    for (const it of h.items) { const p = finalPrice(it); if (p === null) unknown++; else rows.push({ h, it, p }); }
  }
  const byDistance = query.sort === 'distance' && near;
  rows.sort((a, b) => (byDistance ? (a.h.dist ?? Infinity) - (b.h.dist ?? Infinity) || a.p - b.p : a.p - b.p || (a.h.dist ?? Infinity) - (b.h.dist ?? Infinity)));
  const items = rows.slice(offset, offset + limit).map(({ h, it }) => {
    const d = vendorDto(h.v.raw, [], 0, near);
    return { item: itemDto(it), vendor: { id: d.id, provider: d.provider, logo: d.logo ?? null, name: d.name, branch: d.branch, vertical: d.vertical, verticalLabel: d.verticalLabel,
      distanceM: d.distanceM, rating: d.rating, orderUrl: d.orderUrl, orderCode: d.orderCode, capturedAt: d.capturedAt } };
  });
  const snapshot = snapshotOf(index, nowMs);
  const notes = [...PRICE_NOTES];
  if (snapshot.stale) notes.unshift(ageNote(snapshot.ageHours));
  if (unknown) notes.push(`${unknown} قلم بدون قیمت معلوم در این فهرست نیامد؛ نبود قیمت به معنای ارزان بودن نیست.`);
  return { total: rows.length, offset, limit, items, unknownPriceExcluded: unknown, snapshot, notes };
}

export interface FoodVendorDetail extends Omit<FoodVendorDto, 'matched' | 'matchedCount' | 'cheapestMatchedToman'> {
  menu: Array<{ category: string; items: FoodItemDto[] }>; itemCount: number; truncated: boolean;
}
export function foodVendorDetail(index: FoodIndex, id: string, near?: FoodQuery['near']): FoodVendorDetail | null {
  const v = index.byId.get(id);
  if (!v) return null;
  const base = vendorDto(v.raw, [], 0, near ?? null);
  const { matched: _m, matchedCount: _c, cheapestMatchedToman: _p, ...rest } = base;
  const groups = new Map<string, FoodItemDto[]>();
  for (const it of v.raw.i) { const key = it[4] || 'سایر'; (groups.get(key) ?? groups.set(key, []).get(key)!).push(itemDto(it)); }
  return { ...rest, menu: [...groups].map(([category, items]) => ({ category, items })), itemCount: v.raw.i.length, truncated: false };
}
