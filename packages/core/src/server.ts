import { assistantMode, registerAssistant, type AssistantOptions } from './conversation/routes.js';
import { sandboxPrices } from './account/billing.js';
import { meliPayamak } from './account/melipayamak.js';
import Fastify from 'fastify';
import { registerMiniapp } from './miniapp.js';
import { createService } from './service.js';
import { readFileSync } from 'node:fs';
import { fetchTapsifoodStatus } from './food-status.js';
import { registerFood, type FoodRoutesOptions } from './food/routes.js';
import { openAccountStore } from './account/store.js';
import { registerAccount, type AccountRoutesOptions } from './account/routes.js';
import { registerHomeRecommendations } from './home/recommendations.js';
import { createBusEta, loadOfficialStops, registerBusEta, type BusEta, type OfficialStop } from './bus/eta.js';
import { createBusPlanner, joinVariants, loadGuideVariants, type BusVariant } from './bus/plan.js';
import { createStopMatcher, loadStopPoints, STOP_POINTS_URL, type StopPoint } from './bus/stop-match.js';
import { registerAsk, type AskResult } from './ask/index.js';
import { registerSnapp, type SnappClient, createServiceSession } from './providers/snapp.js';
import { registerSnappPay, type SnappPayClient } from './providers/snapppay.js';
import { registerTapsi, type TapsiClient, type TapsiSessionStore } from './providers/tapsi.js';
import { registerTapsiRide, type TapsiRideClient } from './providers/tapsi-ride.js';
import { registerShop, type ShopRoutesOptions } from './shop/search.js';
import { registerShopV2, loadShopV2Catalog, type ShopV2RoutesOptions } from './shop/v2.js';
import { createNeshan, neshanOptionsFromEnv } from './trip/neshan.js';
import { registerTrip, type TripRoutesOptions } from './trip/routes.js';
import { registerWebPush } from './webpush/index.js';
import { registerJourneyBeta, type JourneyBetaConfig } from './journey-beta/index.js';
import type { TimetableSource } from './transit-journey/contracts.js';
import { createTimetableModel, type TimetableModel } from './timetable-overlay.js';

export function buildServer(opts: { assistant?: AssistantOptions; now?: () => number; foodStatusFetch?: typeof fetch; journeyBeta?: Partial<JourneyBetaConfig>; journeySource?: TimetableSource; limiterClock?: () => number; food?: FoodRoutesOptions; trip?: TripRoutesOptions; account?: AccountRoutesOptions; shop?: ShopRoutesOptions; shopV2?: ShopV2RoutesOptions; timetable?: TimetableModel; busEta?: BusEta; busStops?: () => readonly OfficialStop[] | null; busPoints?: () => ReadonlyMap<number, readonly StopPoint[]> | null; ask?: (q: string) => Promise<AskResult>; snapp?: { config?: import('./providers/snapp.js').SnappConfig | null; client?: SnappClient | null; service?: ReturnType<typeof createServiceSession>; roads?: () => import('./geo/pickup.js').RoadIndex | null }; snappPay?: { client?: SnappPayClient | null }; tapsi?: { client?: TapsiClient | null; service?: TapsiSessionStore }; tapsiRide?: { client?: TapsiRideClient | null; live?: import("./providers/tapsi-live.js").TapsiLiveFeed | null; now?: () => number } } = {}) {
  // Product wiring: the validated overlay (or, on any problem, the baseline generator) serves board, tracker and journey alike.
  const timetable = opts.timetable ?? createTimetableModel();
  const svc = createService(undefined, undefined, timetable);
  const app = Fastify({ logger: false });
  const now = opts.now ?? (() => Date.now());

  app.get('/health', async () => ({ ok: true }));

  // The public catalogue, not the client, supplies the point sent to the provider.
  const vendors = new Map<string, { latitude: number; longitude: number }>();
  let foodStatusAvailable = false;
  try {
    const catalog = JSON.parse(readFileSync(new URL('../../../apps/miniapp/assets/food-catalog.json', import.meta.url), 'utf8')) as { vendors: Array<{ s: string; c: string; la: number; lo: number }> } | null;
    if (!Array.isArray(catalog?.vendors)) throw new Error('invalid_food_catalog');
    const ambiguous = new Set<string>();
    for (const v of catalog.vendors) {
      if (!v || v.s !== 't' || typeof v.c !== 'string' || !/^[a-zA-Z0-9]{1,32}$/.test(v.c) || !Number.isFinite(v.la) || v.la < 35.9 || v.la > 36.6 || !Number.isFinite(v.lo) || v.lo < 59.1 || v.lo > 60.1) continue;
      const existing = vendors.get(v.c);
      if (existing && (existing.latitude !== v.la || existing.longitude !== v.lo)) ambiguous.add(v.c);
      vendors.set(v.c, { latitude: v.la, longitude: v.lo });
    }
    for (const code of ambiguous) vendors.delete(code);
    foodStatusAvailable = true;
  } catch {
    // Food is optional: a missing/corrupt catalogue must not stop transit startup.
    vendors.clear();
  }
  let windowStart = 0, requests = 0;
  const lastVendorRequest = new Map<string, number>();
  app.get<{ Querystring: { vendor?: string } }>('/app/api/food-status', async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    if (Object.keys(req.query).some(key => key !== 'vendor') || typeof req.query.vendor !== 'string' || !/^[a-zA-Z0-9]{1,32}$/.test(req.query.vendor)) return reply.code(400).send({ error: 'bad_request' });
    if (!foodStatusAvailable) return reply.code(503).send({ error: 'food_status_unavailable', status: 'unknown', observedAt: null });
    const point = vendors.get(req.query.vendor);
    if (!point) return reply.code(404).send({ error: 'unknown_vendor' });
    const time = Date.now();
    if (time - windowStart >= 60_000) { windowStart = time; requests = 0; }
    if (requests >= 60 || time - (lastVendorRequest.get(req.query.vendor) ?? 0) < 5000) return reply.code(429).send({ error: 'rate_limited' });
    requests++;
    lastVendorRequest.set(req.query.vendor, time);
    return fetchTapsifoodStatus({ vendorCode: req.query.vendor, ...point }, opts.foodStatusFetch);
  });

  const foodState = registerFood(app, { now, ...opts.food, assistantEnabled: assistantMode(opts.assistant)!=='off' });
  const shopState = registerShop(app, { now, ...opts.shop });
  // Passive diagnostics: do not force a large synchronous read from monitoring.
  app.get('/health/catalogs', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const food = foodState(), shop = shopState();
    if ([food, shop].some(s => s.state === 'unavailable')) reply.code(503);
    return { food, shop };
  });
  // V2 is a separate opt-in service: NEVER swap v1 catalog or alter legacy routes.
  // No source is read at startup unless enabled. Missing/invalid staging data yields 503 only for V2.
  const v2Enabled = process.env.BESRAH_SHOP_V2_ENABLED === '1';
  const v2Path = process.env.BESRAH_SHOP_V2_CATALOG_PATH?.trim();
  if (opts.shopV2 || v2Enabled) registerShopV2(app, { now,
    ...(v2Enabled && v2Path ? { loader: () => loadShopV2Catalog(v2Path) } : {}),
    ...opts.shopV2
  });
  // Guest-first accounts: enabled only when BESRAH_ACCOUNT_DB points at a writable file; otherwise the app stays guest-only.
  const accountDb = process.env.BESRAH_ACCOUNT_DB?.trim();
  const accounts = registerAccount(app, { now, sandbox: sandboxPrices(process.env), sms: meliPayamak(process.env), trialsEnabled: process.env.BESRAH_TRIAL_PREVIEW === '1', limiterClock: opts.limiterClock, ...(accountDb ? { open: () => openAccountStore(accountDb) } : {}),
    ...(process.env.BESRAH_TELEGRAM_BOT_ID ? { botId: process.env.BESRAH_TELEGRAM_BOT_ID } : {}),
    allowedOrigins: (process.env.BESRAH_ALLOWED_ORIGINS ?? '').split(',').map(x => x.trim()).filter(Boolean), ...opts.account });
  registerAssistant(app, accounts, foodState.index, now, opts.assistant);
  registerHomeRecommendations(app, { now, limiterClock: opts.limiterClock });
  // «از جورین بپرس»: rules first, the local model bridge only for unclear questions (src/ask).
  registerAsk(app, { ...(opts.ask ? { ask: opts.ask } : {}), ...(opts.limiterClock ? { limiterClock: opts.limiterClock } : {}) });
  // Snapp ride prices (F4): the person's own session (kept on their device) or the shared service session.
  registerSnapp(app, { ...opts.snapp, ...(opts.limiterClock ? { limiterClock: opts.limiterClock } : {}), now });
  registerSnappPay(app, { ...opts.snappPay, ...(opts.limiterClock ? { limiterClock: opts.limiterClock } : {}), now });
  registerTapsi(app, { ...opts.tapsi, ...(opts.limiterClock ? { limiterClock: opts.limiterClock } : {}), now });
  registerTapsiRide(app, { ...(opts.tapsiRide ?? {}), ...(opts.limiterClock ? { limiterClock: opts.limiterClock } : {}) });
  // Live bus arrivals from the municipal geoportal; needs an Iranian egress in production (see docs/transit).
  const busStopsFile = process.env.BESRAH_BUS_STOPS_FILE?.trim();
  const busEta = opts.busEta ?? createBusEta();
  registerBusEta(app, { eta: busEta, ...(opts.limiterClock ? { limiterClock: opts.limiterClock } : {}),
    ...(opts.busStops ? { stops: opts.busStops } : busStopsFile ? { stops: () => loadOfficialStops(busStopsFile) } : {}),
    points: opts.busPoints ?? (() => loadStopPoints(process.env.BESRAH_BUS_POINTS_FILE?.trim() || STOP_POINTS_URL)) });

  app.get<{ Querystring: { station?: string; at?: string; limit?: string; line?: string } }>('/v1/next', nextHandler);
  app.get<{ Querystring: { station?: string; at?: string; limit?: string; line?: string } }>('/app/api/next', nextHandler);

  async function nextHandler(req: import('fastify').FastifyRequest<{ Querystring: { station?: string; at?: string; limit?: string; line?: string } }>, reply: import('fastify').FastifyReply) {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    const station = (req.query.station ?? '').trim();
    if (!station) return reply.code(400).send({ error: 'station_required' });
    const at = req.query.at ? Math.floor(Date.parse(req.query.at) / 1000) : Math.floor(now() / 1000);
    if (!Number.isFinite(at)) return reply.code(400).send({ error: 'bad_at' });
    const limit = Math.min(10, Math.max(1, Number(req.query.limit ?? 4) || 4));
    let line: 1 | 2 | undefined;
    if (req.query.line !== undefined) {
      if (req.query.line !== '1' && req.query.line !== '2') return reply.code(400).send({ error: 'bad_line' });
      line = Number(req.query.line) as 1 | 2;
    }
    try {
      return svc.next(station, at, limit, line);
    } catch (e: any) {
      return reply.code(404).send({ error: 'unknown_station', station });
    }
  }

  type TrainsQuery = { Querystring: { line?: string; at?: string } };
  async function trainsHandler(req: import('fastify').FastifyRequest<TrainsQuery>, reply: import('fastify').FastifyReply) {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
    if (req.query.line !== '1' && req.query.line !== '2') return reply.code(400).send({ error: 'bad_line' });
    const at = req.query.at ? Math.floor(Date.parse(req.query.at) / 1000) : Math.floor(now() / 1000);
    if (!Number.isFinite(at)) return reply.code(400).send({ error: 'bad_at' });
    return svc.positions(Number(req.query.line) as 1 | 2, at);
  }
  app.get<TrainsQuery>('/v1/trains', trainsHandler);
  app.get<TrainsQuery>('/app/api/trains', trainsHandler);

  // Controlled beta: reads BESRAH_JOURNEY_* from the environment, default OFF. Registered before the static allowlist.
  const journey = registerJourneyBeta(app, { now, config: opts.journeyBeta, source: opts.journeySource, limiterClock: opts.limiterClock, timetable });
  registerWebPush(app, { now, metro: journey });
  // Door-to-door planning: routing via a server-side key (absent key = honest 'unavailable'), metro legs via the beta engine.
  // Bus options in the same plan: the guide's lines + stop positions, the checked municipal station of the boarding stop and its live wait.
  let variants: BusVariant[] | null = null, matcher: ReturnType<typeof createStopMatcher> | null = null;
  const pointsOf = opts.busPoints ?? (() => loadStopPoints(process.env.BESRAH_BUS_POINTS_FILE?.trim() || STOP_POINTS_URL));
  const stopsOf = opts.busStops ?? (busStopsFile ? () => loadOfficialStops(busStopsFile) : null);
  const bus = createBusPlanner({ eta: busEta,
    variants: () => { try { return variants ??= joinVariants(loadGuideVariants(), new Map(pointsOf() ?? [])) as BusVariant[]; } catch { return []; } },
    stations: (id, pts) => { try { const list = stopsOf?.(); if (!list) return null; matcher ??= createStopMatcher(list); return matcher.matchVariant(pts); } catch { return null; } } });
  registerTrip(app, { now, limiterClock: opts.limiterClock, router: createNeshan(neshanOptionsFromEnv()), metro: journey, bus, ...opts.trip });

  registerMiniapp(app);
  return app;
}
