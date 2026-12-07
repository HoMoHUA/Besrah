// The person's own Snapp account beyond a single ride: rating, debt, unseen discount codes, Snapp Club points and their
// past rides (without names, addresses or drivers). Asked with the person's own session; kept in this page's memory only
// and asked again at most every 30 minutes. From the past rides: what this trip usually costs them, and their spending.
const TTL_MS = 30 * 60 * 1000;
const PAGES = 4;   // 4 × 15 rides: about the last two or three months for a regular rider

export function createSnappInsights({ api, store, now = () => Date.now() }) {
  let cache = null, pending = null, owner = null;
  const listeners = new Set();
  async function load(force = false) {
    const session = store?.snappSession?.();
    if (!session || typeof api?.snappAccountSummary !== 'function') return null;
    const who = session.deviceId ?? session.refresh ?? '';
    if (owner !== who) { cache = null; owner = who; }
    if (!force && cache && now() - cache.at < TTL_MS) return cache;
    if (pending) return pending;
    pending = (async () => {
      try {
        const d = await api.snappAccountSummary(session, PAGES);
        if (owner !== who) return null;
        cache = { at: now(), summary: d.summary ?? {}, rides: Array.isArray(d.rides) ? d.rides : [] };
        listeners.forEach(f => { try { f(cache); } catch { /* a listener never breaks the others */ } });
        return cache;
      } finally { pending = null; }
    })();
    return pending;
  }
  return { load, peek: () => cache, subscribe(f) { listeners.add(f); return () => listeners.delete(f); }, clear() { cache = null; owner = null; } };
}

const R = 6371000, rad = d => (d * Math.PI) / 180;
export function metres(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}
const median = xs => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

/** What this person paid before between about the same pickup and drop-off (finished rides only, same direction). */
export function usualPrice(rides, from, to, { radiusM = 450, service = null } = {}) {
  if (!Array.isArray(rides) || !from || !to) return null;
  const same = rides.filter(r => r?.finished && r.priceToman > 0 && (service === null || r.service === service) && r.from && r.to && metres(r.from, from) <= radiusM && metres(r.to, to) <= radiusM)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!same.length) return null;
  const prices = same.map(r => r.priceToman);
  return { count: same.length, medianToman: median(prices), lowToman: Math.min(...prices), highToman: Math.max(...prices), lastToman: same[0].priceToman, lastAt: same[0].at };
}

/** Finished rides and what they cost in the last `days` days (from the rides Snapp returned; older pages are not asked). */
export function spending(rides, nowMs, days = 30) {
  if (!Array.isArray(rides)) return { count: 0, toman: 0, cancelled: 0 };
  const since = nowMs - days * 86400000;
  const recent = rides.filter(r => Date.parse(r?.at) >= since);
  const done = recent.filter(r => r.finished && r.priceToman > 0);
  return { count: done.length, toman: done.reduce((s, r) => s + r.priceToman, 0), cancelled: recent.filter(r => !r.finished).length };
}

