// Tapsi's live ride feed (owner 2026-12-08: the driver moving toward the pickup on Besrah's map, and the arrival time Tapsi's
// own app shows). Tapsi's app does not read the arrival from the polled ride: with its socket on it uses the socket's
// `ride/location` push, `{driverLocation, eta: {arrivalTime, type: PICKUP | IN_RIDE}, timestamp}`. The polled
// `driverArrivalEstimation` can be a different figure (seen: «۲ دقیقه» in Besrah while the driver was still dropping the
// previous passenger and Tapsi's app said «۹ دقیقه»).
//
// The socket is socket.io v4 on api.tapsi.cab (path /socket.io, namespace /, `token` and `socketVersion=v2` in the query,
// the channels in a `Subscribed-Channels` header). Read from Tapsi's web app bundle 2026-12-08; the handshake was checked
// live with a real session (a wrong token gets 401). This file speaks Engine.IO long-polling with fetch: no dependency, the
// header goes with every request, and a few rides at a time cost nothing.
//
// One follower per ride, started by the status poll while a driver has the ride, dropped when the polls stop (the person
// closed Besrah), when the ride ends, or after three hours. Nothing is stored; the person's token lives only in memory.

const BASE = 'https://api.tapsi.cab/socket.io/';
const CHANNELS = Buffer.from(JSON.stringify({ ride: 'v1', 'ride/location': 'v1' })).toString('base64');
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const AGENT = 'v2.2|passenger|WEBAPP|9.3.0||5.0';
const SEP = '\x1e';

export interface TapsiLive {
  lat: number; lon: number; bearing: number | null;
  /** when the driver reaches the pickup (type PICKUP) or the destination (IN_RIDE), epoch ms, as Tapsi works it out */
  etaAt: number | null;
  etaType: 'PICKUP' | 'IN_RIDE' | null;
  /** metres to go, when Tapsi sends it */
  distanceM: number | null;
  /** when Tapsi took the position, epoch ms */
  at: number;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** One `ride/location` push (the event's first argument) -> what Besrah keeps; null for anything else. */
export function parseLocationPush(arg: unknown, now = Date.now()): TapsiLive | null {
  const a = arg as { params?: Record<string, unknown>; payload?: { params?: Record<string, unknown> } } | null;
  const params = a?.params ?? a?.payload?.params;
  if (!params || typeof params !== 'object') return null;
  const loc = (params.location ?? Object.values(params).find(v => v && typeof v === 'object' && 'driverLocation' in (v as object))) as
    { driverLocation?: Record<string, unknown>; eta?: Record<string, unknown>; timestamp?: unknown } | undefined;
  const d = loc?.driverLocation;
  const lat = num(d?.latitude ?? d?.lat), lon = num(d?.longitude ?? d?.lng ?? d?.lon);
  if (lat === null || lon === null || lat < 24 || lat > 40.5 || lon < 43 || lon > 64) return null;
  const type = loc?.eta?.type === 'PICKUP' || loc?.eta?.type === 'IN_RIDE' ? loc.eta.type : null;
  const etaAt = num(loc?.eta?.arrivalTime);
  const ts = num(loc?.timestamp);
  const dist = num(loc?.eta?.distance);
  const bearing = num(d?.bearing);
  return {
    lat, lon, bearing: bearing !== null && bearing >= 0 && bearing <= 360 ? bearing : null,
    // a sane clock time only: within the next three hours
    etaAt: etaAt !== null && etaAt > now - 10 * 60_000 && etaAt < now + 3 * 3600_000 ? etaAt : null,
    etaType: type, distanceM: dist !== null && dist >= 0 && dist < 500_000 ? Math.round(dist) : null,
    at: ts !== null && ts > 1e12 && ts <= now + 60_000 ? ts : now,
  };
}

/** Engine.IO v4 polling payload -> its packets. */
export function splitPackets(body: string): string[] { return body ? body.split(SEP) : []; }

/**
 * Socket.io packets this follower answers: Engine.IO ping ("2" -> "3"); events ("42[...]", or "42<id>[...]" when an ack is
 * asked: Tapsi's `v1/ping` gets "o", as its app does); every message with an `id` is acknowledged on `v1/ack` like the app.
 */
export function handlePacket(p: string, now = Date.now()): { replies: string[]; location: TapsiLive | null; closed: boolean; refused: string | null } {
  const out = { replies: [] as string[], location: null as TapsiLive | null, closed: false, refused: null as string | null };
  if (p === '2') { out.replies.push('3'); return out; }
  if (p === '1' || p === '41') { out.closed = true; return out; }
  if (p.startsWith('44')) {
    try { out.refused = String((JSON.parse(p.slice(2)) as { message?: unknown }).message ?? 'refused'); } catch { out.refused = 'refused'; }
    out.closed = true; return out;
  }
  const m = /^42(\d*)(\[[\s\S]*\])$/.exec(p);
  if (!m) return out;
  let args: unknown[];
  try { args = JSON.parse(m[2]) as unknown[]; } catch { return out; }
  if (!Array.isArray(args) || typeof args[0] !== 'string') return out;
  const [event, first] = args as [string, unknown];
  if (m[1]) out.replies.push(`43${m[1]}${JSON.stringify(event === 'v1/ping' ? ['o'] : [])}`);
  const id = (first as { id?: unknown } | null)?.id;
  if (typeof id === 'string' || typeof id === 'number') out.replies.push(`42${JSON.stringify(['v1/ack', { id }])}`);
  if (event === 'ride/location') out.location = parseLocationPush(first, now);
  return out;
}

interface Follower { rideId: string; token: string; seen: number; started: number; last: TapsiLive | null; stop: () => void; refused: string | null; endedAt: number | null }

export interface TapsiLiveFeed {
  /** Starts following `rideId` (or keeps it followed) with the person's current token; the newest position, if any. */
  follow(rideId: string, token: string): TapsiLive | null;
  stop(rideId: string): void;
  readonly size: number;
  close(): void;
}

export function createTapsiLiveFeed({ fetch: fetchFn = globalThis.fetch, now = Date.now, maxFollowers = 40, idleMs = 45_000, maxLifeMs = 3 * 3600_000, pollTimeoutMs = 40_000 }: {
  fetch?: typeof globalThis.fetch; now?: () => number; maxFollowers?: number; idleMs?: number; maxLifeMs?: number; pollTimeoutMs?: number;
} = {}): TapsiLiveFeed {
  const followers = new Map<string, Follower>();
  const headers = { 'Subscribed-Channels': CHANNELS, origin: 'https://app.tapsi.cab', referer: 'https://app.tapsi.cab/', 'user-agent': UA, 'x-agent': AGENT, accept: '*/*' };
  const reaper = setInterval(() => {
    const t = now();
    for (const f of followers.values()) if (t - f.seen > idleMs || t - f.started > maxLifeMs) stopOne(f.rideId);
  }, 10_000);
  reaper.unref?.();

  function stopOne(rideId: string) { const f = followers.get(rideId); if (!f) return; followers.delete(rideId); f.stop(); }

  function start(rideId: string, token: string): Follower {
    const controller = new AbortController();
    const f: Follower = { rideId, token, seen: now(), started: now(), last: null, refused: null, endedAt: null, stop: () => controller.abort() };
    followers.set(rideId, f);   // before the loop below checks it
    const url = (sid?: string) => `${BASE}?socketVersion=v2&token=${encodeURIComponent(f.token)}&EIO=4&transport=polling${sid ? `&sid=${encodeURIComponent(sid)}` : ''}`;
    const get = async (sid?: string) => {
      const r = await fetchFn(url(sid), { headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(pollTimeoutMs)]) });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error('unauthorized'), { fatal: true });
      if (!r.ok) throw new Error(`poll ${r.status}`);
      return r.text();
    };
    const post = async (sid: string, packets: string[]) => {
      if (!packets.length) return;
      const r = await fetchFn(url(sid), { method: 'POST', headers: { ...headers, 'content-type': 'text/plain;charset=UTF-8' }, body: packets.join(SEP), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
      if (!r.ok) throw new Error(`post ${r.status}`);
    };
    (async () => {
      let failures = 0;
      while (!controller.signal.aborted && followers.get(rideId) === f) {
        try {
          const open = splitPackets(await get());
          const hs = open[0]?.startsWith('0') ? JSON.parse(open[0].slice(1)) as { sid?: unknown } : null;
          const sid = typeof hs?.sid === 'string' ? hs.sid : null;
          if (!sid) throw new Error('no sid');
          await post(sid, ['40']);
          failures = 0;
          for (;;) {
            if (controller.signal.aborted || followers.get(rideId) !== f) return;
            const replies: string[] = [];
            let closed = false;
            for (const p of splitPackets(await get(sid))) {
              const r = handlePacket(p, now());
              replies.push(...r.replies);
              if (r.location) f.last = r.location;
              if (r.refused) { f.refused = r.refused; }
              if (r.closed) closed = true;
            }
            await post(sid, replies);
            if (closed) break;
          }
          if (f.refused) return;        // not authenticated: wait for the next status poll's token (follow() restarts)
        } catch (e) {
          if (controller.signal.aborted) return;
          if ((e as { fatal?: boolean }).fatal) { f.refused = 'unauthorized'; return; }
          if (++failures > 6) return;
          await new Promise(res => setTimeout(res, Math.min(15_000, 1000 * 2 ** failures)).unref?.());
        }
      }
    })().catch(() => { /* a follower never throws out */ }).finally(() => { f.endedAt = now(); });
    return f;
  }

  return {
    follow(rideId, token) {
      let f = followers.get(rideId);
      // A stopped follower starts again with a new token (Tapsi refused the old one) or, after a network failure, 30 s later.
      if (f && f.endedAt !== null && (f.refused ? f.token !== token : now() - f.endedAt > 30_000)) { stopOne(rideId); f = undefined; }
      if (f) { f.seen = now(); if (!f.refused) f.token = token; return f.last; }
      if (followers.size >= maxFollowers) return null;
      start(rideId, token);
      return null;
    },
    stop: stopOne,
    get size() { return followers.size; },
    close() { clearInterval(reaper); for (const id of [...followers.keys()]) stopOne(id); },
  };
}
