import { isPersian } from '../persian.js';
import { h, icon, reducedMotion } from './dom.js';
import { fa } from '../format.js';
import { snapToRoute } from './polyline.js';

const TILE = 256;
const EXTENT = 4096;
const MIN_ZOOM = 5, MAX_ZOOM = 19;
const TILE_CACHE = 400, BITMAP_CACHE = 48, MAX_BITMAP = 1024, MAX_PENDING = 16, PAINTS_PER_FRAME = 3;
const DEFAULT_POINT = { lat: 36.297, lon: 59.606 };
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function projectMapPoint({ lat, lon }) {
  const sin = Math.sin(clamp(lat, -85.05112878, 85.05112878) * Math.PI / 180);
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

export function mapPointAt({ x, y }) {
  return { lon: x * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI };
}

function trace(ctx, points) {
  let x = points[0], y = points[1];
  ctx.moveTo(x, y);
  for (let i = 2; i < points.length; i += 2) {
    x += points[i]; y += points[i + 1];
    ctx.lineTo(x, y);
  }
}

/**
 * The map. In a sheet it picks one point (`label`, `onPick`, `onClose`). Inline (`inline: true`) it is the trip page's main
 * surface: `choices` are the buttons over its lower edge (each gets the point under the pin), `markers()` returns the points
 * already chosen, `onLocate` adds a «my location» button, and `recenter(point)` moves the view.
 *
 * Smoothness: each tile is painted once into a bitmap and reused while panning and zooming; a tile that is still loading is
 * covered by its parent (zooming in) or its children (zooming out), so the map never flashes blank; zoom buttons, wheel and
 * double-tap animate, and pinch/wheel zoom around the fingers or the cursor.
 */
// Map badges for named places: a small drawn sign (or a Persian letter) per kind, a colour, the zoom it starts at, and whether its
// name is written next to it. No Latin letters: the map speaks Persian only (owner, 2026-12-07). Signs are 12×12 SVG paths.
// Badges use the HMSymbol icon font (the app's own, PUA codepoints from vendor/hm7/components/bundle.css).
const ICON = { hospital: 0xF0301, stethoscope: 0xF031D, pharmacy: 0xF02F8, cap: 0xF0697, book: 0xF07C9, star: 0xF0009, flame: 0xF00F3, building: 0xF02B8, mosque: 0xF04F6,
  tram: 0xF02DD, bus: 0xF0264, plane: 0xF0113, bag: 0xF01F8, cart: 0xF01FC, card: 0xF0275, fuel: 0xF01AD, bed: 0xF063F, leaf: 0xF03F8, ball: 0xF06AB, fork: 0xF00F5,
  film: 0xF047C, library: 0xF0187, mail: 0xF0089, parking: 0xF01C5, store: 0xF0698 };
const ICON_FONT = '"HMSymbol"';
const PLACE_ZOOM = 14.5, PLACE_NAME_ZOOM = 15.5;
const PLACE_ICON = {
  H: { ico: 'hospital', color: '#D92D20', z: 14.5, named: true }, clinic: { ico: 'stethoscope', color: '#E04F5F', z: 16, named: true },
  pharmacy: { ico: 'pharmacy', color: '#12B76A', z: 16.5, named: false }, university: { ico: 'cap', color: '#6941C6', z: 14.5, named: true },
  school: { ico: 'book', color: '#7A5AF8', z: 16, named: false }, police: { ico: 'star', color: '#1849A9', z: 14.5, named: true },
  fire: { ico: 'flame', color: '#C4320A', z: 15, named: true }, gov: { ico: 'building', color: '#475467', z: 16, named: true },
  mosque: { ico: 'mosque', color: '#087443', z: 15.5, named: true }, rail: { ico: 'tram', color: '#B42318', z: 14.5, named: true },
  bus: { ico: 'bus', color: '#0086C9', z: 15, named: true }, airport: { ico: 'plane', color: '#155EEF', z: 14.5, named: true },
  mall: { ico: 'bag', color: '#DD2590', z: 15, named: true }, cart: { ico: 'cart', color: '#C11574', z: 16, named: true },
  bank: { ico: 'card', color: '#B54708', z: 16.5, named: false }, fuel: { ico: 'fuel', color: '#344054', z: 15.5, named: true },
  hotel: { ico: 'bed', color: '#0E9384', z: 16, named: true }, museum: { ico: 'building', color: '#B93815', z: 15, named: true },
  park: { ico: 'leaf', color: '#3B7C0F', z: 15, named: true }, sport: { ico: 'ball', color: '#4E5BA6', z: 16, named: true },
  food: { ico: 'fork', color: '#E62E05', z: 17, named: false }, cinema: { ico: 'film', color: '#7839EE', z: 16, named: true },
  library: { ico: 'library', color: '#5925DC', z: 16.5, named: false }, post: { ico: 'mail', color: '#B54708', z: 16.5, named: false },
  parking: { ico: 'parking', color: '#155EEF', z: 16.5, named: false }, shop: { ico: 'store', color: '#667085', z: 17.5, named: false },
  office: { ico: 'store', color: '#667085', z: 17.5, named: false },
};
export function createMapPicker({ label, start = DEFAULT_POINT, other, onPick, onClose, inline = false, choices = null, markers = null, routes = null, live = null, onInteract = null, zoom: startZoom = 15, onLocate = null, overlay = null, focusY = 0.5, quiet = false, transit = null, onMove = null, onSettle = null }) {
  let focus = focusY;
  // `focus`: where the pin sits, as a share of the map's height (a card over the lower part moves it up). The picked point
  // is always the one under the pin.
  const canvas = h('canvas', { tabindex: 0, 'aria-label': 'نقشه. با کلیدهای جهت حرکت کنید و با مثبت و منفی بزرگ‌نمایی را تغییر دهید.' });
  const status = h('p', { class: ['fd-note', 'tp-map__status'], role: 'status' });
  const pickAt = (name, fn) => {
    const { lat, lon } = mapPointAt(center);
    fn({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, precision: 'coordinates', name: typeof name === 'function' ? name() : name });
  };
  const confirms = (choices ?? [{ text: `تأیید ${label}`, name: `${label} روی نقشه`, onPick }]).map(c =>
    h('button', { type: 'button', class: ['cm-btn', c.ghost && 'cm-btn--ghost'], disabled: true, onClick: () => pickAt(c.name ?? c.text, c.onPick) }, c.text));
  let confirmOff = null;
  const setConfirm = off => {
    if (off === confirmOff) return;
    confirmOff = off;
    for (const b of confirms) { b.disabled = off; if (off) b.setAttribute?.('disabled', 'true'); else b.removeAttribute?.('disabled'); }
  };
  const context = canvas.getContext?.('2d') ?? null;
  const cache = new Map(), pending = new Map(), bitmaps = new Map();
  // Named places (hospital, university, police…) of each z13 tile, from the same host; drawn as small badges when zoomed in.
  const placeTiles = new Map();
  function placesOf(key) {
    if (placeTiles.has(key)) return placeTiles.get(key);
    placeTiles.set(key, undefined);
    if (placeTiles.size > 400) placeTiles.delete(placeTiles.keys().next().value);
    fetch(new URL(`api/map/places/${key}`, document.baseURI)).then(r => (r.ok ? r.json() : null))
      .then(d => { placeTiles.set(key, Array.isArray(d?.p) ? d.p : []); schedule(); }).catch(() => placeTiles.set(key, []));
    return undefined;
  }
  let center = projectMapPoint(start);
  let zoom = clamp(startZoom, MIN_ZOOM, MAX_ZOOM), target = zoom, anchor = null;
  let frame = 0, active = false, idleTimer = 0, interacting = false, lastTap = null;
  // The route line's glowing head runs origin to destination for a few laps whenever the route changes, then rests.
  let routeStart = 0, routeUntil = 0;
  const LAP_MS = 2600, LAPS = 3;
  const pointers = new Map();
  const coords = () => {
    const { lat, lon } = mapPointAt(center);
    return `${fa(lat.toFixed(5))}، ${fa(lon.toFixed(5))}`;
  };
  const observe = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  // While the map moves the pin lifts (its shadow stays on the point), and settles when the map stops.
  let movingEl = null;
  // `onMove()` when the map starts moving, `onSettle(point)` once it has stopped (the pin's point), e.g. to read its street.
  let settled = true, settleTimer = 0;
  const settleSoon = (ms = 260) => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { if (interacting || fling) return; settled = true; onSettle?.(mapPointAt(center)); }, ms);
  };
  const touch = () => {
    interacting = true;
    if (settled) { settled = false; onMove?.(); }
    movingEl?.classList.add('is-moving');
    clearTimeout(idleTimer); clearTimeout(settleTimer);
    idleTimer = setTimeout(() => { interacting = false; if (!fling) { movingEl?.classList.remove('is-moving'); settleSoon(); } schedule(); }, 160);
  };
  let busStopsOn = true;
  // A flick keeps the map gliding and slowing down, as in other map apps (velocity in CSS px per ms, from the last moves).
  let fling = 0, velocity = { x: 0, y: 0 };
  const stopFling = () => { if (fling) cancelAnimationFrame(fling); fling = 0; };
  function startFling() {
    let v = { ...velocity }, last = performance.now();
    if (Math.hypot(v.x, v.y) < 0.15) return;
    const step = now => {
      const dt = Math.min(48, now - last); last = now;
      move(v.x * dt, v.y * dt);
      const k = Math.pow(0.94, dt / 16); v = { x: v.x * k, y: v.y * k };
      fling = Math.hypot(v.x, v.y) > 0.02 ? requestAnimationFrame(step) : 0;
      if (!fling) touch();
    };
    fling = requestAnimationFrame(step);
  }

  function schedule() {
    if (active && !frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function remember(map, key, value, limit) {
    map.delete(key); map.set(key, value);
    while (map.size > limit) map.delete(map.keys().next().value);
  }

  /** The tile's data if it is here; starts loading it otherwise (`undefined` = loading, `false` = failed, `null` = empty sea). */
  // A tile that failed (a refused or broken answer, e.g. a rate limit while zooming fast) is asked again after a short wait
  // instead of staying a blurry stand-in for good.
  const retryAt = new Map();
  function getTile(key, load = true) {
    if (cache.has(key)) {
      const tile = cache.get(key);
      if (tile === false && load && Date.now() >= (retryAt.get(key) ?? 0)) cache.delete(key);
      else { remember(cache, key, tile, TILE_CACHE); return tile; }
    }
    if (load && !pending.has(key) && pending.size < MAX_PENDING) {
      const request = new AbortController();
      pending.set(key, request);
      let timedOut = false, failWait = 6000;
      const timeout = setTimeout(() => { timedOut = true; request.abort(); }, 10000);
      fetch(new URL(`api/map/tiles/${key}`, document.baseURI), { signal: request.signal })
        .then(response => {
          if (response.status === 204) return null;
          if (response.status === 429) { const s = Number(response.headers?.get?.('Retry-After')); failWait = (Number.isFinite(s) && s > 0 ? Math.min(30, s) : 2) * 1000; }
          if (!response.ok) throw new Error('map unavailable');
          return response.json();
        })
        .then(tile => remember(cache, key, tile, TILE_CACHE))
        .catch(() => {
          if (request.signal.aborted && !timedOut) return;
          remember(cache, key, false, TILE_CACHE);
          retryAt.set(key, Date.now() + failWait);
          if (retryAt.size > TILE_CACHE) retryAt.delete(retryAt.keys().next().value);
          setTimeout(schedule, failWait + 50);
        })
        .finally(() => {
          clearTimeout(timeout);
          pending.delete(key);
          schedule();
        });
    }
    return undefined;
  }

  /** Paints the tile's areas and lines in tile units (0..EXTENT); `px` is how many device pixels the whole tile covers. */
  function paint(ctx, tile, px, colors) {
    const scale = px / EXTENT;
    const area = (rings, fill) => {
      ctx.fillStyle = fill; ctx.beginPath();
      for (const ring of rings) { trace(ctx, ring); ctx.closePath(); }
      ctx.fill('evenodd');
    };
    const line = (runs, stroke, width) => {
      ctx.strokeStyle = stroke; ctx.lineWidth = width / scale; ctx.beginPath();
      for (const run of runs) trace(ctx, run);
      ctx.stroke();
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const rings of tile.w ?? []) area(rings, colors.water);
    for (const [, ...rings] of tile.g ?? []) area(rings, colors.green);
    for (const [kind, , ...runs] of tile.l ?? []) line(runs, kind >= 30 ? colors.rail : colors.water, (kind >= 30 ? 1.5 : 2) * colors.dpr);
    for (const [kind, , ...runs] of tile.r ?? []) {
      const width = (kind <= 2 ? 4 : kind <= 4 ? 3 : 1.7) * colors.dpr;
      line(runs, colors.casing, width + 1.5 * colors.dpr);
    }
    for (const [kind, , ...runs] of tile.r ?? []) {
      const width = (kind <= 2 ? 4 : kind <= 4 ? 3 : 1.7) * colors.dpr;
      line(runs, kind <= 2 ? colors.main : colors.road, width);
    }
  }

  // Painting a bitmap costs a few milliseconds, so a frame paints at most PAINTS_PER_FRAME; the rest show their old bitmap
  // (stretched) or a stand-in and are painted in the next frames. During a gesture an existing bitmap is only stretched.
  let budget = 0, owed = false, busy = false;
  /** A bitmap of the tile at about `want` device pixels (rounded to half-octaves so a pinch does not repaint every frame). */
  // `part` = { f, sx, sy }: only that part of the tile (cut f×f), for deep zooms where the whole tile would be too big.
  function bitmapFor(key, tile, want, colors, part) {
    const have = bitmaps.get(key);
    const usable = have && have.theme === colors.theme ? have : null;
    const px = Math.round(clamp(2 ** (Math.round(Math.log2(want) * 2) / 2), 128, MAX_BITMAP));
    if (usable && (usable.px === px || busy)) { remember(bitmaps, key, usable, BITMAP_CACHE); return usable; }
    if (budget <= 0) { owed = true; return usable; }
    budget--;
    const size = px;
    const surface = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = surface.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = colors.ground; ctx.fillRect(0, 0, size, size);
    const f = part?.f ?? 1;
    ctx.scale(size * f / EXTENT, size * f / EXTENT);
    if (part) ctx.translate(-part.sx * EXTENT / f, -part.sy * EXTENT / f);
    paint(ctx, tile, size * f, colors);
    const out = { px: size, theme: colors.theme, surface };
    remember(bitmaps, key, out, BITMAP_CACHE);
    return out;
  }

  function drawPlaces(ctx, keys, world, x0, y0, width, height, occupied, style, color) {
    const named = zoom >= PLACE_NAME_ZOOM;
    let icons = 0, names = 0;
    ctx.font = `bold 11px ${style.fontFamily}`;
    for (const key of keys) {
      const list = placesOf(key);
      if (!list) continue;
      for (const [icon, name, lat, lon] of list) {
        const meta = PLACE_ICON[icon] ?? PLACE_ICON.shop;
        if (zoom < meta.z || (transit && (icon === 'bus' || (icon === 'rail' && nearMetro(lat, lon))))) continue;
        const p = projectMapPoint({ lat, lon }), x = p.x * world - x0, y = p.y * world - y0;
        if (x < 10 || x > width - 10 || y < 10 || y > height - 10) continue;
        if (occupied.some(([px, py, pw]) => Math.abs(x - px) < pw + 10 && Math.abs(y - py) < 18)) continue;
        if (icons >= 70) return;
        icons++;
        ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fillStyle = meta.color; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = color('--surface'); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `13px ${ICON_FONT}`; ctx.fillText(String.fromCodePoint(ICON[meta.ico] ?? ICON.store), x, y + 0.5);
        let w = 10;
        if (named && names < 35 && meta.named) {
          ctx.font = `11px ${style.fontFamily}`;
          const label = faDigits(name.length > 26 ? `${name.slice(0, 25)}…` : name);
          const tw = ctx.measureText(label).width;
          const lx = x - 12 - tw / 2;          // to the left of the badge (RTL reading)
          if (lx - tw / 2 > 2 && !occupied.some(([px, py, pw]) => Math.abs(lx - px) < pw + tw / 2 && Math.abs(y - py) < 16)) {
            ctx.lineWidth = 3; ctx.strokeStyle = color('--surface'); ctx.fillStyle = meta.color;
            ctx.strokeText(label, lx, y); ctx.fillText(label, lx, y);
            occupied.push([lx, y, tw / 2 + 2]); names++;
          }
        }
        occupied.push([x, y, w]);
      }
    }
  }

  // Bus stops of each z13 tile (official municipal list, from this app's server) and metro stations: drawn as badges and
  // tappable. `transit`: { stations: () => [{name, lat, lon, lines}], busStops: true, onStation(st), onBusStop(stop) }.
  const stopTiles = new Map();
  function stopsOf(key) {
    if (stopTiles.has(key)) return stopTiles.get(key);
    stopTiles.set(key, undefined);
    if (stopTiles.size > 300) stopTiles.delete(stopTiles.keys().next().value);
    fetch(new URL(`api/bus/stops/tile/${key}`, document.baseURI)).then(r => (r.ok ? r.json() : null))
      .then(d => { stopTiles.set(key, Array.isArray(d?.s) ? d.s : []); schedule(); }).catch(() => stopTiles.set(key, []));
    return undefined;
  }
  let hits = [];
  // A railway place within ~250 m of a metro station is that station: the M badge stands for it.
  const nearMetro = (lat, lon) => (transit?.stations?.() ?? []).some(st => Math.abs(st.lat - lat) < 0.0023 && Math.abs(st.lon - lon) < 0.0028);
  // Owner 2026-12-08: metro and bus marks only when close in (not over the whole city), as tidy rounded tiles.
  const METRO_Z = 14, METRO_NAME_Z = 15, BUS_Z = 16, BUS_NAME_Z = 17.5;
  /** One transit mark: a rounded square in the line's colour, a thin white rim, a soft shadow and a centred glyph. */
  function transitTile(ctx, x, y, size, fill, surface, glyph) {
    const h = size / 2, k = size * 0.3;
    ctx.save();
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - h, y - h, size, size, k) : ctx.rect(x - h, y - h, size, size);
    ctx.shadowColor = 'rgba(16, 24, 40, .22)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = fill; ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.lineWidth = 1.75; ctx.strokeStyle = surface; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(size * 0.62)}px ${ICON_FONT}`; ctx.fillText(String.fromCodePoint(glyph), x, y + 0.5);
    ctx.restore();
  }
  function drawTransit(ctx, keys, world, x0, y0, width, height, occupied, style, color) {
    hits = [];
    if (!transit) return;
    const surface = color('--surface') || '#fff';
    const inView = (x, y) => x > -12 && x < width + 12 && y > -12 && y < height + 12;
    if (zoom >= METRO_Z) {
      const metro = color('--map-metro') || '#1d3f8f', size = zoom >= 16 ? 24 : 21;
      for (const st of transit.stations?.() ?? []) {
        if (!Number.isFinite(st?.lat) || !Number.isFinite(st?.lon)) continue;
        const p = projectMapPoint(st), x = p.x * world - x0, y = p.y * world - y0;
        if (!inView(x, y)) continue;
        transitTile(ctx, x, y, size, metro, surface, ICON.tram);
        hits.push({ x, y, r: 20, kind: 'metro', item: st });
        if (zoom >= METRO_NAME_Z) {
          ctx.font = `bold 11.5px ${style.fontFamily}`;
          const label = faDigits(st.name), tw = ctx.measureText(label).width, ly = y + size / 2 + 10;
          ctx.lineWidth = 3; ctx.strokeStyle = surface; ctx.fillStyle = metro; ctx.strokeText(label, x, ly); ctx.fillText(label, x, ly);
          occupied.push([x, ly, tw / 2 + 2]);
        }
        occupied.push([x, y, size / 2 + 3]);
      }
    }
    if (transit.busStops && busStopsOn && zoom >= BUS_Z) {
      const bus = color('--map-bus') || PLACE_ICON.bus.color;
      let names = 0;
      for (const key of keys) {
        for (const [number, name, lat, lon] of stopsOf(key) ?? []) {
          const p = projectMapPoint({ lat, lon }), x = p.x * world - x0, y = p.y * world - y0;
          if (!inView(x, y)) continue;
          // Two stops on both sides of a street, or a stop at a metro station: one mark, never a pile.
          if (occupied.some(([px, py, pw]) => Math.abs(x - px) < pw + 9 && Math.abs(y - py) < 18)) continue;
          transitTile(ctx, x, y, 18, bus, surface, ICON.bus);
          hits.push({ x, y, r: 16, kind: 'bus', item: { number, name, lat, lon } });
          if (zoom >= BUS_NAME_Z && names < 30 && !/^بدون نام/.test(name)) {
            ctx.font = `bold 10.5px ${style.fontFamily}`;
            const label = faDigits(name.replace(/^\s*ایستگاه\s*/, '').slice(0, 24)), tw = ctx.measureText(label).width;
            const lx = x - 12 - tw / 2;
            if (!occupied.some(([px, py, pw]) => Math.abs(lx - px) < pw + tw / 2 && Math.abs(y - py) < 15)) {
              ctx.lineWidth = 3; ctx.strokeStyle = surface; ctx.fillStyle = bus; ctx.strokeText(label, lx, y); ctx.fillText(label, lx, y);
              occupied.push([lx, y, tw / 2 + 2]); names++;
            }
          }
          occupied.push([x, y, 11]);
        }
      }
    }
  }
  /** The transit badge under a tap (canvas coordinates), the nearest within its radius. */
  function hitAt(cx, cy) {
    let best = null, bestD = Infinity;
    for (const t of hits) { const d = Math.hypot(t.x - cx, t.y - cy); if (d <= t.r && (d < bestD || (t.kind === 'metro' && best?.kind === 'bus' && d < bestD + 6))) { best = t; bestD = d; } }
    return best;
  }

  let sized = '', frameWasBusy = false;
  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    // Animated zoom (buttons, wheel, keys, double-tap) eases toward the target around its anchor point.
    if (Math.abs(target - zoom) > 0.002) {
      const next = Math.abs(target - zoom) < 0.01 ? target : zoom + (target - zoom) * 0.28;
      zoomAround(next, anchor);
      schedule();
    } else if (zoom !== target) zoomAround(target, anchor);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size2 = `${width}x${height}@${dpr}`;
    if (size2 !== sized) {
      sized = size2;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const style = getComputedStyle(canvas);
    const color = key => style.getPropertyValue(key).trim();
    const colors = { ground: color('--map-ground'), water: color('--map-water'), green: color('--map-green'), rail: color('--map-rail'),
      casing: color('--line'), main: color('--map-main-road'), road: color('--map-road'), dpr };
    colors.theme = Object.values(colors).join('|');
    context.fillStyle = colors.ground;
    context.fillRect(0, 0, width, height);
    const world = TILE * 2 ** zoom;
    const tileZoom = zoom >= 13 ? 13 : zoom >= 10 ? 10 : 7;
    const n = 2 ** tileZoom, size = world / n;
    const x0 = center.x * world - width / 2, y0 = center.y * world - height * focus;
    busy = interacting || pointers.size > 0 || zoom !== target;
    budget = PAINTS_PER_FRAME; owed = false;
    const labels = [];
    const visible = new Set();
    let loading = false, unavailable = false, hasData = false, blank = false;
    // Up to MAX_BITMAP device pixels a tile is one bitmap. Deeper, the tile is cut into parts of 256–512 CSS pixels, each
    // its own sharp bitmap, so neither a still map nor a pinch ever shows a tile stretched many times over.
    const blit = (key, tile, left, top, tileSize) => {
      const want = tileSize * dpr;
      if (want <= MAX_BITMAP * 1.5) {
        const bmp = bitmapFor(key, tile, want, colors);
        if (!bmp) return false;
        context.drawImage(bmp.surface, left, top, tileSize + 0.5, tileSize + 0.5);
        return true;
      }
      const f = 2 ** Math.max(1, Math.floor(Math.log2(tileSize / TILE))), part = tileSize / f;
      let all = true;
      for (let sy = Math.max(0, Math.floor(-top / part)); sy < Math.min(f, Math.ceil((height - top) / part)); sy++) {
        for (let sx = Math.max(0, Math.floor(-left / part)); sx < Math.min(f, Math.ceil((width - left) / part)); sx++) {
          const pl = left + sx * part, pt = top + sy * part;
          const bmp = bitmapFor(`${key}@${f}/${sx}/${sy}`, tile, part * dpr, colors, { f, sx, sy });
          if (bmp) { context.drawImage(bmp.surface, pl, pt, part + 0.5, part + 0.5); continue; }
          // Not painted yet (a few parts a frame): a coarser part, or the whole tile, cut to this part stands in.
          let shown = false;
          for (let g = f / 2; g >= 1 && !shown; g /= 2) {
            const k = f / g, coarse = bitmaps.get(g === 1 ? key : `${key}@${g}/${Math.floor(sx / k)}/${Math.floor(sy / k)}`);
            if (!coarse || coarse.theme !== colors.theme) continue;
            const cut = coarse.px / (g === 1 ? f : k);
            context.drawImage(coarse.surface, (g === 1 ? sx : sx % k) * cut, (g === 1 ? sy : sy % k) * cut, cut, cut, pl, pt, part + 0.5, part + 0.5);
            shown = true;
          }
          if (!shown) all = false;
        }
      }
      // A missing part is painted within the next frames (bitmapFor asked for them); a parent stand-in would cover the
      // parts already drawn, so the tile counts as shown.
      if (!all) owed = true;
      return true;
    };
    // While a tile loads, its parent (cut to the right quarter) or its already loaded children stand in for it.
    const standIn = (x, y, left, top) => {
      for (const pz of [10, 7]) {
        if (pz >= tileZoom) continue;
        const f = 2 ** (tileZoom - pz), px = Math.floor(x / f), py = Math.floor(y / f), key = `${pz}/${px}/${py}`;
        const parent = cache.get(key);
        if (!parent) continue;
        const bmp = bitmapFor(key, parent, Math.min(MAX_BITMAP, size * f * dpr), colors);
        if (!bmp) continue;
        const part = bmp.px / f;
        context.drawImage(bmp.surface, (x - px * f) * part, (y - py * f) * part, part, part, left, top, size + 0.5, size + 0.5);
        return true;
      }
      let any = false;
      for (const cz of [10, 13]) {
        if (cz <= tileZoom) continue;
        const f = 2 ** (cz - tileZoom), childSize = size / f;
        for (let cy = y * f; cy < (y + 1) * f; cy++) for (let cx = x * f; cx < (x + 1) * f; cx++) {
          const key = `${cz}/${cx}/${cy}`, bmp = bitmaps.get(key);
          if (bmp && bmp.theme === colors.theme) { context.drawImage(bmp.surface, left + (cx - x * f) * childSize, top + (cy - y * f) * childSize, childSize + 0.5, childSize + 0.5); any = true; }
        }
        if (any) return true;
      }
      return false;
    };
    for (let y = Math.max(0, Math.floor(y0 / size)); y < Math.min(n, Math.ceil((y0 + height) / size)); y++) {
      for (let x = Math.max(0, Math.floor(x0 / size)); x < Math.min(n, Math.ceil((x0 + width) / size)); x++) {
        const key = `${tileZoom}/${x}/${y}`, left = x * size - x0, top = y * size - y0;
        visible.add(key);
        const tile = getTile(key);
        if (tile === undefined) { loading = true; if (!standIn(x, y, left, top)) blank = true; }
        else if (tile === false) { unavailable = true; if (!standIn(x, y, left, top)) blank = true; }
        else if (tile) {
          hasData = true;
          if (!blit(key, tile, left, top, size) && !standIn(x, y, left, top)) blank = true;
          collectLabels(tile, left, top, size, labels);
        }
      }
    }
    // Zooming out next needs the parent level: ask for it early (one or two tiles), so the change of level is seamless.
    if (tileZoom > 7) {
      const pz = tileZoom === 13 ? 10 : 7, f = 2 ** (tileZoom - pz);
      for (const key of [...visible]) { const [, x, y] = key.split('/').map(Number); const pk = `${pz}/${Math.floor(x / f)}/${Math.floor(y / f)}`; visible.add(pk); getTile(pk); }
    }
    if (owed || (!busy && interacting === false && frameWasBusy)) schedule();
    frameWasBusy = busy;
    // Only tiles far from the view are cancelled; a tile still wanted at this level keeps loading.
    for (const [key, request] of pending) if (!visible.has(key) && Number(key.split('/')[0]) !== tileZoom) request.abort();

    context.font = `12px ${style.fontFamily}`;
    context.textAlign = 'center'; context.textBaseline = 'middle';
    context.fillStyle = color('--ink');
    context.strokeStyle = color('--surface');
    context.lineWidth = 3; context.lineJoin = 'round';
    const occupied = [], seen = new Set();
    for (const [name, x, y] of labels.sort((a, b) => a[3] - b[3])) {
      const w = context.measureText(name).width / 2 + 4;
      if (seen.has(name) || x - w < 0 || x + w > width || y < 8 || y > height - 8) continue;
      if (occupied.some(([px, py, pw]) => Math.abs(x - px) < w + pw && Math.abs(y - py) < 16)) continue;
      if (occupied.length >= 100) break;
      seen.add(name); occupied.push([x, y, w]);
      context.strokeText(name, x, y); context.fillText(name, x, y);
    }
    if (!quiet && zoom >= PLACE_ZOOM && tileZoom === 13) drawPlaces(context, [...visible].filter(k => k.startsWith('13/')), world, x0, y0, width, height, occupied, style, color);
    const lines = routes?.() ?? [];
    if (lines.length) drawRoute(context, lines, world, x0, y0, color);
    if (lines.length && live?.()) drawLive(context, lines, live(), world, x0, y0, color);
    drawTransit(context, tileZoom === 13 ? [...visible].filter(k => k.startsWith('13/')) : [], world, x0, y0, width, height, occupied, style, color);
    const dots = [...(other ? [{ ...other, kind: 'previous' }] : []), ...(markers?.() ?? [])];
    // A radar (a ride being sought) is drawn first, under the pins, and keeps the map animating while it is there.
    dots.sort((a, b) => (b?.kind === 'radar') - (a?.kind === 'radar'));
    let radarOn = false;
    const scanDots = [];
    for (const dot of dots) {
      if (!Number.isFinite(dot?.lat) || !Number.isFinite(dot?.lon)) continue;
      const point = projectMapPoint(dot);
      if (dot.kind === 'car') { drawCar(context, point.x * world - x0, point.y * world - y0, dot, color); continue; }
      if (dot.kind === 'radar') { drawRadar(context, point.x * world - x0, point.y * world - y0, dot, color); radarOn = true; continue; }
      if (dot.kind === 'scan') { scanDots.push([dot, point.x * world - x0, point.y * world - y0]); continue; }
      if (dot.kind === 'driver') {
        const dx = point.x * world - x0, dy = point.y * world - y0;
        // On the way to the pickup: a dashed line to it and the minutes left on a tag over the car (owner 2026-12-08).
        if (dot.toward && Number.isFinite(dot.toward.lat)) { const q = projectMapPoint(dot.toward); drawToward(context, dx, dy, q.x * world - x0, q.y * world - y0, color); }
        drawDriver(context, dx, dy, dot.bearing, color);
        if (dot.tag) drawTag(context, dx, dy - 22, dot.tag, color, style.fontFamily);
        continue;
      }
      const fill = color(dot.kind === 'from' ? '--map-from' : dot.kind === 'to' ? '--map-to' : dot.kind === 'alt' ? '--map-alt' : '--map-previous');
      if (dot.kind === 'from' || dot.kind === 'to') drawEnd(context, point.x * world - x0, point.y * world - y0, dot.kind, fill, color('--surface') || '#fff', style.fontFamily);
      else { context.beginPath(); context.arc(point.x * world - x0, point.y * world - y0, 7, 0, Math.PI * 2); context.fillStyle = fill; context.fill(); context.stroke(); }
    }
    if (radarOn && active) requestAnimationFrame(schedule);
    // The points «کمترین قیمت ممکن» prices, over everything else: the best last so it is never covered.
    scanDots.sort((a, b) => (a[0].tone === 'best') - (b[0].tone === 'best'));
    for (const [dot, x, y] of scanDots) drawScan(context, x, y, dot, color, style.fontFamily);
    // A blank tile at the pin has no coverage even when an adjacent tile contains data.
    const at = cache.get(`${tileZoom}/${Math.floor(center.x * n)}/${Math.floor(center.y * n)}`);
    setConfirm(!at);
    const message = loading && blank ? 'در حال بارگذاری نقشه…' : unavailable && !at && !loading ? 'نقشه در دسترس نیست. دوباره تلاش کنید.'
      : !loading && (!hasData || at === null) ? 'این نقطه در محدودهٔ نقشه نیست.' : inline ? '' : at ? coords() : status.textContent;
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    retry.hidden = loading || !unavailable;
  }

  /** The trip's two ends: the origin a ringed dot on the ground, the destination a pin standing on its point (a soft shadow under both). */
  /**
   * A point the cheapest-price search asks about. `tone`: pending (not asked yet: a small hollow dot), asking (ringed dot), none (Snapp gave
   * no price: a grey dot), cheap / same / dear (a flat pill with the price in thousand toman, against the asked trip's price) and best
   * (a larger green pill). `text` is the label, already in Persian digits.
   */
  function drawScan(ctx, x, y, dot, color, family) {
    const ink = color('--ink') || '#1b2b2b', surface = color('--surface') || '#fff', green = color('--map-alt') || '#1f8a5b', red = color('--danger') || '#b3261e';
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const tone = dot.tone ?? 'pending';
    if (tone === 'pending' || tone === 'none' || tone === 'asking') {
      ctx.beginPath(); ctx.arc(x, y, tone === 'asking' ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = tone === 'none' ? '#8a9696' : surface; ctx.fill();
      ctx.lineWidth = tone === 'asking' ? 3 : 1.5; ctx.strokeStyle = tone === 'asking' ? green : tone === 'none' ? '#8a9696' : '#5a6b6b'; ctx.stroke();
      ctx.restore(); return;
    }
    const best = tone === 'best', text = String(dot.text ?? ''), size = best ? 13 : 11.5;
    ctx.font = `700 ${size}px ${family}`;
    const w = Math.max(best ? 38 : 30, ctx.measureText(text).width + 14), hgt = best ? 24 : 20, r = hgt / 2;
    const fill = best ? green : surface, line = best ? surface : tone === 'cheap' ? green : tone === 'dear' ? red : '#8a9696', textColor = best ? '#fff' : tone === 'cheap' ? green : tone === 'dear' ? red : ink;
    ctx.beginPath(); ctx.moveTo(x - w / 2 + r, y - hgt / 2); ctx.arcTo(x + w / 2, y - hgt / 2, x + w / 2, y + hgt / 2, r); ctx.arcTo(x + w / 2, y + hgt / 2, x - w / 2, y + hgt / 2, r);
    ctx.arcTo(x - w / 2, y + hgt / 2, x - w / 2, y - hgt / 2, r); ctx.arcTo(x - w / 2, y - hgt / 2, x + w / 2, y - hgt / 2, r); ctx.closePath();
    ctx.shadowColor = '#0003'; ctx.shadowBlur = best ? 8 : 4; ctx.shadowOffsetY = 1; ctx.fillStyle = fill; ctx.fill();
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; ctx.lineWidth = best ? 2.5 : 1.5; ctx.strokeStyle = line; ctx.stroke();
    ctx.fillStyle = textColor; ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  /**
   * The trip's two ends, the same stick pin as the picking pin: a round head on a short stem whose foot is the point.
   * The origin's head has a white dot, the destination's a flag; a small tag above says «مبدأ» or «مقصد».
   */
  function drawEnd(ctx, x, y, kind, fill, surface, family = 'sans-serif') {
    const HEAD = 13, STEM = 12, hy = y - STEM - HEAD;
    ctx.save();
    ctx.fillStyle = '#0003'; ctx.beginPath(); ctx.ellipse(x, y + 1, 6, 2.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = fill; ctx.fillRect(x - 1.5, y - STEM - 2, 3, STEM + 1);
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = surface; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, hy, HEAD, 0, Math.PI * 2);
    ctx.shadowColor = '#0005'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 2; ctx.fillStyle = fill; ctx.fill();
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; ctx.lineWidth = 3; ctx.strokeStyle = surface; ctx.stroke();
    ctx.fillStyle = surface; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (kind === 'from') { ctx.beginPath(); ctx.arc(x, hy, 4.5, 0, Math.PI * 2); ctx.fill(); }
    else { ctx.font = `14px ${ICON_FONT}`; ctx.fillText(String.fromCodePoint(0xF01AB), x + 0.5, hy + 0.5); }
    const tag = kind === 'from' ? 'مبدأ' : 'مقصد';
    ctx.font = `800 11px ${family}`;
    const tw = ctx.measureText(tag).width + 12, ty = hy - HEAD - 13;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - tw / 2, ty - 9, tw, 18, 6); else ctx.rect(x - tw / 2, ty - 9, tw, 18);
    ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = surface; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillText(tag, x, ty + 0.5);
    ctx.restore();
  }

  /** A free car around the pickup: a small dot with a short pointer for its heading (the person's own driver is drawn larger). */
  /** Rings spreading from the pickup in the provider's colour while a driver is sought (as ride apps do). */
  function drawRadar(ctx, x, y, { brand }, color) {
    const fill = brand === 'tapsi' ? color('--brand-tapsi') || '#f05623' : brand === 'snapp' ? color('--brand-snapp') || '#06c167' : color('--accent') || '#0e8a86';
    const t = (performance.now() % 2400) / 2400;
    ctx.save();
    for (let k = 0; k < 3; k++) {
      const f = (t + k / 3) % 1, r = 14 + f * 110;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.globalAlpha = (1 - f) * 0.28; ctx.fillStyle = fill; ctx.fill();
      ctx.globalAlpha = (1 - f) * 0.7; ctx.lineWidth = 1.5; ctx.strokeStyle = fill; ctx.stroke();
    }
    ctx.restore();
  }
  /** A free car (or motorbike) seen from above, turned to its heading, in its provider's colour (Snapp green, Tapsi orange). */
  function drawCar(ctx, x, y, { bearing, brand, vehicle }, color) {
    const fill = (brand === 'tapsi' ? color('--brand-tapsi') || '#f05623' : brand === 'snapp' ? color('--brand-snapp') || '#06c167' : '') || color('--map-car') || '#7a8a8a';
    const moto = vehicle === 'moto', w = moto ? 4 : 7, l = moto ? 11 : 14, r = moto ? 2 : 2.5;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((Number.isFinite(bearing) ? bearing : 0) * Math.PI / 180);
    ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-w / 2 - 1, -l / 2 - 1, w + 2, l + 2, r + 1) : ctx.rect(-w / 2 - 1, -l / 2 - 1, w + 2, l + 2);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-w / 2, -l / 2, w, l, r) : ctx.rect(-w / 2, -l / 2, w, l);
    ctx.fillStyle = fill; ctx.fill();
    if (!moto) {   // windscreen at the front, rear window at the back
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillRect(-w / 2 + 1.2, -l / 2 + 2.6, w - 2.4, 2.4);
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fillRect(-w / 2 + 1.4, l / 2 - 3.6, w - 2.8, 1.6);
    }
    ctx.restore();
  }

  /** A Snapp driver: a larger dot in the ride colour with a white ring and, when Snapp gives a heading, a pointer ahead of it. */
  /** The driver's way to the pickup: a dashed straight line (the route itself is the provider's). */
  function drawToward(ctx, x1, y1, x2, y2, color) {
    ctx.save(); ctx.lineCap = 'round';
    ctx.setLineDash([2, 7]); ctx.lineWidth = 4; ctx.strokeStyle = color('--map-driver') || '#0891b2';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.restore();
  }
  /** A small dark tag with white text, centred above a point («۹ دقیقه»). */
  function drawTag(ctx, x, y, text, color, family = 'sans-serif') {
    ctx.save();
    ctx.font = `700 12px ${family}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 14, hgt = 22;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - w / 2, y - hgt / 2, w, hgt, 6); else ctx.rect(x - w / 2, y - hgt / 2, w, hgt);
    ctx.fillStyle = color('--ink') || '#073c3b'; ctx.fill();
    ctx.fillStyle = color('--surface') || '#fff'; ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }
  function drawDriver(ctx, x, y, bearing, color) {
    const fill = color('--map-driver') || color('--accent') || '#0e8a86';
    ctx.save();
    if (Number.isFinite(bearing)) {
      const a = (bearing - 90) * Math.PI / 180;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 19, y + Math.sin(a) * 19);
      ctx.lineTo(x + Math.cos(a + 0.55) * 11, y + Math.sin(a + 0.55) * 11);
      ctx.lineTo(x + Math.cos(a - 0.55) * 11, y + Math.sin(a - 0.55) * 11);
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fillStyle = fill; ctx.fill();
    ctx.restore();
  }

  /** Route lines: a white casing, the coloured line (walking is dashed), and a glowing head that runs along the whole trip. */
  function drawRoute(ctx, lines, world, x0, y0, color) {
    const accent = color('--accent') || '#0e8a86';
    const screen = lines.map(l => ({ kind: l.kind, pts: l.points.map(p => { const q = projectMapPoint(p); return [q.x * world - x0, q.y * world - y0]; }) })).filter(l => l.pts.length > 1);
    if (!screen.length) return;
    const stroke = (pts, width, style, dash = []) => {
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.setLineDash(dash); ctx.lineWidth = width; ctx.strokeStyle = style; ctx.stroke();
    };
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const l of screen) stroke(l.pts, l.kind === 'walk' ? 7 : 10, '#ffffffd9');
    for (const l of screen) stroke(l.pts, l.kind === 'walk' ? 4 : 6, l.kind === 'car' ? '#2b6cb0' : l.kind === 'bus' ? '#d97706' : accent, l.kind === 'walk' ? [1, 8] : []);
    // The glow: the last stretch of the path up to the head, lit and blurred, looping a few times.
    const now = performance.now();
    const running = routeUntil > now && !reducedMotion();
    if (running) {
      const pts = screen.flatMap(l => l.pts), seg = [];
      let total = 0;
      for (let i = 1; i < pts.length; i++) { seg.push(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); total += seg[i - 1]; }
      if (total > 4) {
        const lap = ((now - routeStart) % LAP_MS) / LAP_MS, eased = lap * lap * (3 - 2 * lap);
        const head = eased * total, tail = Math.max(0, head - Math.max(60, total * 0.22));
        const part = [];
        let run = 0;
        for (let i = 1; i < pts.length; i++) {
          const a = run, b = run + seg[i - 1];
          if (b >= tail && a <= head && seg[i - 1] > 0) {
            const t0 = Math.max(0, (tail - a) / seg[i - 1]), t1 = Math.min(1, (head - a) / seg[i - 1]);
            if (!part.length) part.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t0, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t0]);
            part.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t1, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t1]);
          }
          run = b;
        }
        if (part.length > 1) {
          ctx.shadowColor = accent; ctx.shadowBlur = 18;
          stroke(part, 9, `${accent}`); stroke(part, 4, '#ffffff');
          ctx.shadowBlur = 0;
        }
      }
      schedule();
    }
    ctx.restore();
  }

  /**
   * Following a trip: the part already travelled is greyed, a glow rests just ahead of the person and breathes while they
   * move, and their own position is a blue dot with its accuracy ring. Position comes from the device only.
   */
  function drawLive(ctx, lines, fix, world, x0, y0, color) {
    if (!Number.isFinite(fix?.lat) || !Number.isFinite(fix?.lon)) return;
    const geo = lines.flatMap(l => l.points);
    const snap = snapToRoute(geo, fix);
    const toScreen = p => { const q = projectMapPoint(p); return [q.x * world - x0, q.y * world - y0]; };
    const accent = color('--accent') || '#0e8a86';
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]);
    if (snap) {
      const pts = geo.map(toScreen), at = toScreen(snap.point);
      const done = [...pts.slice(0, snap.index + 1), at], ahead = [at, ...pts.slice(snap.index + 1)];
      const stroke = (path, width, style) => { ctx.beginPath(); path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.lineWidth = width; ctx.strokeStyle = style; ctx.stroke(); };
      if (done.length > 1) stroke(done, 7, '#9aa4a8cc');
      // the lit stretch just ahead: 22% of what is left, between 50 and 140 px, breathing slowly
      let left = 0; for (let i = 1; i < ahead.length; i++) left += Math.hypot(ahead[i][0] - ahead[i - 1][0], ahead[i][1] - ahead[i - 1][1]);
      const want = Math.min(140, Math.max(50, left * 0.22)); let acc = 0; const lit = [ahead[0]];
      for (let i = 1; i < ahead.length && acc < want; i++) {
        const seg = Math.hypot(ahead[i][0] - ahead[i - 1][0], ahead[i][1] - ahead[i - 1][1]);
        if (!seg) continue;
        const take = Math.min(1, (want - acc) / seg); lit.push([ahead[i - 1][0] + (ahead[i][0] - ahead[i - 1][0]) * take, ahead[i - 1][1] + (ahead[i][1] - ahead[i - 1][1]) * take]); acc += seg;
      }
      if (lit.length > 1) {
        const pulse = reducedMotion() ? 1 : 0.65 + 0.35 * Math.sin(performance.now() / 380);
        ctx.shadowColor = accent; ctx.shadowBlur = 10 + 12 * pulse;
        stroke(lit, 9, accent); stroke(lit, 4, '#ffffff'); ctx.shadowBlur = 0;
      }
    }
    // the person: accuracy ring (capped), white ring, blue dot
    const [px, py] = toScreen(fix), perM = world / (40075016.686 * Math.cos(fix.lat * Math.PI / 180));
    const ring = Math.min(Math.max((fix.accuracy ?? 0) * perM, 0), 90);
    if (ring > 10) { ctx.beginPath(); ctx.arc(px, py, ring, 0, Math.PI * 2); ctx.fillStyle = '#2b6cb022'; ctx.fill(); }
    if (Number.isFinite(fix.heading)) {
      // a soft cone toward the direction of travel, as navigation apps draw it
      const a = (fix.heading - 90) * Math.PI / 180, spread = 0.5, r = 30;
      const g = ctx.createRadialGradient(px, py, 4, px, py, r);
      g.addColorStop(0, '#2b6cb099'); g.addColorStop(1, '#2b6cb000');
      ctx.beginPath(); ctx.moveTo(px, py); ctx.arc(px, py, r, a - spread, a + spread); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fillStyle = '#2b6cb0'; ctx.fill();
    ctx.restore();
    if (!reducedMotion()) schedule();
  }

  /** Re-runs the glow along the current route (a new route, or the person picked another option). */
  function pulseRoute() {
    routeStart = performance.now(); routeUntil = routeStart + LAP_MS * LAPS;
    schedule();
  }

  /** Zooms and centres so every point is visible above the card (the pin's share of the height, `focus`, is the visible part). */
  function fitPoints(points, { pad = 56, reserve = 56 } = {}) {
    const ps = (points ?? []).filter(p => Number.isFinite(p?.lat) && Number.isFinite(p?.lon)).map(projectMapPoint);
    const w = canvas.clientWidth, hgt = canvas.clientHeight;
    if (ps.length < 1 || !w || !hgt) return;
    const x1 = Math.min(...ps.map(p => p.x)), x2 = Math.max(...ps.map(p => p.x)), y1 = Math.min(...ps.map(p => p.y)), y2 = Math.max(...ps.map(p => p.y));
    const availW = Math.max(80, w - pad * 2), availH = Math.max(80, hgt * focus * 2 - pad * 2 - reserve);
    const need = Math.max((x2 - x1) * TILE, 1e-9), needH = Math.max((y2 - y1) * TILE, 1e-9);
    const z = clamp(Math.floor(Math.log2(Math.min(availW / need, availH / needH)) * 4) / 4, MIN_ZOOM, 17);
    const mid = mapPointAt({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 });
    center = projectMapPoint(mid); target = z; anchor = null;
    setConfirm(true);
    schedule();
  }

  // The map writes digits in Persian too.
  const faDigits = text => text.replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  function collectLabels(tile, left, top, size, labels) {
    const scale = size / EXTENT;
    if (zoom >= 15) {
      for (const [, name, ...runs] of tile.r ?? []) {
        if (!isPersian(tile.n[name])) continue;
        const run = runs.reduce((a, b) => a.length >= b.length ? a : b);
        if (run.length >= 4) labels.push([faDigits(tile.n[name]), left + (run[0] + run[2] / 2) * scale, top + (run[1] + run[3] / 2) * scale, 5]);
      }
    }
    for (const [rank, name, x, y] of tile.p ?? []) {
      if (isPersian(tile.n[name])) labels.push([faDigits(tile.n[name]), left + x * scale, top + y * scale, rank]);
    }
  }

  /** Sets the zoom while the map point under `at` (CSS pixels from the canvas centre) stays where it is. */
  function zoomAround(next, at) {
    next = clamp(next, MIN_ZOOM, MAX_ZOOM);
    if (at) {
      const before = TILE * 2 ** zoom, after = TILE * 2 ** next;
      center = { x: clamp(center.x + at.x / before - at.x / after, 0, 0.99999999), y: clamp(center.y + at.y / before - at.y / after, 0, 0.99999999) };
    }
    zoom = next;
  }

  function move(dx, dy) {
    const world = TILE * 2 ** zoom;
    center = { x: clamp(center.x + dx / world, 0, 0.99999999), y: clamp(center.y + dy / world, 0, 0.99999999) };
    setConfirm(true);
    touch();
    schedule();
  }

  /** Animated zoom by `delta` levels around `at` (CSS pixels from the centre; the centre if omitted). */
  function changeZoom(delta, at = null) {
    stopFling();
    target = clamp(Math.round((target + delta) * 4) / 4, MIN_ZOOM, MAX_ZOOM);
    anchor = at;
    setConfirm(true);
    touch();
    schedule();
  }

  const fromCentre = event => {
    const r = canvas.getBoundingClientRect?.();
    return r ? { x: event.clientX - r.left - r.width / 2, y: event.clientY - r.top - r.height * focus } : null;
  };
  let touchedAt = 0;
  canvas.addEventListener('pointerdown', event => {
    if (pointers.size >= 2 || (event.button ?? 0) !== 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, t: Date.now(), x0: event.clientX, y0: event.clientY });
    touchedAt = Date.now(); onInteract?.(); stopFling(); velocity = { x: 0, y: 0 };
    canvas.setPointerCapture?.(event.pointerId);
    target = zoom; anchor = null;   // a finger stops any zoom animation where it is
  });
  canvas.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = { ...previous, x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, next);
    if (pointers.size === 1) {
      move(previous.x - next.x, previous.y - next.y);
      const now = performance.now(), dt = Math.max(1, now - (previous.at ?? now - 16));
      const vx = (previous.x - next.x) / dt, vy = (previous.y - next.y) / dt;
      velocity = { x: velocity.x * 0.4 + vx * 0.6, y: velocity.y * 0.4 + vy * 0.6 };
      pointers.set(event.pointerId, { ...next, at: now });
      return;
    }
    velocity = { x: 0, y: 0 };
    const second = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
    const before = Math.hypot(previous.x - second.x, previous.y - second.y);
    const after = Math.hypot(next.x - second.x, next.y - second.y);
    move((previous.x - next.x) / 2, (previous.y - next.y) / 2);
    if (before > 4 && after > 4) {
      const mid = fromCentre({ clientX: (next.x + second.x) / 2, clientY: (next.y + second.y) / 2 });
      zoomAround(zoom + Math.log2(after / before), mid);
      target = zoom;
    }
  });
  const release = event => {
    const p = pointers.get(event.pointerId);
    pointers.delete(event.pointerId);
    if (!p || pointers.size) return;
    // Double-tap zooms in one level around the tap, as on other map apps.
    const now = Date.now(), still = Math.hypot(event.clientX - p.x0, event.clientY - p.y0) < 10 && now - p.t < 300;
    if (!still) { lastTap = null; if (performance.now() - (p.at ?? 0) < 80) startFling(); return; }
    if (transit) {
      const box = canvas.getBoundingClientRect?.();
      const t = box ? hitAt(event.clientX - box.left, event.clientY - box.top) : null;
      if (t) { lastTap = null; (t.kind === 'metro' ? transit.onStation : transit.onBusStop)?.(t.item); return; }
    }
    if (lastTap && now - lastTap.t < 320 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 30) {
      lastTap = null;
      changeZoom(1, fromCentre(event));
    } else lastTap = { t: now, x: event.clientX, y: event.clientY };
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', event => pointers.delete(event.pointerId));
  canvas.addEventListener('lostpointercapture', event => pointers.delete(event.pointerId));
  canvas.addEventListener('wheel', event => {
    if (!event.deltaY) return;
    event.preventDefault();
    // A mouse notch (about 100) is half a level; a trackpad's small deltas zoom proportionally.
    changeZoom(clamp(-event.deltaY / 200, -1, 1), fromCentre(event));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40] }[event.key];
    if (step) move(...step);
    else if (event.key === '+' || event.key === '=' || event.key === '-') changeZoom(event.key === '-' ? -1 : 1);
    else return;
    event.preventDefault();
  });

  const retry = h('button', { type: 'button', class: 'cm-btn cm-btn--ghost', hidden: true, onClick: () => {
    for (const [key, tile] of cache) if (tile === false) cache.delete(key);
    schedule();
  } }, 'بارگذاری دوبارهٔ نقشه');
  const zoomControl = (delta, title) => h('button', {
    type: 'button', class: 'cm-icon-btn', 'aria-label': title, onClick: () => changeZoom(delta)
  }, icon(delta > 0 ? 'plus' : 'minus'));
  const locateBtn = onLocate ? h('button', { type: 'button', class: ['cm-icon-btn', 'tp-map__locate'], 'aria-label': 'موقعیت من', onClick: () => onLocate() },
    icon('location_north_up_right_circle_fill')) : null;
  const credit = h('a', { class: 'tp-map__credit', href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer' }, '© مشارکت‌کنندگان اُپن‌استریت‌مپ');
  const actionsRow = h('div', { class: ['fd-actions', inline && 'tp-map__actions'] }, ...confirms, retry);
  const el = h('div', { class: ['tp-map', inline && 'tp-map--inline'] },
    inline ? null : h('header', { class: 'tp-map__head' }, h('h2', { id: 'trip-map-title', text: `انتخاب ${label}` }),
      h('button', { type: 'button', class: 'cm-icon-btn', 'aria-label': 'بستن نقشه', onClick: onClose }, icon('xmark'))),
    inline ? null : h('p', { class: 'fd-note', text: 'نقشه را جابه‌جا کنید تا نشانگر روی نقطهٔ دلخواه قرار بگیرد.' }),
    h('div', { class: 'tp-map__viewport' }, canvas, h('span', { class: 'tp-map__shadow', 'aria-hidden': 'true' }), h('span', { class: 'tp-map__pin', 'aria-hidden': 'true' }), overlay,
      h('div', { class: 'tp-map__zoom' }, locateBtn, zoomControl(1, 'بزرگ‌نمایی'), zoomControl(-1, 'کوچک‌نمایی')),
      inline ? status : null, inline ? credit : null, inline ? actionsRow : null),
    inline ? null : credit, inline ? null : status, inline ? null : actionsRow);
  movingEl = el;
  return {
    el,
    /** The confirm buttons, in the order of `choices`. */
    buttons: confirms,
    /** Where the pin is now (the centre of the view). */
    center: () => mapPointAt(center),
    /** Moves the view to `point`; with `z` the zoom jumps there, or eases there with `{ animate: true }`. */
    recenter(point, z, { animate = false } = {}) {
      if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) return;
      center = projectMapPoint(point);
      if (Number.isFinite(z)) { target = clamp(z, MIN_ZOOM, MAX_ZOOM); anchor = null; if (!animate) zoom = target; }
      setConfirm(true);
      schedule();
      if (onSettle) { settled = false; onMove?.(); settleSoon(animate ? 700 : 120); }
    },
    redraw: schedule,
    /** Bus stops on or off (off while picking a point, so the map stays calm as in ride apps). */
    setBusStops(on) { if (busStopsOn !== Boolean(on)) { busStopsOn = Boolean(on); schedule(); } },
    /** Moves the focus point (share of the height): navigation keeps the person low so more road ahead is visible. */
    setFocus(v) { if (Number.isFinite(v) && v > 0.2 && v < 0.85 && v !== focus) { focus = v; schedule(); } },
    /** When a finger last touched the map (a follow camera waits a little after that, as in other map apps). */
    touchedAt: () => touchedAt,
    stopPulse: () => { routeUntil = 0; },
    pulseRoute,
    fit: fitPoints,
    start() {
      if (!context) { status.textContent = 'نمایش نقشه در این مرورگر در دسترس نیست.'; return; }
      active = true;
      observe?.observe(canvas);
      window.addEventListener('resize', schedule);
      document.fonts?.load?.(`13px ${ICON_FONT}`).then(schedule).catch(() => {}); document.fonts?.ready.then(schedule);
      schedule();
    },
    stop() {
      if (!active) return;
      active = false;
      stopFling();
      clearTimeout(idleTimer);
      observe?.disconnect();
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
      frame = 0;
      for (const request of pending.values()) request.abort();
    },
  };
}
