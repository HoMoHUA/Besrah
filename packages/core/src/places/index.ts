// Named places of Iran (OpenStreetMap, built by scripts/places/build_places.py) for place search and the map's place icons.
// The index is read once on first use (a few MB gzipped); nothing about the caller is kept.
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

export const DEFAULT_PLACES_FILE = new URL('../../../../data/places/places-v1.json.gz', import.meta.url);

export interface PlaceClass { code: string; label: string; icon: string }
export interface PlaceRow { name: string; cls: number; lat: number; lon: number; area: number; /** ` name alt ` folded, for matching (the area's words are in index.areaKeys) */ key: string; nameLen: number }
export interface PlaceIndex { classes: PlaceClass[]; rows: PlaceRow[]; areas: string[]; areaKeys: string[]; builtAt: string; /** z13 tile -> row indexes (for map icons) */ tiles: Map<string, number[]> }

/** Persian/Arabic folding for matching: one form of ی/ک/ه, no diacritics or tatweel, Persian and Arabic digits to ASCII. */
export function fold(s: string): string {
  return s.normalize('NFKC').toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ۀة]/g, 'ه').replace(/[أإآ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ی')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[‌‍]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
export const tileOf = (lat: number, lon: number, z = 13): string => {
  const n = 2 ** z, x = Math.floor((lon + 180) / 360 * n);
  const r = lat * Math.PI / 180, y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
  return `${z}/${x}/${y}`;
};

export function parsePlaces(doc: unknown): PlaceIndex {
  const d = doc as { schema?: number; builtAt?: string; classes?: unknown[]; p?: unknown[]; areas?: unknown[] };
  if (d?.schema !== 1 || !Array.isArray(d.p) || !Array.isArray(d.classes) || !Array.isArray(d.areas)) throw new Error('bad places index');
  const classes = d.classes.map(c => { const [code, label, icon] = c as [string, string, string]; return { code, label, icon }; });
  const areas = d.areas.map(String), areaKeys = areas.map(a => ` ${fold(a)} `);
  const rows: PlaceRow[] = [], tiles = new Map<string, number[]>();
  for (const r of d.p) {
    const [name, alt, cls, la, lo, area] = r as [string, string, number, number, number, number];
    if (typeof name !== 'string' || !Number.isInteger(cls) || !classes[cls]) continue;
    const lat = la / 1e5, lon = lo / 1e5, nameKey = fold(name);
    const i = rows.push({ name, cls, lat, lon, area: Number.isInteger(area) && area < areas.length ? area : -1, nameLen: nameKey.length,
      key: alt ? ` ${nameKey} ${fold(alt)} ` : ` ${nameKey} ` }) - 1;
    const t = tileOf(lat, lon); const list = tiles.get(t); if (list) list.push(i); else tiles.set(t, [i]);
  }
  return { classes, rows, areas, areaKeys, builtAt: typeof d.builtAt === 'string' ? d.builtAt : '', tiles };
}

export function createPlacesStore(file: URL | string = DEFAULT_PLACES_FILE) {
  let loading: Promise<PlaceIndex | null> | null = null;
  return {
    get(): Promise<PlaceIndex | null> {
      loading ??= readFile(file).then(b => parsePlaces(JSON.parse(gunzipSync(b).toString('utf8')))).catch(() => { loading = null; return null; });
      return loading;
    },
  };
}

const R = 6371008.8, rad = Math.PI / 180;
export const distM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => {
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};
// Classes people usually mean when they type a bare name (university, hospital…) rank a little higher than a shop with it.
const CLASS_WEIGHT: Record<string, number> = { hospital: 6, university: 6, station: 6, airport: 6, bus_station: 5, mall: 5, gov: 4, police: 4, fire: 3, museum: 4, park: 4,
  school: 3, clinic: 3, mosque: 3, hotel: 3, sport: 3, market: 3, place: 4, cinema: 2, library: 2, bank: 1, fuel: 1, food: 1, pharmacy: 1, post: 1, parking: 0, office: 1, shop: 0 };
// Words that only say "in Mashhad" do not have to be in the place's name.
const CITY_WORDS = new Set(['مشهد', 'شهر', 'در']);
// Words a name often carries that do not make it a worse match («دانشگاه آزاد اسلامی مشهد» for «دانشگاه آزاد»).
const FILLER = /(^| )(مشهد|اسلامی|واحد|شهر|مقدس|استان|خراسان رضوی|ع|عج|ره)(?= |$)/g;

export interface PlaceHit { name: string; lat: number; lon: number; category: string; icon: string; area: string | null; distanceM: number | null; score: number }

/**
 * Places whose name (or other name, or area) contains every word typed, as a word start. Ranked by how well the name matches,
 * the kind of place, and closeness to `near` (where the person is looking). `radiusM` limits the search around `near`.
 */
export function searchPlaces(index: PlaceIndex, query: string, near: { lat: number; lon: number } | null, { limit = 8, radiusM = null as number | null } = {}): PlaceHit[] {
  const words = fold(query).split(' ').filter(w => w && !CITY_WORDS.has(w));
  if (!words.length || words.join('').length < 2) return [];
  const whole = words.join(' ');
  const hits: PlaceHit[] = [];
  for (const r of index.rows) {
    let ok = true;
    const areaKey = r.area >= 0 ? index.areaKeys[r.area]! : '';
    for (const w of words) if (!r.key.includes(` ${w}`) && !areaKey.includes(` ${w}`)) { ok = false; break; }
    if (!ok) continue;
    const nameKey = r.key.slice(1, 1 + r.nameLen), core = nameKey.replace(FILLER, ' ').replace(/ +/g, ' ').trim();
    const d = near ? distM(near, r) : null;
    if (radiusM !== null && d !== null && d > radiusM) continue;
    const c = index.classes[r.cls]!;
    let score = 0;
    if (nameKey === whole || core === whole) score += 40;              // exactly the name typed
    else if (core.startsWith(whole) || nameKey.startsWith(whole)) score += 25;
    else if (` ${nameKey} `.includes(` ${whole} `)) score += 18;       // the typed words, together, inside the name
    score += words.filter(w => ` ${nameKey}`.includes(` ${w}`)).length * 6;     // words found in the name itself (not only the area)
    score += CLASS_WEIGHT[c.code] ?? 0;
    score -= Math.min(10, Math.max(0, core.length - whole.length) / 6);         // shorter names are closer to what was typed
    if (d !== null) score -= Math.min(30, Math.log2(1 + d / 500) * 4);             // 500 m: −4, 4 km: −12.7, 30 km: −23.8
    hits.push({ name: r.name, lat: r.lat, lon: r.lon, category: c.label, icon: c.icon, area: r.area >= 0 ? index.areas[r.area] ?? null : null, distanceM: d === null ? null : Math.round(d), score: Math.round(score * 10) / 10 });
  }
  hits.sort((a, b) => b.score - a.score || (a.distanceM ?? 0) - (b.distanceM ?? 0));
  // the same place mapped twice (a node and its building) is shown once
  const out: PlaceHit[] = [];
  for (const h of hits) { if (!out.some(o => o.name === h.name && distM(o, h) < 150)) out.push(h); if (out.length >= limit) break; }
  return out;
}

/** Places of one z13 tile for the map icons: [icon, name, lat, lon], the important classes first. */
export function placesInTile(index: PlaceIndex, z: number, x: number, y: number, max = 400): Array<[string, string, number, number]> {
  const rows = index.tiles.get(`${z}/${x}/${y}`) ?? [];
  return rows.map(i => index.rows[i]!).filter(r => index.classes[r.cls]!.code !== 'place')
    .sort((a, b) => a.cls - b.cls).slice(0, max)
    .map(r => [index.classes[r.cls]!.icon, r.name, r.lat, r.lon]);
}

let shared: ReturnType<typeof createPlacesStore> | null = null;
/** One index per process, shared by place search and the map icons. */
export const sharedPlaces = () => (shared ??= createPlacesStore());

/** GET /app/api/map/places/13/:x/:y — the named places of one z13 tile for the map icons (same host, no caller data kept). */
export function registerPlaceTiles(app: import('fastify').FastifyInstance, store: { get(): Promise<PlaceIndex | null> } = sharedPlaces()) {
  app.get<{ Params: { z: string; x: string; y: string } }>('/app/api/map/places/:z/:x/:y', async (req, reply) => {
    const { z, x, y } = req.params;
    if (z !== '13' || !/^\d{1,4}$/.test(x) || !/^\d{1,4}$/.test(y) || Number(x) >= 8192 || Number(y) >= 8192) return reply.code(404).send({ error: 'tile_not_found' });
    const index = await store.get();
    if (!index) return reply.code(503).header('Retry-After', '30').send({ error: 'places_unavailable' });
    return reply.header('Cache-Control', 'public, max-age=86400').header('X-Content-Type-Options', 'nosniff')
      .send({ v: 1, p: placesInTile(index, 13, Number(x), Number(y)) });
  });
}
