import { normalizeFa, type FoodIndex, type FoodItemDto, type FoodItemHit } from './search.js';
import { createHash } from 'node:crypto';

export const MENU_TTL = 48 * 3600000;
export function fresh(at: number, now: number) {
  return Number.isFinite(at) && at > 0 && at <= now && now - at < MENU_TTL;
}

export function listingKey(vertical: string, item: Pick<FoodItemDto, 'name' | 'variation'>) {
  const name = normalizeFa(item.name), variation = normalizeFa(item.variation ?? '');
  // Keep decimal, size and pack information. Do not equate unspecified sizes with named sizes.
  if (!name || !vertical || vertical === 'other') return null;
  const detail = (s: string) => s.normalize('NFC').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\s‌]+/g,' ').toLowerCase().trim();
  return createHash('sha256').update(JSON.stringify([vertical, name, variation, detail(item.name), detail(item.variation ?? '')])).digest('hex');
}

export function listingEvidence({ item, vendor }: FoodItemHit, now: number) {
  const at = Date.parse(vendor.capturedAt ?? '');
  const key = listingKey(vendor.vertical, item);
  const comparable = fresh(at, now) && item.priceState === 'known' && Number.isSafeInteger(item.finalPriceToman)
    && (item.finalPriceToman ?? 0) > 0 && key;
  return { listed: true, stock: 'unknown', delivery: 'unknown', totalCostToman: null,
    comparisonKey: comparable || null,
    validUntil: fresh(at, now) ? new Date(at + MENU_TTL).toISOString() : null };
}

// Observations describe the loaded snapshot. There is no scheduler timestamp in v1.
export function coverage(index: FoodIndex, now: number) {
  return (['s', 't'] as const).map(source => {
    let vendors = 0, items = 0, priced = 0, recent = 0, missingDates = 0, futureDates = 0, emptyMenus = 0;
    const verticals: Record<string, number> = {};
    for (const {raw, assessment} of index.vendors) {
      if (raw.s !== source) continue;
      vendors++;
      verticals[assessment.vertical] = (verticals[assessment.vertical] ?? 0) + 1;
      const at = (raw.cap ?? 0) * 1000;
      if (!Number.isFinite(at) || at <= 0) missingDates++;
      if (at > now) futureDates++;
      if (!raw.i.length) emptyMenus++;
      for (const [, , base, sale] of raw.i) {
        items++;
        if (!Number.isSafeInteger(base) || !base || base < 0 ||
            (sale != null && (!Number.isSafeInteger(sale) || sale <= 0 || sale > base))) continue;
        priced++;
        if (fresh(at, now)) recent++;
      }
    }
    return { source: source === 's' ? 'snappfood' : 'tapsifood', vendors, items, priced, recent, missingDates,
      futureDates, emptyMenus, verticals, lastSuccessfulRefresh: null, knownPriceRatio: items ? priced / items : null,
      freshPriceRatio: items ? recent / items : null, status: !vendors ? 'unavailable' : !recent ? 'no_recent_prices'
        : recent === items && !emptyMenus ? 'healthy' : 'degraded' };
  });
}
