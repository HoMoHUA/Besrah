import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server.js';
import { createTapsiClient, createTapsiSessionStore, parsePreview, parseDrivers, parseAddress, TapsiError, validTapsiSession, type TapsiClient, type TapsiSession } from '../../src/providers/tapsi.js';

const jwt = (c: string) => `${c.repeat(12)}.${c.repeat(12)}.${c.repeat(12)}`;
const SESSION: TapsiSession = { accessToken: jwt('a'), refreshToken: jwt('r') };
const FRESH: TapsiSession = { accessToken: jwt('b'), refreshToken: jwt('s') };
// Trimmed from a real answer (2026-12-07, Mashhad): tomans, several CERTAIN prices = Tapsi's price slider.
const PREVIEW = { result: 'OK', data: { token: 't', ttl: 60, tabs: [
  { key: 'CAR', title: 'ماشین', items: [
    { service: { key: 'STANDARD', isAvailable: true, subtitle: 'پایان سفر: ۱۵:۵۹', prices: [{ type: 'CERTAIN', passengerShare: 89000, discount: 0 }, { type: 'CERTAIN', passengerShare: 98000, discount: 0 }, { type: 'CERTAIN', passengerShare: 116000, discount: 0 }] } },
    { service: { key: 'WAIT_AND_SHARE', isAvailable: true, subtitle: 'تا ۱۵ دقیقه صبر کنید', prices: [{ type: 'CERTAIN', passengerShare: 62000, discount: 0 }] } },
    { service: { key: 'PLUS', isAvailable: false, subtitle: null, prices: [] } },
  ] },
  { key: 'MOTO_TAXI', title: 'موتور', items: [{ service: { key: 'TAPSI_MOTO', isAvailable: true, subtitle: 'ویژه‌ی مسافر', prices: [{ type: 'CERTAIN', passengerShare: 123000, discount: 0 }] } }] },
  { key: 'DELIVERY', title: 'ارسال بسته', items: [{ service: { key: 'DELIVERY', isAvailable: true, subtitle: null, prices: [{ type: 'CERTAIN', passengerShare: 102000, discount: 0 }] } }] },
] } };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const memoryStore = (s: TapsiSession | null) => { let v = s; return { get: () => v, set: (n: TapsiSession) => { v = n; }, value: () => v }; };
const post = (app: ReturnType<typeof buildServer>, payload: unknown) => app.inject({ method: 'POST', url: '/app/api/tapsi/price', payload: payload as object });
const TRIP = { from: { lat: 36.2973, lon: 59.588 }, to: { lat: 36.31, lon: 59.565 } };

describe('Tapsi preview answer', () => {
  it('turns services into tomans: the base price, the slider top, only available ones priced', () => {
    const p = parsePreview(PREVIEW)!;
    expect(p.ttlS).toBe(60);
    expect(p.services.map(s => [s.key, s.name, s.group, s.enabled, s.priceToman, s.priceHighToman])).toEqual([
      ['STANDARD', 'تپسی عادی', 'car', true, 89000, 116000],
      ['WAIT_AND_SHARE', 'باهمسفر', 'car', true, 62000, null],
      ['PLUS', 'تپسی پلاس', 'car', false, null, null],
      ['TAPSI_MOTO', 'تپسی موتور', 'moto', true, 123000, null],
      ['DELIVERY', 'ارسال بسته', 'delivery', true, 102000, null],
    ]);
    expect(p.services[0].subtitle).toBe('پایان سفر: ۱۵:۵۹');
    expect(parsePreview({ data: { tabs: [] } })).toBeNull();
    expect(parsePreview(null)).toBeNull();
    // a long trip: Tapsi's intercity services get their own names (their tab is just «ماشین»)
    const far = parsePreview({ data: { ttl: 60, tabs: [{ key: 'CAR', title: 'ماشین', items: [{ service: { key: 'INTER_CITY', isAvailable: true, subtitle: 'پایان سفر: ۰۲:۳۴', prices: [{ type: 'CERTAIN', passengerShare: 5646000 }, { type: 'CERTAIN', passengerShare: 11292000 }] } }] }] } })!;
    expect(far.services[0]).toMatchObject({ key: 'INTER_CITY', name: 'تپسی بین‌شهری', priceToman: 5646000, priceHighToman: 11292000 });
  });
  it('only accepts token-shaped sessions', () => {
    expect(validTapsiSession(SESSION)).toBe(true);
    for (const bad of [null, {}, { accessToken: 'x', refreshToken: 'y' }, { accessToken: SESSION.accessToken, refreshToken: 'a b\r\nSet-Cookie: x'.padEnd(30, 'x') }]) expect(validTapsiSession(bad)).toBe(false);
  });
});

describe('Tapsi client', () => {
  it('sends flat points and the access token, and reads the prices', async () => {
    const calls: Array<{ url: string; body: any; headers: Record<string, string> }> = [];
    const fetch = (async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> }); return json(PREVIEW); }) as typeof globalThis.fetch;
    const r = await createTapsiClient({ fetch }).preview(SESSION, TRIP.from, TRIP.to);
    expect(r.services.length).toBe(5);
    expect(calls[0].url).toBe('https://api.tapsi.cab/api/v3.1/ride/preview');
    expect(calls[0].body.origin).toEqual({ latitude: 36.2973, longitude: 59.588 });
    expect(calls[0].body.destinations).toEqual([{ latitude: 36.31, longitude: 59.565 }]);
    expect(calls[0].headers['x-authorization']).toBe(SESSION.accessToken);
    expect(calls[0].headers['x-agent']).toMatch(/WEBAPP/);
  });
  it('maps Tapsi refusals to kinds', async () => {
    const ask = (status: number) => createTapsiClient({ fetch: (async () => json({ message: 'x' }, status)) as typeof globalThis.fetch }).preview(SESSION, TRIP.from, TRIP.to).catch(e => e);
    expect((await ask(401)).kind).toBe('unauthorized');
    expect((await ask(403)).kind).toBe('unauthorized');
    expect((await ask(400)).kind).toBe('out_of_area');
    expect((await ask(429)).kind).toBe('limited');
    expect((await ask(500)).kind).toBe('upstream');
  });
  it('refreshes with the cookies and reads the new pair from Set-Cookie', async () => {
    const calls: Array<{ url: string; body: string; cookie: string }> = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body), cookie: (init.headers as Record<string, string>).cookie });
      const h = new Headers(); h.append('set-cookie', `accessToken=${FRESH.accessToken}; Max-Age=604800; Domain=.tapsi.cab; HttpOnly`); h.append('set-cookie', `refreshToken=${FRESH.refreshToken}; Max-Age=15552000; Domain=.tapsi.cab; HttpOnly`);
      return new Response(JSON.stringify({ result: 'OK', data: {} }), { status: 200, headers: h });
    }) as typeof globalThis.fetch;
    expect(await createTapsiClient({ fetch }).refresh(SESSION)).toEqual(FRESH);
    expect(calls[0].url).toBe('https://arapi.tapsi.cab/api/v2.1/user/sso/token');
    expect(calls[0].cookie).toBe(`accessToken=${SESSION.accessToken}; refreshToken=${SESSION.refreshToken}`);
    expect(new URLSearchParams(calls[0].body).get('grant_type')).toBe('refresh_token');
    expect(new URLSearchParams(calls[0].body).get('client_id')).toBe('tapsi.cab.passenger');
    // a 200 without the cookies is not a session
    const none = await createTapsiClient({ fetch: (async () => json({ result: 'OK' })) as typeof globalThis.fetch }).refresh(SESSION).catch(e => e);
    expect(none).toBeInstanceOf(TapsiError);
  });
});

describe('POST /app/api/tapsi/price', () => {
  const clientFor = (script: (s: TapsiSession) => Promise<unknown> | unknown, refreshes: TapsiSession[] = [FRESH]) => {
    const seen: string[] = [], fresh = [...refreshes];
    const client: TapsiClient = {
      async preview(s) { seen.push(s.accessToken[0]); const r = await script(s); if (r instanceof Error) throw r; return r as any; },
      async refresh() { seen.push('refresh'); const n = fresh.shift(); if (!n) throw new TapsiError('unauthorized'); return n; },
    };
    return { client, seen };
  };
  const good = parsePreview(PREVIEW)!;

  it('answers from the shared session, caches it, and says so', async () => {
    const { client, seen } = clientFor(() => good);
    const app = buildServer({ tapsi: { client, service: memoryStore(SESSION) as any }, now: () => 1_800_000_000_000 });
    const a = await post(app, TRIP), b = await post(app, TRIP);
    expect(a.statusCode).toBe(200);
    const body = a.json();
    expect(body).toMatchObject({ schemaVersion: 1, source: 'tapsi_live', sessionKind: 'shared', ttlS: 60 });
    expect(body.services[0]).toMatchObject({ key: 'STANDARD', priceToman: 89000 });
    expect(body.session).toBeUndefined();
    expect(b.statusCode).toBe(200);
    expect(seen).toEqual(['a']);   // the second answer came from the cache
    expect(a.headers['cache-control']).toBe('no-store');
  });

  it('refreshes an expired shared session once, keeps the new pair and answers', async () => {
    const store = memoryStore(SESSION);
    const { client, seen } = clientFor(s => s.accessToken === SESSION.accessToken ? new TapsiError('unauthorized') : good);
    const app = buildServer({ tapsi: { client, service: store as any } });
    const r = await post(app, TRIP);
    expect(r.statusCode).toBe(200);
    expect(store.value()).toEqual(FRESH);
    expect(seen).toEqual(['a', 'refresh', 'b']);
  });

  it('two calls at once with an expired pair refresh only once', async () => {
    const store = memoryStore(SESSION);
    const { client, seen } = clientFor(s => s.accessToken === SESSION.accessToken ? new TapsiError('unauthorized') : good);
    const app = buildServer({ tapsi: { client, service: store as any } });
    const other = { from: { lat: 36.28, lon: 59.6 }, to: { lat: 36.33, lon: 59.55 } };
    const [x, y] = await Promise.all([post(app, TRIP), post(app, other)]);
    expect([x.statusCode, y.statusCode]).toEqual([200, 200]);
    expect(seen.filter(s => s === 'refresh').length).toBe(1);
  });

  it('a dead shared session is the service\'s problem, not the person\'s', async () => {
    const { client } = clientFor(() => new TapsiError('unauthorized'), []);
    const app = buildServer({ tapsi: { client, service: memoryStore(SESSION) as any } });
    const r = await post(app, TRIP);
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toBe('shared_session_expired');
  });

  it('without any shared session it says so', async () => {
    const { client } = clientFor(() => good);
    const r = await post(buildServer({ tapsi: { client, service: memoryStore(null) as any } }), TRIP);
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toBe('no_shared_session');
  });

  it('uses a person\'s own session for one call and hands back a refreshed pair', async () => {
    const { client, seen } = clientFor(s => s.accessToken === SESSION.accessToken ? new TapsiError('unauthorized') : good);
    const store = memoryStore(null);
    const r = await post(buildServer({ tapsi: { client, service: store as any } }), { ...TRIP, session: SESSION });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ sessionKind: 'user', session: FRESH });
    expect(store.value()).toBeNull();
    expect(seen).toEqual(['a', 'refresh', 'b']);
    const dead = await post(buildServer({ tapsi: { client: clientFor(() => new TapsiError('unauthorized'), []).client, service: memoryStore(null) as any } }), { ...TRIP, session: SESSION });
    expect(dead.statusCode).toBe(401);
  });

  it('rejects bad input and maps Tapsi\'s refusals', async () => {
    const { client } = clientFor(() => good);
    const app = buildServer({ tapsi: { client, service: memoryStore(SESSION) as any } });
    expect((await post(app, { from: { lat: 0, lon: 0 }, to: TRIP.to })).statusCode).toBe(400);
    expect((await post(app, { ...TRIP, session: { accessToken: 'short', refreshToken: 'x' } })).statusCode).toBe(400);
    const outside = buildServer({ tapsi: { client: clientFor(() => new TapsiError('out_of_area')).client, service: memoryStore(SESSION) as any } });
    expect((await post(outside, TRIP)).statusCode).toBe(422);
    const limited = buildServer({ tapsi: { client: clientFor(() => new TapsiError('limited')).client, service: memoryStore(SESSION) as any } });
    const l = await post(limited, TRIP);
    expect([l.statusCode, l.headers['retry-after']]).toEqual([429, '20']);
  });

  it('keeps the shared session file private and reads it back', async () => {
    const { mkdtempSync, statSync, readFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(`${tmpdir()}/tapsi-`), path = `${dir}/session.json`;
    const a = createTapsiSessionStore(path);
    expect(a.get()).toBeNull();
    a.set(SESSION);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(SESSION);
    expect(createTapsiSessionStore(path).get()).toEqual(SESSION);
    // a file that appears later is found after 30 s, not before (no hammering of the disk, no restart needed)
    const { writeFileSync } = await import('node:fs');
    let t = 1_000_000; const late = createTapsiSessionStore(`${dir}/late.json`, () => t);
    expect(late.get()).toBeNull();
    writeFileSync(`${dir}/late.json`, JSON.stringify(SESSION), { mode: 0o600 });
    t += 10_000; expect(late.get()).toBeNull();
    t += 21_000; expect(late.get()).toEqual(SESSION);
  });
});

describe('Tapsi cars near the pickup', () => {
  const AT = { lat: 36.2879, lon: 59.6157 };
  const LIVE = { result: 'OK', data: { nearDrivers: [
    { location: { latitude: 36.290331, longitude: 59.619573, bearing: 3 }, available: true, serviceCategoryType: 'NORMAL', id: 131142407, vehicleType: 'CAR' },
    { location: { latitude: 36.28548, longitude: 59.613452, bearing: 0 }, available: true, serviceCategoryType: 'NORMAL', id: 132133733, vehicleType: 'CAR' },
    { location: { latitude: 36.2881, longitude: 59.6160, bearing: 400 }, available: true, serviceCategoryType: 'BIKE_DELIVERY', id: 5, vehicleType: 'MOTORCYCLE' },
    { location: { latitude: 36.2882, longitude: 59.6161, bearing: 10 }, available: false, serviceCategoryType: 'NORMAL', id: 6, vehicleType: 'CAR' },
    { location: { latitude: 0, longitude: 0 }, available: true, vehicleType: 'CAR' },
  ] } };
  it('keeps free cars and motorbikes, nearest first, without ids', () => {
    const n = parseDrivers(LIVE, AT)!;
    expect(n.count).toBe(3);
    expect(n.cars[0]).toEqual({ lat: 36.2881, lon: 59.616, bearing: null, vehicle: 'moto' });
    expect(n.cars.map(c => c.vehicle)).toEqual(['moto', 'car', 'car']);
    expect(JSON.stringify(n)).not.toContain('131142407');
    expect(n.nearestM).toBeLessThan(50);
    expect(parseDrivers({ data: {} }, AT)).toBeNull();
  });
  it('answers with the shared session, cached per corner, and with a person\'s own session', async () => {
    let calls = 0; const used: string[] = [];
    const client: TapsiClient = {
      preview: async () => { throw new Error('unused'); },
      refresh: async () => { throw new TapsiError('unauthorized'); },
      drivers: async (s, at) => { calls++; used.push(s.accessToken); return parseDrivers(LIVE, at)!; },
    };
    const app = buildServer({ tapsi: { client, service: memoryStore(SESSION) as any } });
    const near = (payload: unknown) => app.inject({ method: 'POST', url: '/app/api/tapsi/nearby', payload: payload as object });
    const a = await near({ at: AT });
    expect(a.statusCode).toBe(200);
    expect(a.json().nearby.count).toBe(3);
    await near({ at: { lat: 36.28795, lon: 59.61572 } });
    expect(calls).toBe(1);
    const mine = { accessToken: 'm'.repeat(30), refreshToken: 'n'.repeat(30) };
    expect((await near({ at: AT, session: mine })).statusCode).toBe(200);
    expect(used.at(-1)).toBe(mine.accessToken);
    expect((await near({ at: { lat: 1, lon: 1 } })).statusCode).toBe(400);
    expect((await near({ at: AT, session: { accessToken: 'x' } })).statusCode).toBe(400);
  });
});

describe('the street under the pin (Tapsi reverse geocoding)', () => {
  const LIVE = { result: 'OK', data: { place: { address: 'ابتدای پیروزی، بلوار سرافرازان، نرسیده به میدان حر، رز، رز 8', shortAddress: 'ابتدای پیروزی، بلوار سرافرازان،  نرسیده به میدان حر', location: { latitude: 36.30019, longitude: 59.51536 } } } };
  it('reads the short address', () => {
    expect(parseAddress(LIVE)).toBe('ابتدای پیروزی، بلوار سرافرازان، نرسیده به میدان حر');
    expect(parseAddress({ data: { place: { address: 'میدان <b>شهدا</b>' } } })).toBe('میدان bشهدا/b');
    expect(parseAddress({ data: {} })).toBeNull();
  });
  it('answers from the shared session, a day per cell', async () => {
    let calls = 0; const kinds: string[] = [];
    const client: TapsiClient = {
      preview: async () => { throw new Error('unused'); }, refresh: async () => { throw new TapsiError('unauthorized'); },
      address: async (_s, _at, kind) => { calls++; kinds.push(kind); return parseAddress(LIVE); },
    };
    const app = buildServer({ tapsi: { client, service: memoryStore(SESSION) as any } });
    const ask = (payload: unknown) => app.inject({ method: 'POST', url: '/app/api/tapsi/address', payload: payload as object });
    const a = await ask({ at: { lat: 36.30019, lon: 59.51536 } });
    expect(a.json()).toEqual({ schemaVersion: 1, address: 'ابتدای پیروزی، بلوار سرافرازان، نرسیده به میدان حر' });
    await ask({ at: { lat: 36.300191, lon: 59.515362 } });
    expect(calls).toBe(1);
    await ask({ at: { lat: 36.30019, lon: 59.51536 }, kind: 'destination' });
    expect(kinds).toEqual(['origin', 'destination']);
    expect((await ask({ at: { lat: 'x' } })).statusCode).toBe(400);
    const none = buildServer({ tapsi: { client, service: memoryStore(null) as any } });
    expect((await none.inject({ method: 'POST', url: '/app/api/tapsi/address', payload: { at: { lat: 36.1, lon: 59.1 } } })).statusCode).toBe(503);
  });
});
