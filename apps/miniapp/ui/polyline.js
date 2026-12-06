// Encoded polylines (Google format, 5 decimals) as the planner sends route lines. Anything malformed gives [] so the map
// simply draws no line.
export function decodePolyline(path) {
  if (typeof path !== 'string' || path.length < 2 || path.length > 12000) return [];
  const out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let result = 0, shift = 0, byte;
    do {
      if (i >= path.length || shift > 30) return null;
      byte = path.charCodeAt(i++) - 63;
      result |= (byte & 0x1f) << shift; shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < path.length) {
    const a = next(), b = next();
    if (a === null || b === null) return [];
    lat += a; lon += b;
    if (Math.abs(lat) > 9e6 || Math.abs(lon) > 18e6) return [];
    out.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return out;
}

const R = 6371008.8, RAD = Math.PI / 180;
/** Metres between two nearby points (equirectangular; ample at city scale). */
export function metersBetween(a, b) {
  const x = (b.lon - a.lon) * RAD * Math.cos((a.lat + b.lat) / 2 * RAD), y = (b.lat - a.lat) * RAD;
  return R * Math.hypot(x, y);
}

/**
 * Where a position sits on a route: the nearest point on the line, the distance already travelled along it, the distance
 * left and how far the position is from the line. Pure and local: the position never leaves the device.
 * Returns null for a route with fewer than two points or a position that is not finite.
 */
export function snapToRoute(points, pos) {
  if (!Array.isArray(points) || points.length < 2 || !Number.isFinite(pos?.lat) || !Number.isFinite(pos?.lon)) return null;
  let total = 0, best = null, run = 0;
  const lens = [];
  for (let i = 1; i < points.length; i++) { lens.push(metersBetween(points[i - 1], points[i])); total += lens[i - 1]; }
  const cos = Math.cos(pos.lat * RAD);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const ax = (a.lon - pos.lon) * RAD * cos * R, ay = (a.lat - pos.lat) * RAD * R, bx = (b.lon - pos.lon) * RAD * cos * R, by = (b.lat - pos.lat) * RAD * R;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const off = Math.hypot(ax + dx * t, ay + dy * t);
    if (!best || off < best.offM) best = { index: i - 1, t, offM: off, alongM: run + lens[i - 1] * t };
    run += lens[i - 1];
  }
  return { ...best, totalM: total, remainingM: Math.max(0, total - best.alongM),
    point: { lat: points[best.index].lat + (points[best.index + 1].lat - points[best.index].lat) * best.t, lon: points[best.index].lon + (points[best.index + 1].lon - points[best.index].lon) * best.t } };
}

export const OFF_ROUTE_M = 60, ARRIVED_M = 40;
/** Follow state from the last few fixes: needs 3 consecutive far fixes before saying off-route (one noisy fix is not a detour). */
export function followState(points, fixes) {
  const snaps = fixes.map(f => snapToRoute(points, f)).filter(Boolean);
  const last = snaps.at(-1);
  if (!last) return { status: 'waiting' };
  const end = points.at(-1), here = fixes.at(-1);
  if (metersBetween(here, end) <= ARRIVED_M) return { status: 'arrived', snap: last };
  const recent = snaps.slice(-3);
  if (recent.length === 3 && recent.every(s => s.offM > OFF_ROUTE_M)) return { status: 'off_route', snap: last };
  return { status: 'on_route', snap: last };
}
