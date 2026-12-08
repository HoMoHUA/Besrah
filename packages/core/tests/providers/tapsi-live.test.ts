import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server.js';
import { createTapsiLiveFeed, handlePacket, parseLocationPush, type TapsiLive, type TapsiLiveFeed } from '../../src/providers/tapsi-live.js';
import { parseRide, pickupEta, type TapsiRide, type TapsiRideClient } from '../../src/providers/tapsi-ride.js';
import type { TapsiSession } from '../../src/providers/tapsi.js';

const NOW = Date.parse('2026-12-08T16:00:00Z');
const jwt = (c: string) => `${c.repeat(12)}.${c.repeat(12)}.${c.repeat(12)}`;
const SESSION: TapsiSession = { accessToken: jwt('a'), refreshToken: jwt('r') };
const RIDE = '6b16e1e6a26a62333f9d92bf';
// The push as Tapsi's web app reads it: payload.params.location {driverLocation, eta {arrivalTime, type}, timestamp}.
const push = (min: number, type = 'PICKUP') => ({ id: 'm-1', params: { location: { driverLocation: { latitude: 36.31, longitude: 59.55, bearing: 90 }, eta: { arrivalTime: NOW + min * 60_000, type, distance: 3100 }, timestamp: NOW - 2000 } } });

describe('Tapsi live feed (socket.io over long-polling)', () => {
  it('reads the driver position and the arrival time from a ride/location push', () => {
    expect(parseLocationPush(push(9), NOW)).toEqual({ lat: 36.31, lon: 59.55, bearing: 90, etaAt: NOW + 9 * 60_000, etaType: 'PICKUP', distanceM: 3100, at: NOW - 2000 });
    expect(parseLocationPush({ params: { location: { driverLocation: { latitude: 0, longitude: 0 } } } }, NOW)).toBeNull();   // outside Iran
    expect(parseLocationPush({ params: {} }, NOW)).toBeNull();
    // an absurd clock time is dropped, the position stays
    expect(parseLocationPush({ params: { location: { driverLocation: { latitude: 36.3, longitude: 59.5 }, eta: { arrivalTime: NOW + 9e9, type: 'PICKUP' } } } }, NOW)).toMatchObject({ etaAt: null, at: NOW });
  });
  it('answers pings and acks as Tapsi\'s app does, and keeps the location', () => {
    expect(handlePacket('2', NOW)).toMatchObject({ replies: ['3'] });
    expect(handlePacket('4212["v1/ping",{}]', NOW).replies).toEqual(['4312["o"]']);
    const r = handlePacket(`42${JSON.stringify(['ride/location', push(9)])}`, NOW);
    expect(r.replies).toEqual(['42["v1/ack",{"id":"m-1"}]']);
    expect(r.location?.etaAt).toBe(NOW + 9 * 60_000);
    expect(handlePacket('44{"message":"NOT_AUTHENTICATED"}', NOW)).toMatchObject({ refused: 'NOT_AUTHENTICATED', closed: true });
    expect(handlePacket('42not json', NOW).location).toBeNull();
  });
  it('follows one ride: handshake, connect, polls with the channels header and the token; stops when no one asks', async () => {
    const seen: Array<{ method: string; url: string; body?: string; channels?: string | null }> = [];
    let polls = 0;
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input), method = init?.method ?? 'GET';
      seen.push({ method, url, body: init?.body as string | undefined, channels: new Headers(init?.headers).get('Subscribed-Channels') });
      if (method === 'POST') return new Response('ok');
      if (!url.includes('sid=')) return new Response('0{"sid":"S1","pingInterval":25000,"pingTimeout":20000}');
      polls++;
      if (polls === 1) return new Response('40{"sid":"N1"}');
      if (polls === 2) return new Response(`2\x1e42${JSON.stringify(['ride/location', push(9)])}`);
      await new Promise((res, rej) => { init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))); });
      return new Response('');
    };
    let t = NOW;
    const feed = createTapsiLiveFeed({ fetch: fetchFn, now: () => t, idleMs: 45_000 });
    expect(feed.follow(RIDE, SESSION.accessToken)).toBeNull();          // started; nothing yet
    for (let i = 0; i < 20 && !feed.follow(RIDE, SESSION.accessToken); i++) await new Promise(r => setTimeout(r, 5));
    const last = feed.follow(RIDE, SESSION.accessToken) as TapsiLive;
    expect(last).toMatchObject({ lat: 36.31, lon: 59.55, etaType: 'PICKUP', etaAt: NOW + 9 * 60_000 });
    expect(seen[0].url).toBe(`https://api.tapsi.cab/socket.io/?socketVersion=v2&token=${encodeURIComponent(SESSION.accessToken)}&EIO=4&transport=polling`);
    expect(JSON.parse(Buffer.from(seen[0].channels!, 'base64').toString())).toEqual({ ride: 'v1', 'ride/location': 'v1' });
    expect(seen[1]).toMatchObject({ method: 'POST', body: '40' });
    expect(seen.find(x => x.method === 'POST' && x.body?.includes('v1/ack'))?.body).toBe('3\x1e42["v1/ack",{"id":"m-1"}]');
    expect(feed.size).toBe(1);
    feed.stop(RIDE);
    expect(feed.size).toBe(0);
    feed.close();
  });
  it('never follows more rides than its limit', () => {
    const feed = createTapsiLiveFeed({ fetch: (async () => new Promise<Response>(() => {})) as typeof fetch, maxFollowers: 1 });
    feed.follow(RIDE, 'x'); feed.follow('aaaaaaaaaaaaaaaaaaaaaaaa', 'x');
    expect(feed.size).toBe(1);
    feed.close();
  });
});

describe('the pickup time Besrah shows', () => {
  const ride = (over: Partial<TapsiRide> = {}): TapsiRide => ({ ...parseRide({ data: { ride: { id: RIDE, status: 'DRIVER_ASSIGNED', driverArrivalEstimation: 2 } } })!, ...over });
  it('the socket\'s PICKUP time first (Tapsi\'s app shows it): 9 minutes, not the polled 2', () => {
    const live = parseLocationPush(push(9), NOW)!;
    expect(pickupEta(ride(), live, NOW)).toEqual({ etaAt: NOW + 9 * 60_000, etaMin: 9, source: 'tapsi_live' });
  });
  it('a stale socket position or an IN_RIDE time is not used for the pickup', () => {
    expect(pickupEta(ride(), { ...parseLocationPush(push(9), NOW)!, at: NOW - 5 * 60_000 }, NOW)?.source).toBe('tapsi_ride');
    expect(pickupEta(ride(), parseLocationPush(push(20, 'IN_RIDE'), NOW), NOW)?.source).toBe('tapsi_ride');
  });
  it('then the ride\'s own clock time, then the polled minutes; nothing once the driver has arrived', () => {
    expect(pickupEta(ride({ arrivalAt: NOW + 7 * 60_000 }), null, NOW)).toEqual({ etaAt: NOW + 7 * 60_000, etaMin: 7, source: 'tapsi_ride_time' });
    expect(pickupEta(ride(), null, NOW)).toEqual({ etaAt: NOW + 2 * 60_000, etaMin: 2, source: 'tapsi_ride' });
    expect(pickupEta(ride({ phase: 'arrived' }), null, NOW)).toBeNull();
  });
  it('the ride keeps its pickup point and Tapsi\'s arrival clock time', () => {
    const r = parseRide({ data: { ride: { id: RIDE, status: 'DRIVER_ASSIGNED', arrivalTime: NOW + 60_000, origin: { location: { latitude: 36.33, longitude: 59.52 } } } } });
    expect(r).toMatchObject({ arrivalAt: NOW + 60_000, origin: { lat: 36.33, lon: 59.52 } });
  });
});

describe('POST /app/api/tapsi/ride/status with the live feed', () => {
  const accepted = parseRide({ data: { ride: { id: RIDE, status: 'DRIVER_ASSIGNED', driverArrivalEstimation: 2,
    driver: { profile: { firstName: 'علی' }, location: { latitude: 36.2, longitude: 59.4 } } } } })!;
  const client = (r: TapsiRide | null) => ({ ride: async () => r } as unknown as TapsiRideClient);
  const fakeFeed = (pos: TapsiLive | null) => {
    const calls: string[][] = [];
    const feed: TapsiLiveFeed = { follow: (id, token) => { calls.push(['follow', id, token]); return pos; }, stop: id => { calls.push(['stop', id]); }, size: 0, close() {} };
    return { feed, calls };
  };
  it('a driver on the way: the live position replaces the polled one, and the pickup time is the socket\'s', async () => {
    const { feed, calls } = fakeFeed(parseLocationPush(push(9), NOW));
    const app = buildServer({ tapsiRide: { client: client(accepted), live: feed, now: () => NOW } });
    const res = await app.inject({ method: 'POST', url: '/app/api/tapsi/ride/status', payload: { session: SESSION, rideId: RIDE } });
    const ride = res.json().ride;
    expect(ride.driver).toMatchObject({ name: 'علی', lat: 36.31, lon: 59.55, bearing: 90 });
    expect(ride.pickupEta).toEqual({ etaAt: NOW + 9 * 60_000, etaMin: 9, source: 'tapsi_live' });
    expect(ride.positionAt).toBe(new Date(NOW - 2000).toISOString());
    expect(calls).toEqual([['follow', RIDE, SESSION.accessToken]]);
    await app.close();
  });
  it('still searching or over: the feed is not started (and a followed ride is let go)', async () => {
    const searching = { ...accepted, phase: 'searching' as const, driver: null };
    const { feed, calls } = fakeFeed(null);
    const app = buildServer({ tapsiRide: { client: client(searching), live: feed, now: () => NOW } });
    const res = await app.inject({ method: 'POST', url: '/app/api/tapsi/ride/status', payload: { session: SESSION, rideId: RIDE } });
    expect(res.json().ride.pickupEta).toBeNull();
    expect(calls).toEqual([['stop', RIDE]]);
    await app.close();
  });
});
