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
