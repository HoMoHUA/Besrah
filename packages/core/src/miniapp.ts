import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { registerMapTiles } from './map-tiles.js';
import { registerPlaceTiles } from './places/index.js';
import { NETWORK_PATH } from './network.js';

const APP_ROOT = new URL('../../../apps/miniapp/', import.meta.url);

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  woff2: 'font/woff2',
  json: 'application/json; charset=utf-8',
  webmanifest: 'application/manifest+json',
};

/** Explicit allowlist: [public route under /app/, file relative to apps/miniapp]. Nothing else is ever served. */
export const MINIAPP_ASSETS: ReadonlyArray<readonly [route: string, file: string]> = [
  ['/app/', 'index.html'],
  ['/app/manifest.webmanifest', 'manifest.webmanifest'],
  ['/app/reminder-sw.js', 'reminder-sw.js'],
  ['/app/offline.html', 'offline.html'],
  ['/app/offline.css', 'offline.css'],
  ['/app/reminders.js', 'reminders.js'],
  ['/app/theme-boot.js', 'theme-boot.js'],
  ['/app/loading.css', 'loading.css'],
  ['/app/skin.css', 'skin.css'],
  ['/app/app.css', 'app.css'],
  ['/app/app.js', 'app.js'],
  ['/app/navigation.js', 'navigation.js'],
  ['/app/service-store.js', 'service-store.js'],
  ['/app/ui/service-search.js', 'ui/service-search.js'],
  ['/app/ui/segmented.js', 'ui/segmented.js'],
  ['/app/ui/service-card.js', 'ui/service-card.js'],
  ['/app/ui/service-marks.js', 'ui/service-marks.js'],
  ['/app/views/metro.js', 'views/metro.js'],
  ['/app/views/bus.js', 'views/bus.js'],
  ['/app/views/food.js', 'views/food.js'],
  ['/app/views/trip.js', 'views/trip.js'],
  ['/app/views/shop.js', 'views/shop.js'],
  ['/app/views/peyk.js', 'views/peyk.js'],
  ['/app/views/basket.js', 'views/basket.js'],
  ['/app/views/profile.js', 'views/profile.js'],
  ['/app/bus-data.js', 'bus-data.js'],
  ['/app/bus-paths.js', 'bus-paths.js'],
  ['/app/bus-sources.js', 'bus-sources.js'],
  ['/app/ui/ride-tabs.js', 'ui/ride-tabs.js'],
  ['/app/ui/tracker.js', 'ui/tracker.js'],
  ['/app/ui/rotating-placeholder.js', 'ui/rotating-placeholder.js'],
  ['/app/assets/bus-guide.json', 'assets/bus-guide.json'],
  ['/app/assets/food-catalog.json', 'assets/food-catalog.json'],
  ['/app/assets/services/besrah.svg', 'assets/services/besrah.svg'],
  ['/app/assets/services/food.svg', 'assets/services/food.svg'],
  ['/app/assets/services/pay.svg', 'assets/services/pay.svg'],
  ['/app/views/settings.js', 'views/settings.js'],
  ['/app/views/saved.js', 'views/saved.js'],
  ['/app/assets/services/rail.svg', 'assets/services/rail.svg'],
  ['/app/assets/services/caravan.svg', 'assets/services/caravan.svg'],
  ['/app/assets/services/rahyab.svg', 'assets/services/rahyab.svg'],
  ['/app/assets/services/savar.svg', 'assets/services/savar.svg'],
  ['/app/assets/hero-brand.svg', 'assets/hero-brand.svg'],
  ['/app/state.js', 'state.js'],
  ['/app/tg.js', 'tg.js'],
  ['/app/logic.js', 'logic.js'],
  ['/app/search.js', 'search.js'],
  ['/app/ask.js', 'ask.js'],
  ['/app/ui/assistant.js', 'ui/assistant.js'],
  ['/app/ui/map-picker.js', 'ui/map-picker.js'],
  ['/app/ui/snapp-link.js', 'ui/snapp-link.js'],
  ['/app/ui/tapsi-link.js', 'ui/tapsi-link.js'],
  ['/app/ui/ride-brand.js', 'ui/ride-brand.js'],
  ['/app/ui/tapsi-ride.js', 'ui/tapsi-ride.js'],
  ['/app/ui/ride-together.js', 'ui/ride-together.js'],
  ['/app/ui/ride-picker.js', 'ui/ride-picker.js'],
  ['/app/ui/price-steps.js', 'ui/price-steps.js'],
  ['/app/ui/ride-status.js', 'ui/ride-status.js'],
  ['/app/ui/device-care.js', 'ui/device-care.js'],
  ['/app/ui/profile-wizard.js', 'ui/profile-wizard.js'],
  ['/app/ui/phone-login.js', 'ui/phone-login.js'],
  ['/app/ui/open-url.js', 'ui/open-url.js'],
  ['/app/ui/route-choice.js', 'ui/route-choice.js'],
  ['/app/ui/vendor-open.js', 'ui/vendor-open.js'],
  ['/app/ui/bus-stop.js', 'ui/bus-stop.js'],
  ['/app/assets/brands/snapp.png', 'assets/brands/snapp.png'],
  ['/app/assets/brands/tapsi.png', 'assets/brands/tapsi.png'],
  ['/app/assets/brands/metro-mashhad.png', 'assets/brands/metro-mashhad.png'],
  ['/app/assets/brands/bus-mashhad.png', 'assets/brands/bus-mashhad.png'],
  ['/app/ui/snapppay-link.js', 'ui/snapppay-link.js'],
  ['/app/ui/otp.js', 'ui/otp.js'],
  ['/app/ui/snapppay-cards.js', 'ui/snapppay-cards.js'],
  ['/app/snapp-search.js', 'snapp-search.js'],
  ['/app/snapp-insights.js', 'snapp-insights.js'],
  ['/app/persian.js', 'persian.js'],
  ['/app/snapp-device.js', 'snapp-device.js'],
  ['/app/snapppay-device.js', 'snapppay-device.js'],
  ['/app/snapppay.js', 'snapppay.js'],
  ['/app/store.js', 'store.js'],
  ['/app/session-vault.js', 'session-vault.js'],
  ['/app/async.js', 'async.js'],
  ['/app/api.js', 'api.js'],
  ['/app/format.js', 'format.js'],
  ['/app/route.js', 'route.js'],
  ['/app/hero.js', 'hero.js'],
  ['/app/services.js', 'services.js'],
  ['/app/ui/loading.js', 'ui/loading.js'],
  ['/app/ui/dom.js', 'ui/dom.js'],
  ['/app/ui/hm7.js', 'ui/hm7.js'],
  ['/app/ui/toast.js', 'ui/toast.js'],
  ['/app/ui/libs.js', 'ui/libs.js'],
  ['/app/ui/polyline.js', 'ui/polyline.js'],
  ['/app/ui/nav.js', 'ui/nav.js'],
  ['/app/vendor/libs/anime.js', 'vendor/libs/anime.js'],
  ['/app/vendor/libs/auto-animate.js', 'vendor/libs/auto-animate.js'],
  ['/app/vendor/libs/bottom-sheet.js', 'vendor/libs/bottom-sheet.js'],
  ['/app/ui/searchbox.js', 'ui/searchbox.js'],
  ['/app/ui/sheet.js', 'ui/sheet.js'],
  ['/app/ui/board.js', 'ui/board.js'],
  ['/app/journey.js', 'journey.js'],
  ['/app/ui/planner.js', 'ui/planner.js'],
  ['/app/ui/station.js', 'ui/station.js'],
  ['/app/ui/carousel.js', 'ui/carousel.js'],
  ['/app/views/home.js', 'views/home.js'],
  ['/app/views/stations.js', 'views/stations.js'],
  ['/app/views/services.js', 'views/services.js'],
  ['/app/views/favourites.js', 'views/favourites.js'],
  ['/app/views/about.js', 'views/about.js'],
  ['/app/assets/logo.svg', 'assets/logo.svg'],
  // «open in app» page for Snappfood / Tapsi Food vendors (Telegram opens it in the real browser).
  ['/app/open/', 'open/index.html'],
  ['/app/open/open.js', 'open/open.js'],
  ['/app/open/open.css', 'open/open.css'],
  ['/app/ui/app-link.js', 'ui/app-link.js'],
  ['/app/snapppay-instore.js', 'snapppay-instore.js'],
  ['/app/ui/places.js', 'ui/places.js'],
  ['/app/ui/routine.js', 'ui/routine.js'],
  ['/app/views/places.js', 'views/places.js'],
  ['/app/assets/hero-metro.svg', 'assets/hero-metro.svg'],
  ['/app/assets/icon-16.png', 'assets/icon-16.png'],
  ['/app/assets/icon-32.png', 'assets/icon-32.png'],
  ['/app/assets/icon-64.png', 'assets/icon-64.png'],
  ['/app/assets/icon-180.png', 'assets/icon-180.png'],
  ['/app/assets/fonts/estedad-arabic-wght-normal.woff2', 'assets/fonts/estedad-arabic-wght-normal.woff2'],
  ['/app/assets/fonts/nunito-latin-wght-normal.woff2', 'assets/fonts/nunito-latin-wght-normal.woff2'],
  ['/app/assets/icon-192.png', 'assets/icon-192.png'],
  ['/app/assets/icon-512.png', 'assets/icon-512.png'],
  ['/app/assets/telegram-web-app.js', 'assets/telegram-web-app.js'],
  ['/app/vendor/hm7/tokens.css', 'vendor/hm7/tokens.css'],
  ['/app/vendor/hm7/components/bundle.css', 'vendor/hm7/components/bundle.css'],
  ['/app/vendor/hm7/components/bundle.js', 'vendor/hm7/components/bundle.js'],
  ['/app/vendor/hm7/fonts/AzarMehr-Regular.woff2', 'vendor/hm7/fonts/AzarMehr-Regular.woff2'],
  ['/app/vendor/hm7/fonts/AzarMehr-Medium.woff2', 'vendor/hm7/fonts/AzarMehr-Medium.woff2'],
  ['/app/vendor/hm7/fonts/AzarMehr-SemiBold.woff2', 'vendor/hm7/fonts/AzarMehr-SemiBold.woff2'],
  ['/app/vendor/hm7/fonts/AzarMehr-Bold.woff2', 'vendor/hm7/fonts/AzarMehr-Bold.woff2'],
  ['/app/vendor/hm7/fonts/AzarMehr-ExtraBold.woff2', 'vendor/hm7/fonts/AzarMehr-ExtraBold.woff2'],
  ['/app/vendor/hm7/fonts/AzarMehr-Black.woff2', 'vendor/hm7/fonts/AzarMehr-Black.woff2'],
  ['/app/vendor/hm7/fonts/HMSymbol.woff2', 'vendor/hm7/fonts/HMSymbol.woff2'],
  ['/app/vendor/hm7/fonts/JetBrainsMono-Regular.woff2', 'vendor/hm7/fonts/JetBrainsMono-Regular.woff2'],
  ['/app/vendor/hm7/fonts/JetBrainsMono-Bold.woff2', 'vendor/hm7/fonts/JetBrainsMono-Bold.woff2'],
];

// img-src allows data: for one measured reason: the vendored HM7 runtime builds its dissolve / sweep masks at run
// time (canvas.toDataURL -> CSS mask-image: url(data:...)), e.g. when a toast dissolves. Nothing else is relaxed:
// scripts and styles stay 'self' only (no 'unsafe-inline', no 'unsafe-eval').
// F6 (Snapp Pay): the person's device asks Snapp Pay itself with their own session (account, search, in-store map), so
// connect-src names exactly app.snapppay.ir and mqtt.snapppay.ir (the in-store confirm channel and its acknowledgment); product pictures and shop logos come from Snapp Pay's two image hosts,
// and Besfood's item pictures and vendor logos from Snappfood's and Tapsi Food's own image hosts (2026-11 rescan).
export const MINIAPP_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: https://image.searchwise.ir https://web-cdn.snapp.ir https://cdn.snappfood.ir https://cdn.tapsi.food; connect-src 'self' https://app.snapppay.ir https://mqtt.snapppay.ir wss://mqtt.snapppay.ir; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors https://web.telegram.org https://*.telegram.org";

// The «open in app» page loads only its own script, style, font and the logo; it navigates to intent:/https links itself.
export const OPEN_PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

interface Loaded { body: Buffer; etag: string; mtimeMs: number; size: number }
const cache = new Map<string, Loaded>();

// Files are re-read when their mtime/size changes, so a deploy never needs a restart; the hash is the ETag.
function load(file: string): Loaded {
  const url = new URL(file, APP_ROOT);
  const stat = statSync(url);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;
  const body = readFileSync(url);
  const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`;
  const loaded = { body, etag, mtimeMs: stat.mtimeMs, size: stat.size };
  cache.set(file, loaded);
  return loaded;
}

function matches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header.split(',').some(tag => tag.trim().replace(/^W\//, '') === etag);
}

function serve(file: string, mime: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    let loaded: Loaded;
    try { loaded = load(file); } catch { return reply.code(404).send({ error: 'asset_not_found' }); }
    reply.header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'no-cache').header('ETag', loaded.etag);
    if (file === 'index.html') {
      reply.header('Content-Security-Policy', MINIAPP_CSP).header('Referrer-Policy', 'no-referrer').header('Permissions-Policy', 'geolocation=(self)');
    }
    if (file === 'open/index.html') reply.header('Content-Security-Policy', OPEN_PAGE_CSP).header('Referrer-Policy', 'no-referrer');
    if (matches(req.headers['if-none-match'], loaded.etag)) return reply.code(304).send();
    return reply.type(mime).send(loaded.body);
  };
}

export function registerMiniapp(app: FastifyInstance) {
  registerMapTiles(app);
  registerPlaceTiles(app);
  app.get('/app', async (_req, reply) => reply.redirect('/app/'));
  for (const [route, file] of MINIAPP_ASSETS) {
    const mime = MIME[file.split('.').pop() as string];
    if (!mime) throw new Error(`no MIME type for ${file}`);
    app.get(route, serve(file, mime));
  }
  const raw = JSON.parse(readFileSync(NETWORK_PATH, 'utf8'));
  app.get('/app/api/stations', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    return {
      stations: raw.stations,
      line1Order: raw.lines['1'].order_vakilabad_to_airport,
      line2Order: raw.lines['2'].order_tabarsi_to_fakouri,
      supportedLines: [1, 2],
      maxNearestKm: 10,
    };
  });
}
