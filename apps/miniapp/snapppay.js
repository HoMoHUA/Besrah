import { eventConfig } from './snapppay-instore.js';
// Snapp Pay from the person's own device (F6). With the session from «حساب اسنپ‌پی» (Profile), this device itself asks
// Snapp Pay for the account summary, product search (searchwise) and in-store shops near a point: those APIs answer any
// site, so the requests go over the person's own connection and Besrah's server never sees them. Only the token refresh
// goes through Besrah's server (api.snappPayRefresh) because Snapp Pay's token endpoint is closed to other sites, and the
// server turns a point into H3 map cells (api.geoCells) for the in-store map.
// Snapp Pay amounts are rials; everything returned from here is tomans.
const BASE = 'https://app.snapppay.ir';
// The account summary refuses requests without `locale` (Snapp Pay error 1005); both headers pass Snapp Pay's CORS.
const HEADERS = { Accept: 'application/json', 'X-Parent-App': 'snappPayPWA', locale: 'fa' };
const toman = v => { const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v; return Number.isFinite(n) && n >= 0 ? Math.round(n / 10) : null; };
const str = (v, n = 120) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const httpsUrl = v => (typeof v === 'string' && /^https:\/\/[\w.-]+\//.test(v) ? v : null);
const pct = v => { const m = /(\d{1,3})/.exec(String(v ?? '')); return m ? Number(m[1]) : null; };
export const PAY_WAYS = { INSTALLMENT_PAYMENT_METHOD_TYPE: 'چهار قسط', POSTPAID_PAYMENT_METHOD_TYPE: 'پرداخت آخر ماه', FINANCING_PAYMENT_METHOD_TYPE: 'اعتبار بانکی', PAY_NOW_PAYMENT_METHOD_TYPE: 'پرداخت نقدی' };

export class SnappPayError extends Error { constructor(kind, status = 0, code = null) { super(kind); this.kind = kind; this.status = status; this.code = code; } }

/** The account summary: credit, the three balances, score and the dates the person must know. */
export function parseAccount(r) {
  if (!r || typeof r !== 'object') return null;
  return {
    score: Number.isFinite(r.score) ? r.score : null,
    totalCreditToman: toman(r.totalCredit), debtToman: toman(r.totalDebt), balanceToman: toman(r.currentBalance),
    installmentToman: toman(r.installmentBalance), postpaidToman: toman(r.postpaidBalance),
    snappOnlyToman: toman(r.postpaidLimitedBalance), snappOnlyUsedToman: toman(r.postpaidLimitedUsage),
    settleDeadline: str(r.settleDeadline, 10) || null, contractEnd: str(r.contractEndDate, 10) || null,
    settlePassed: r.settleDateHasPassed === true, contractPassed: r.contractDateHasPassed === true,
    badDebt: r.badDebtUser === true, status: str(r.walletStatus, 30) || null, inStore: r.inStoreFeatureEnabled !== false,
  };
}

/**
 * Snapp Pay credit, as the owner explained it (2026-12-06): ONE pool. Any purchase can be paid in four installments or at
 * month-end; either way the whole price is taken from that pool at purchase (the first installment plus the three later
 * ones), so a purchase fits when its price is not more than the current balance. The «Snapp services only» part is a
 * month-end-only sub-limit inside the same pool.
 */
export function installmentSplit(priceToman) {
  if (!Number.isInteger(priceToman) || priceToman <= 0) return null;
  const part = Math.floor(priceToman / 4);
  return { first: priceToman - part * 3, rest: part, count: 4 };
}
export function affordable(priceToman, account) {
  if (!Number.isInteger(priceToman) || !Number.isFinite(account?.balanceToman)) return null;
  return priceToman <= account.balanceToman;
}
/** One credit snapshot a day, kept on the device, so changes of the limit and the score can be lined up with time. */
export function creditSnapshot(a, now = new Date()) {
  if (!a || !Number.isFinite(a.totalCreditToman)) return null;
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return { d, total: a.totalCreditToman, balance: a.balanceToman ?? null, debt: a.debtToman ?? null, score: Number.isFinite(a.score) ? a.score : null,
    settlePassed: a.settlePassed === true, contractEnd: a.contractEnd ?? null };
}
/** The days on which the limit or the score changed, newest first. */
export function creditChanges(history) {
  const out = [];
  for (let i = 1; i < (history?.length ?? 0); i++) {
    const a = history[i - 1], b = history[i];
    if (a.total !== b.total) out.push({ d: b.d, kind: 'limit', from: a.total, to: b.total });
    if (a.score !== null && b.score !== null && a.score !== b.score) out.push({ d: b.d, kind: 'score', from: a.score, to: b.score });
  }
  return out.reverse();
}

function storeOf(x) {
  const p = x?.properties ?? {};
  const name = str(p.MERCHANT_NAME, 60) || str(x?.name, 60);
  if (!name) return null;
  return { name, venture: str(x?.venture_name || p.MERCHANT_NAME_EN, 80), logo: httpsUrl(p.LOGO_LINK), cashback: pct(p.CASH_BACK), link: httpsUrl(p.REFERRAL_LINK),
    channels: str((x?.tags ?? []).join(','), 60).split(',').map(s => s.trim()).filter(Boolean), category: str(x?.categories?.[0]?.display_name, 40) || null,
    inStore: x?.item_group_type === 'IN_STORE' || /حضوری/.test((x?.tags ?? []).join(',')), payWays: (x?.flags ?? []).map(f => PAY_WAYS[f]).filter(Boolean) };
}
function productOf(x) {
  const p = x?.properties ?? {};
  const name = str(p.PRODUCT_NAME, 140), price = toman(p.PRODUCT_PRICE);
  if (!name) return null;
  const old = toman(p.OLD_PRODUCT_PRICE);
  return { name, priceToman: price, oldPriceToman: old && price && old > price ? old : null, discount: pct(p.DISCOUNT), cashback: pct(p.CASH_BACK), merchant: str(p.MERCHANT_NAME, 60),
    image: httpsUrl(p.IMAGE_LINK), link: httpsUrl(p.REFERRAL_LINK), available: x?.available !== false, freeShipping: x?.has_free_shipping === true, ad: x?.ad === true,
    sellers: Number.isInteger(x?.merchant_count) ? x.merchant_count : null, payWays: (x?.flags ?? []).map(f => PAY_WAYS[f]).filter(Boolean) };
}
/** Sort orders Snapp Pay's own search offers (read from its public web app): most relevant, cheapest, most expensive. */
export const SORTS = { relevant: 'SIMILAR', cheapest: 'CHEAPEST', expensive: 'MOST_EXPENSIVE' };
const idName = x => { const id = str(x?.third_party_id ?? x?.id, 80), name = str(x?.name ?? x?.display_name, 60); return id && name ? { id, name } : null; };
/** The filters Snapp Pay says apply to this result: its categories, its sellers and the price range, which it counts in rials. */
export function parseFilters(f) {
  const list = v => (Array.isArray(v) ? v.map(idName).filter(Boolean).slice(0, 30) : []);
  const lo = toman(f?.price?.min), hi = toman(f?.price?.max);
  return { categories: list(f?.categories), merchants: list(f?.merchants), priceToman: lo !== null && hi !== null && hi > lo ? { min: lo, max: hi } : null };
}
/** Online search answer: products (no banners), the shops that match, and whether there is more. */
export function parseSearch(r) {
  return { products: (r?.items ?? []).filter(x => x?.type === 'PRODUCT').map(productOf).filter(Boolean),
    stores: (r?.merchant_items ?? r?.merchants ?? []).filter(x => x?.type === 'STORE').map(storeOf).filter(Boolean),
    hasNext: r?.has_next === true, sessionId: typeof r?.session_id === 'string' ? r.session_id : null, filters: parseFilters(r?.filters),
    corrected: r?.query_correction?.correction_type && r.query_correction.correction_type !== 'NONE' ? str(r.query_correction.searched_query, 80) : null };
}
/** In-store map answer: one entry per branch, nearest first, with where it is and when it is open. */
export function parseNearby(r) {
  const out = [];
  for (const s of r?.stores ?? []) {
    const shop = storeOf(s); if (!shop) continue;
    for (const b of s.branches ?? []) {
      const lat = b?.location?.latitude, lon = b?.location?.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      out.push({ ...shop, branch: str(b.display_name, 80), city: str(b.city, 40), hours: str(b.work_time, 80), address: str(b.address, 200), lat, lon,
        distanceM: Number.isFinite(b.distance) ? Math.round(b.distance) : null, color: /^#[0-9a-f]{6}$/i.test(s.categories?.[0]?.map_icon_color ?? '') ? s.categories[0].map_icon_color : null });
    }
  }
  return out.sort((a, b) => (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9));
}
export function parseBranch(r) {
  if (!r || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return null;
  return { branch: str(r.displayName, 80), city: str(r.city, 40), address: str(r.address, 200), hours: str(r.workTime, 80), phone: /^0\d{9,10}$/.test(r.phoneNumber ?? '') ? r.phoneNumber : null,
    distanceM: Number.isFinite(r.distance) ? Math.round(r.distance) : null, lat: r.latitude, lon: r.longitude };
}

export function createSnappPay({ api, store, fetchImpl = globalThis.fetch?.bind(globalThis), now = () => Date.now() }) {
  let ids = null, events = null;                      // events: the person's in-store event channel, memory only                                     // analyticsId / universalAnalyticsId from the account summary, memory only
  let refreshing = null;
  async function refresh() {
    const s = store.snappPaySession(); if (!s) throw new SnappPayError('unauthenticated', 401);
    refreshing ??= api.snappPayRefresh(s.refresh).then(n => {
      if (store.snappPaySession() !== s) throw new SnappPayError('unauthenticated', 401);
      store.setSnappPaySession(n);
      return n;
    }).catch(e => {
      if (e?.status === 401 && store.snappPaySession() === s) store.setSnappPaySession(null);
      throw new SnappPayError(e?.status === 401 ? 'unauthenticated' : 'unavailable', e?.status ?? 0);
    })
      .finally(() => { refreshing = null; });
    return refreshing;
  }
  async function call(method, path, body, signal) {
    let s = store.snappPaySession();
    if (!s) throw new SnappPayError('unauthenticated', 401);
    if (s.expAt && s.expAt - now() < 60_000) s = await refresh();
    for (let attempt = 0; attempt < 2; attempt++) {
      let r;
      try {
        r = await fetchImpl(BASE + path, { method, signal, credentials: 'omit', cache: 'no-store', headers: { ...HEADERS, Authorization: `Bearer ${s.access}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      } catch (e) { if (signal?.aborted || e?.name === 'AbortError') throw new SnappPayError('aborted'); throw new SnappPayError('network'); }
      if (r.status === 401 && attempt === 0) { s = await refresh(); continue; }
      let j = null; try { j = await r.json(); } catch { j = null; }
      if (r.status === 401) { store.setSnappPaySession(null); throw new SnappPayError('unauthenticated', 401); }
      if (r.status === 429) throw new SnappPayError('rate_limited', 429);
      if (!r.ok || j?.successful === false) throw new SnappPayError('unavailable', r.status, typeof j?.errorData?.errorCode === 'string' ? j.errorData.errorCode.slice(0, 60) : null);
      return j?.response ?? null;
    }
    throw new SnappPayError('unauthenticated', 401);
  }
  async function account(signal) {
    const r = await call('GET', '/api/credit/api/v1/web/wallet/credit/homepage', null, signal);
    events = eventConfig(r) ?? events;
    if (typeof r?.analyticsId === 'string') ids = { user: r.analyticsId, universal: typeof r.universalAnalyticsId === 'string' ? r.universalAnalyticsId : undefined };
    return parseAccount(r);
  }
  const who = async signal => { if (!ids) await account(signal); return ids ? { user_id: ids.user, ...(ids.universal ? { universal_id: ids.universal } : {}) } : {}; };
  /** The branch of one shop (by its venture name) nearest to `at`, or null when it has none. */
  async function nearestOf(venture, at, signal) {
    if (!venture || !at) return null;
    const d = await call('GET', `/vitrine/api/v1/ventures/detail?name=${encodeURIComponent(venture)}`, null, signal);
    const n = d?.id ? await call('GET', `/vitrine/api/v1/venture-branches/nearest?ventureId=${encodeURIComponent(d.id)}&latitude=${at.lat}&longitude=${at.lon}`, null, signal) : null;
    return parseBranch(n);
  }
  return {
    linked: () => Boolean(store.snappPaySession()),
    account,
    /** The in-store event channel and a fresh token for it (read from the account summary when not known yet). */
    async eventChannel(signal) {
      if (!events) await account(signal);
      let s = store.snappPaySession();
      if (s?.expAt && s.expAt - now() < 120_000) s = await refresh();
      return events && s ? { config: events, accessToken: s.access } : null;
    },
    /** Confirms the purchase the cashier scanned, with the way the person chose (INSTALLMENT or POSTPAID). */
    async confirmInStore(paymentToken, method, signal) {
      if (!['INSTALLMENT', 'POSTPAID'].includes(method) || typeof paymentToken !== 'string' || !paymentToken) throw new SnappPayError('invalid');
      const r = await call('POST', '/api/credit/api/v1/web/payment/instore/withdraw/confirm', { paymentToken, paymentMethodTypeDto: method }, signal);
      const ipg = typeof r?.ipgUrl === 'string' && /^https:\/\/[a-z0-9.-]+\//i.test(r.ipgUrl) ? r.ipgUrl : null;
      return { ipgUrl: ipg };
    },
    async barcode(signal) {
      let session = store.snappPaySession();
      if (!session) throw new SnappPayError('unauthenticated', 401);
      if (refreshing || (session.expAt && session.expAt - now() < 60_000)) session = await refresh();
      const issue = () => {
        if (signal?.aborted) throw new SnappPayError('aborted');
        return api.snappPayBarcode(session.access, signal);
      };
      let result;
      try {
        result = await issue();
      } catch (error) {
        if (error?.status !== 401 || signal?.aborted) throw error;
        const current = store.snappPaySession();
        if (current !== session) throw new SnappPayError('unauthenticated', 401);
        session = await refresh();
        try { result = await issue(); }
        catch (retryError) {
          if (retryError?.status === 401 && store.snappPaySession() === session) store.setSnappPaySession(null);
          throw retryError;
        }
      }
      if (signal?.aborted || store.snappPaySession() !== session) throw new SnappPayError('aborted');
      return result;
    },
    /** Online products and shops for a query (Snapp Pay's searchwise). `page` starts at 1. */
    async search(query, { page = 1, sessionId = null, minToman, maxToman, sort = 'relevant', categories = [], merchants = [] } = {}, signal) {
      const price = minToman || maxToman ? { price: { ...(minToman ? { min: Math.round(minToman) * 10 } : {}), ...(maxToman ? { max: Math.round(maxToman) * 10 } : {}) } } : {};
      const ids = list => [...new Set((list ?? []).map(x => str(typeof x === 'string' ? x : x?.id, 80)).filter(Boolean))].slice(0, 10);
      const cats = ids(categories), sellers = ids(merchants);
      return parseSearch(await call('POST', '/api/credit/api/v2/web/wallet/credit/homepage/content/search', { ...(await who(signal)), query: String(query).slice(0, 80), sort_type: SORTS[sort] ?? SORTS.relevant, page_number: page,
        session_id: sessionId, disable_product_ads: false, disable_banner_ads: true, source: 'SNAPP_PAY',
        filters: { is_available: true, ...price, ...(cats.length ? { categories: cats } : {}), ...(sellers.length ? { merchants: sellers } : {}) }, auto_correction: true }, signal));
    },
    async suggest(query, signal) {
      const r = await call('POST', '/api/credit/api/v2/web/wallet/credit/homepage/content/search/suggest', { ...(await who(signal)), query: String(query).slice(0, 80), disable_product_ads: false }, signal);
      return { words: (r?.suggested_keywords ?? []).map(w => str(w, 60)).filter(Boolean).slice(0, 6),
        products: (r?.suggested_products ?? []).map(productOf).filter(Boolean).slice(0, 4), shops: (r?.suggested_merchants ?? []).map(storeOf).filter(Boolean).slice(0, 4) };
    },
    nearestBranch: (venture, at, signal) => nearestOf(venture, at, signal),
    /** In-store shops for a query; each with its nearest branch to `at` when a point is given (at most 6 shops). */
    async instore(query, at, signal) {
      const r = await call('POST', '/api/credit/api/v1/web/wallet/credit/homepage/content/search/instore', { query: String(query).slice(0, 80), page_number: 1, session_id: null, auto_correction: true }, signal);
      const shops = (r?.merchants ?? []).map(storeOf).filter(Boolean).slice(0, 6);
      if (!at) return shops.map(s => ({ ...s, nearest: null }));
      const out = [];
      for (let i = 0; i < shops.length; i += 3) {
        out.push(...await Promise.all(shops.slice(i, i + 3).map(async s => {
          try { return { ...s, nearest: await nearestOf(s.venture, at, signal) }; } catch (e) { if (e?.kind === 'unauthenticated' || e?.kind === 'aborted') throw e; return { ...s, nearest: null }; }
        })));
      }
      return out.sort((a, b) => (a.nearest?.distanceM ?? 1e9) - (b.nearest?.distanceM ?? 1e9));
    },
    /** Every in-store branch around a point (Snapp Pay's map), nearest first. */
    async nearby(at, { page = 1, category } = {}, signal) {
      const g = await api.geoCells(at.lat, at.lon, 7, 1, signal);
      // As Snapp Pay's own app sends it: the cell list with plain commas.
      const q = `resolution=${g.resolution}&page_size=20&page_number=${page}&hexagon_ids=${g.cells.join(',')}&latitude=${at.lat}&longitude=${at.lon}${category ? `&category=${encodeURIComponent(category)}` : ''}`;
      const r = await call('GET', `/api/map/api/v1/map/store/list?${q}`, null, signal);
      return { branches: parseNearby(r), hasNext: r?.has_next === true };
    },
  };
}
