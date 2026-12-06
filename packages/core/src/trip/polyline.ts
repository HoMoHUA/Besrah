// Encoded polylines (Google format, 5 decimals), the shape Neshan returns routes in. The server only validates and passes
// them on; the Mini App decodes them to draw the route on its own map.
const VALID = /^[?-~]{2,12000}$/;   // characters 63..126, the whole alphabet of the format

/** A provider's polyline string if it is well formed and bounded, else null (a bad string must never reach the map). */
export function cleanPath(value: unknown): string | null {
  return typeof value === 'string' && VALID.test(value) && decodePolyline(value) !== null ? value : null;
}

export function decodePolyline(path: string): Array<[number, number]> | null {
  const out: Array<[number, number]> = [];
  let i = 0, lat = 0, lon = 0;
  const next = (): number | null => {
    let result = 0, shift = 0, byte: number;
    do {
      if (i >= path.length || shift > 30) return null;
      byte = path.charCodeAt(i++) - 63;
      result |= (byte & 0x1f) << shift; shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < path.length) {
    const dLat = next(), dLon = next();
    if (dLat === null || dLon === null) return null;
    lat += dLat; lon += dLon;
    const p: [number, number] = [lat / 1e5, lon / 1e5];
    if (!(p[0] >= -90 && p[0] <= 90 && p[1] >= -180 && p[1] <= 180)) return null;
    out.push(p);
  }
  return out;
}

export function encodePolyline(points: ReadonlyArray<readonly [number, number]>): string {
  let out = '', pLat = 0, pLon = 0;
  const put = (delta: number): void => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    out += String.fromCharCode(v + 63);
  };
  for (const [la, lo] of points) {
    const a = Math.round(la * 1e5), b = Math.round(lo * 1e5);
    put(a - pLat); put(b - pLon); pLat = a; pLon = b;
  }
  return out;
}

/** One turn instruction as the provider gives it: Persian text, maneuver kind and where it starts. */
export interface RouteStep { text: string; kind: string; modifier: string | null; lat: number; lon: number; distanceM: number }
const KINDS = new Set(['depart', 'turn', 'new name', 'continue', 'merge', 'on ramp', 'off ramp', 'fork', 'end of road', 'roundabout', 'rotary', 'roundabout turn', 'exit roundabout', 'exit rotary', 'notification', 'arrive']);
const MODIFIERS = new Set(['uturn', 'sharp right', 'right', 'slight right', 'straight', 'slight left', 'left', 'sharp left']);
const clean = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
/** The provider's steps, validated and bounded (at most 120); anything malformed is dropped, never repaired by guessing. */
export function cleanSteps(value: unknown): RouteStep[] {
  if (!Array.isArray(value)) return [];
  const out: RouteStep[] = [];
  for (const s of value.slice(0, 120)) {
    if (!s || typeof s !== 'object') continue;
    const x = s as Record<string, unknown>;
    const at = x.start_location, text = clean(x.instruction, 160), kind = clean(x.type, 24);
    if (!Array.isArray(at) || at.length < 2 || typeof at[0] !== 'number' || typeof at[1] !== 'number') continue;
    const [lon, lat] = at as [number, number];
    if (!text || !KINDS.has(kind) || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const d = (x.distance as { value?: unknown } | undefined)?.value, mod = clean(x.modifier, 16);
    out.push({ text, kind, modifier: MODIFIERS.has(mod) ? mod : null, lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, distanceM: typeof d === 'number' && Number.isFinite(d) && d >= 0 ? Math.round(d) : 0 });
  }
  return out;
}
