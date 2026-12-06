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
