import type { Prices } from './billing.js';
import { newCode, type SmsVerification } from './melipayamak.js';
// /app/api/account/*: guest-first accounts. No endpoint here is needed to use the app; everything degrades to "guest".
// Mutations are JSON-only POSTs with an Origin check and a SameSite=Lax HttpOnly cookie (CSRF), per-client rate limits,
// strict body schemas, and every read/write is scoped to the account that owns the session (no id ever comes from the client).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { clientKey, createWindowLimiter } from '../journey-beta/limits.js';
import { createHash, randomUUID } from 'node:crypto';
import { CONSENT_PURPOSES, CONSENT_VERSION, validatePreferences, type AccountStore, type ConsentPurpose } from './store.js';
import { cleanName, normalizeIranMobile } from './identity.js';
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from './password.js';
import { verifyTelegramInitData, TELEGRAM_PUBLIC_KEY_PROD } from './telegram.js';
import { describeProfileCode } from '../profile/code.js';
import { describeProfileType, encodeProfileType, PROFILE_TYPE_PATTERN, questionnaire } from '../profile/type.js';

export const SESSION_COOKIE = 'bsr_session';
export interface AccountRoutesOptions {
  /** Opened lazily on first use; null/undefined disables accounts (guest only, 503 on writes). */
  open?: () => AccountStore | null;
  store?: AccountStore | null;
  // Staging only until verified identity, re-registration policy and paid access are ready.
  trialsEnabled?: boolean;
  sandbox?: Prices;
  sms?: SmsVerification | undefined;
  botId?: string; telegramPublicKeyHex?: string;
  now?: () => number; limiterClock?: () => number;
  secureCookie?: boolean; allowedOrigins?: readonly string[];
}

const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff');
const hasOnly = (o: object, keys: readonly string[]) => Object.keys(o).every(k => keys.includes(k));

export function readCookie(header: unknown, name: string): string | null {
  if (typeof header !== 'string' || header.length > 4096) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function registerAccount(app: FastifyInstance, opts: AccountRoutesOptions = {}) {
  const now = opts.now ?? Date.now, clock = opts.limiterClock ?? Date.now;
  let store: AccountStore | null | undefined = opts.store;
  const get = (): AccountStore | null => { if (store !== undefined) return store; try { store = opts.open?.() ?? null; } catch { store = null; } return store; };
  const botId = opts.botId ?? '9195157620', secure = opts.secureCookie ?? true;
  const general = createWindowLimiter(60, 60_000, clock), logins = createWindowLimiter(10, 60_000, clock), globalLogins = createWindowLimiter(120, 60_000, clock, 1);
  // Phone sign-in: the number check is the only door that says whether a number has an account (the owner wants the sign-up form
  // right there), so it is limited hard; wrong passwords also lock the number itself (store.throttle*), not only the client.
  const phoneChecks = createWindowLimiter(15, 60_000, clock), phoneLogins = createWindowLimiter(10, 60_000, clock), globalPhoneLogins = createWindowLimiter(120, 60_000, clock, 1);
  const signups = createWindowLimiter(5, 60_000, clock), globalSignups = createWindowLimiter(60, 60_000, clock, 1), pwChanges = createWindowLimiter(6, 60_000, clock);
  const throttleKey = (kind: string, id: string) => createHash('sha256').update(`${kind}:${id}`).digest('hex');
  app.addHook('onClose', async () => { try { store?.close(); } catch { /* already closed */ } });

  const cookie = (token: string, maxAge: number) => `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  const sessionOf = (req: FastifyRequest): { accountId: string; token: string } | null => {
    const s = get(), token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!s || !token) return null;
    const found = s.getSession(token, Math.floor(now() / 1000));
    return found ? { accountId: found.accountId, token } : null;
  };
  const guard = (req: FastifyRequest, reply: FastifyReply, mutating: boolean, limiter = general): boolean => {
    noStore(reply);
    if (!limiter.allow(clientKey(req))) { reply.code(429).header('Retry-After', '10').send({ error: 'rate_limited' }); return false; }
    if (mutating) {
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) { reply.code(415).send({ error: 'unsupported_media_type' }); return false; }
      const origin = req.headers.origin;
      // A browser always sends Origin on cross-site POSTs. Accept the listed origins and the request's own host only.
      if (origin !== undefined) {
        const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? ''), o = String(origin);
        if (!(opts.allowedOrigins ?? []).includes(o) && o !== `https://${host}` && o !== `http://${host}`) { reply.code(403).send({ error: 'bad_origin' }); return false; }
      }
    }
    return true;
  };
  const view = (accountId: string) => {
    const s = get()!, consents = s.consents(accountId);
    const person = s.getPerson(accountId);
    const sec = Math.floor(now() / 1000);
    const trial = opts.trialsEnabled ? s.trial(accountId, sec) : undefined;
    return { authenticated: true, available: true, methods: s.methods(accountId),
      ...(opts.sandbox && person?.phoneVerified ? { billing: s.billing.read(accountId, sec, opts.sandbox, trial?.status === 'trialing' ? trial.endsAt : 0) } : {}),
      ...(opts.sms ? { smsAvailable: true } : {}),
      ...(trial ? { trial, serverTime: sec } : {}), ...(person ? { person } : {}), consents, consentVersion: CONSENT_VERSION };
  };
  const unauth = (reply: FastifyReply) => reply.code(401).send({ error: 'unauthenticated' });
  const unavailable = (reply: FastifyReply) => reply.code(503).send({ error: 'accounts_unavailable' });

  app.get('/app/api/account/session', async (req, reply) => {
    if (!guard(req, reply, false)) return reply;
    const s = get();
    if (!s) return { authenticated: false, available: false, loginMethods: { telegram: false, phone: false } };
    const session = sessionOf(req);
    return session ? view(session.accountId) : { authenticated: false, available: true, loginMethods: { telegram: true, phone: true } };
  });

  app.post('/app/api/account/telegram', { bodyLimit: 6144 }, async (req, reply) => {
    if (!guard(req, reply, true, logins) || !globalLogins.allow('all')) { if (!reply.sent) reply.code(429).send({ error: 'rate_limited' }); return reply; }
    const s = get(); if (!s) return unavailable(reply);
    const body = req.body;
    if (!body || typeof body !== 'object' || !hasOnly(body, ['initData'])) return reply.code(400).send({ error: 'bad_request', field: 'body' });
    const verdict = verifyTelegramInitData((body as { initData?: unknown }).initData, { botId, ...(opts.telegramPublicKeyHex ? { publicKeyHex: opts.telegramPublicKeyHex } : { publicKeyHex: TELEGRAM_PUBLIC_KEY_PROD }), nowSec: Math.floor(now() / 1000) });
    // One generic answer for every failure: no oracle about which check failed.
    if (!verdict.ok) return reply.code(401).send({ error: 'invalid_init_data' });
    const nowSec = Math.floor(now() / 1000), { accountId, created } = s.loginTelegram(verdict.telegramId, nowSec);
    const old = sessionOf(req); if (old) s.revokeSession(old.token);   // rotate: a login never reuses an existing session
    const { token, expiresAt } = s.createSession(accountId, nowSec);
    reply.header('Set-Cookie', cookie(token, expiresAt - nowSec));
    return { ...view(accountId), created, displayName: verdict.firstName };
  });

  app.get('/app/api/account/sessions', async (req, reply) => {
    if (!guard(req, reply, false)) return;
    const auth = sessionOf(req); if (!auth) return unauth(reply);
    return { sessions: get()!.sessions(auth.accountId, auth.token, Math.floor(now() / 1000)) };
  });

  app.post('/app/api/account/sessions/revoke', { bodyLimit: 160 }, async (req, reply) => {
    if (!guard(req, reply, true)) return;
    const auth = sessionOf(req); if (!auth) return unauth(reply);
    const b = req.body as { handle?: unknown };
    if (typeof b?.handle !== 'string' || !/^[0-9a-f]{64}$/.test(b.handle) || !hasOnly(b, ['handle'])) return rejectBody(reply, 'handle');
    const s = get()!;
    s.revokeDevice(auth.accountId, auth.token, b.handle);
    return { sessions: s.sessions(auth.accountId, auth.token, Math.floor(now() / 1000)) };
  });

  app.post('/app/api/account/sessions/revoke-others', { bodyLimit: 64 }, async (req, reply) => {
    if (!guard(req, reply, true)) return;
    const auth = sessionOf(req); if (!auth) return unauth(reply);
    const b = req.body as { confirm?: boolean };
    if (b?.confirm !== true || !hasOnly(b, ['confirm'])) return reply.code(400).send({ error: 'confirm_required' });
    get()!.revokeOthers(auth.accountId, auth.token);
    return { sessions: get()!.sessions(auth.accountId, auth.token, Math.floor(now() / 1000)) };
  });

  app.post('/app/api/account/sandbox/orders', { bodyLimit: 512 }, async (req, reply) => {
    if (!guard(req, reply, true)) return;
    if (!opts.sandbox) return reply.code(404).send({ error: 'disabled' });
    const auth = sessionOf(req); if (!auth) return unauth(reply);
    const s = get()!, id = auth.accountId, sec = Math.floor(now() / 1000);
    const trial = s.trial(id, sec);
    if (trial.status === 'unverified') return reply.code(403).send({ error: 'verification_required' });
    const b = req.body as Record<string, unknown> | null;
    if (!b || !hasOnly(b, b.action === 'quote' ? ['action', 'plan', 'channel', 'amount'] : ['action', 'id', 'amount'])) {
      return reply.code(400).send({ error: 'invalid' });
    }
    const result = s.billing.change(id, sec, opts.sandbox, opts.trialsEnabled && trial.status === 'trialing' ? trial.endsAt : 0, b);
    if (result !== 'ok') return reply.code(result === 'invalid' ? 400 : 409).send({ error: result });
    return view(id);
  });

  app.post('/app/api/account/trial', { bodyLimit: 128 }, async (req, reply) => {
    if (!guard(req, reply, true)) return;
    if (!opts.trialsEnabled) return reply.code(404).send({ error: 'trial_unavailable' });
    const session = sessionOf(req);
    if (!session) return reply.code(401).send({ error: 'unauthenticated' });
    const body = req.body as Record<string, unknown> | null;
    if (body?.activate !== true || !hasOnly(body, ['activate'])) return reply.code(400).send({ error: 'explicit_activation_required' });
    if (opts.sandbox && get()!.billing.summary(session.accountId, Math.floor(now() / 1000)).ends) {
      return reply.code(409).send({ error: 'already_subscribed' });
    }
    const trial = get()!.startTrial(session.accountId, Math.floor(now() / 1000));
    if (trial.status === 'unverified') return reply.code(403).send({ error: 'verification_required' });
    return { trial };
  });

  // ── Mobile number + password ────────────────────────────────────────────────────────────────────────────────────────
  const rejectBody = (reply: FastifyReply, field: string) => reply.code(400).send({ error: 'bad_request', field });
  const startSession = (req: FastifyRequest, reply: FastifyReply, s: AccountStore, accountId: string, nowSec: number) => {
    const old = sessionOf(req); if (old) s.revokeSession(old.token);   // rotate: a sign-in never reuses a session
    const { token, expiresAt } = s.createSession(accountId, nowSec);
    reply.header('Set-Cookie', cookie(token, expiresAt - nowSec));
  };
  const limited = (req: FastifyRequest, reply: FastifyReply, one: ReturnType<typeof createWindowLimiter>, all?: ReturnType<typeof createWindowLimiter>): boolean => {
    if (!guard(req, reply, true, one) || (all && !all.allow('all'))) { if (!reply.sent) reply.code(429).send({ error: 'rate_limited' }); return false; }
    return true;
  };

  const smsByClient = createWindowLimiter(5, 600_000, clock);
  const smsTotal = createWindowLimiter(100, 3600_000, clock, 1);
  const otpChecks = createWindowLimiter(15, 600_000, clock);
  for (const action of ['send', 'verify']) {
    app.post('/app/api/account/phone/otp/' + action, { bodyLimit: 160 }, async (req, reply) => {
      if (!guard(req, reply, true, action === 'send' ? smsByClient : otpChecks)) return;
      const sms = opts.sms;
      if (!sms) return reply.code(503).send({ error: 'sms_unavailable' });
      const auth = sessionOf(req);
      if (!auth) return reply.code(401).send({ error: 'unauthenticated' });
      const s = get()!, id = auth.accountId, person = s.getPerson(id);
      if (!person?.phone || person.phoneVerified) return reply.code(409).send({ error: 'verification_unavailable' });
      const body = req.body as Record<string, unknown> | null;
      const sec = Math.floor(now() / 1000);
      if (action === 'send') {
        if (body?.send !== true || !hasOnly(body, ['send'])) return rejectBody(reply, 'send');
        const code = newCode(), digest = sms.digest(auth.token, person.phone, code);
        if (!smsTotal.allow('all') || !s.reserveOtp(id, digest, sec)) return reply.code(429).send({ error: 'rate_limited' });
        try { await sms.send(person.phone, code); }
        catch {
          s.cancelOtp(id, digest);
          return reply.code(503).send({ error: 'sms_unavailable' });
        }
        return { accepted: true, expiresIn: 120, resendAfter: 60 };
      }
      if (typeof body?.code !== 'string' || !/^\d{6}$/.test(body.code) || !hasOnly(body, ['code'])) return rejectBody(reply, 'code');
      if (!s.verifyOtp(id, sms.digest(auth.token, person.phone, body.code), sec)) {
        return reply.code(400).send({ error: 'invalid_or_expired' });
      }
      return view(id);
    });
  }

  // Keep the SMS transport off the response path. Never expose verification or delivery status.
  app.post('/app/api/account/phone/recovery', { bodyLimit: 256 }, async (req, reply) => {
    if (!guard(req, reply, true, smsByClient)) return;
    const s = get(), sms = opts.sms;
    if (!s || !sms) return unavailable(reply);
    const b = req.body as Record<string, unknown> | null;
    const phone = normalizeIranMobile(b?.phone);
    if (!b || !phone || !hasOnly(b, ['phone'])) return rejectBody(reply, 'phone');
    const challenge = randomUUID(), id = s.findPhoneAccount(phone);
    if (id && s.getPerson(id)?.phoneVerified && s.getPasswordHash(id)) {
      const code = newCode(), digest = sms.digest('recovery:' + challenge, phone, code);
      if (s.reserveOtp(id, digest, Math.floor(now() / 1000))) {
        const cancel = () => {
          try { s.cancelOtp(id, digest); } catch { /* store closed during shutdown */ }
        };
        if (smsTotal.allow('all')) void sms.send(phone, code).catch(cancel);
        else cancel();
      }
    }
    return { challenge };
  });

  app.post('/app/api/account/phone/reset', { bodyLimit: 1536 }, async (req, reply) => {
    if (!guard(req, reply, true, otpChecks)) return;
    const s = get(), sms = opts.sms;
    if (!s || !sms) return unavailable(reply);
    const b = req.body as Record<string, unknown> | null;
    const phone = normalizeIranMobile(b?.phone);
    if (!phone || !b || !hasOnly(b, ['phone', 'challenge', 'code', 'next']) ||
        typeof b.challenge !== 'string' || !/^[a-f0-9-]{36}$/.test(b.challenge) ||
        typeof b.code !== 'string' || !/^\d{6}$/.test(b.code)) return rejectBody(reply, 'body');
    const problem = passwordProblem(b.next, phone);
    if (problem) return reply.code(400).send({ error: 'weak_password', reason: problem });
    const id = s.findPhoneAccount(phone), stored = id && s.getPasswordHash(id);
    const digest = sms.digest('recovery:' + b.challenge, phone, b.code);
    if (!id || !stored || !s.consumeReset(id, digest, Math.floor(now() / 1000)) ||
        !s.replacePassword(id, stored, await hashPassword(b.next as string), Math.floor(now() / 1000))) {
      return reply.code(400).send({ error: 'invalid_code' });
    }
    s.throttleClear(throttleKey('phone', phone));
    s.throttleClear(throttleKey('acct', id));
    return { reset: true };
  });

  // Does this number have an account? Decides which form the app shows next (password, or sign-up).
  app.post('/app/api/account/phone/check', { bodyLimit: 256 }, async (req, reply) => {
    if (!limited(req, reply, phoneChecks)) return reply;
    const s = get(); if (!s) return unavailable(reply);
    const b = req.body as { phone?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['phone'])) return rejectBody(reply, 'body');
    const phone = normalizeIranMobile(b.phone);
    if (!phone) return rejectBody(reply, 'phone');
    return { phone, ...(opts.sms ? { recovery: true } : {}), exists: s.findPhoneAccount(phone) !== null };
  });

  app.post('/app/api/account/phone/register', { bodyLimit: 1024 }, async (req, reply) => {
    if (!limited(req, reply, signups, globalSignups)) return reply;
    const s = get(); if (!s) return unavailable(reply);
    const b = req.body as { phone?: unknown; password?: unknown; firstName?: unknown; lastName?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['phone', 'password', 'firstName', 'lastName'])) return rejectBody(reply, 'body');
    const phone = normalizeIranMobile(b.phone), firstName = cleanName(b.firstName), lastName = cleanName(b.lastName);
    if (!phone) return rejectBody(reply, 'phone');
    if (!firstName) return rejectBody(reply, 'firstName');
    if (!lastName) return rejectBody(reply, 'lastName');
    const problem = passwordProblem(b.password, phone);
    if (problem) return reply.code(400).send({ error: 'weak_password', reason: problem });
    const passwordHash = await hashPassword(b.password as string);
    const nowSec = Math.floor(now() / 1000), made = s.registerPhoneAccount({ phone, passwordHash, firstName, lastName }, nowSec);
    if (!made.ok) return reply.code(409).send({ error: 'phone_taken' });
    startSession(req, reply, s, made.accountId, nowSec);
    return { ...view(made.accountId), created: true };
  });

  app.post('/app/api/account/phone/login', { bodyLimit: 1024 }, async (req, reply) => {
    if (!limited(req, reply, phoneLogins, globalPhoneLogins)) return reply;
    const s = get(); if (!s) return unavailable(reply);
    const b = req.body as { phone?: unknown; password?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['phone', 'password'])) return rejectBody(reply, 'body');
    const phone = normalizeIranMobile(b.phone);
    if (!phone) return rejectBody(reply, 'phone');
    if (typeof b.password !== 'string' || b.password.length < 1 || b.password.length > 256) return rejectBody(reply, 'password');
    const nowSec = Math.floor(now() / 1000), key = throttleKey('phone', phone), lock = s.throttleCheck(key, nowSec);
    if (lock.locked) return reply.code(429).header('Retry-After', String(lock.retryAfterSec)).send({ error: 'locked', retryAfterS: lock.retryAfterSec });
    const accountId = s.findPhoneAccount(phone), stored = accountId ? s.getPasswordHash(accountId) : null;
    // An unknown number and a wrong password take the same time and give the same answer.
    const ok = await verifyPassword(b.password, stored ?? await dummyHash());
    if (!ok || !accountId || !stored || s.getPasswordHash(accountId) !== stored) { s.throttleFail(key, nowSec); return reply.code(401).send({ error: 'invalid_credentials' }); }
    s.throttleClear(key);
    startSession(req, reply, s, accountId, nowSec);
    return { ...view(accountId), created: false };
  });

  // Change the password: needs the current one; every other device is signed out, this one gets a fresh session.
  app.post('/app/api/account/password', { bodyLimit: 1024 }, async (req, reply) => {
    if (!limited(req, reply, pwChanges)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    const s = get()!;
    const b = req.body as { current?: unknown; next?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['current', 'next'])) return rejectBody(reply, 'body');
    if (typeof b.current !== 'string' || b.current.length < 1 || b.current.length > 256) return rejectBody(reply, 'current');
    const nowSec = Math.floor(now() / 1000), key = throttleKey('acct', session.accountId), lock = s.throttleCheck(key, nowSec);
    if (lock.locked) return reply.code(429).header('Retry-After', String(lock.retryAfterSec)).send({ error: 'locked', retryAfterS: lock.retryAfterSec });
    const stored = s.getPasswordHash(session.accountId);
    if (!stored) return reply.code(409).send({ error: 'no_password' });
    if (!await verifyPassword(b.current, stored)) { s.throttleFail(key, nowSec); return reply.code(401).send({ error: 'invalid_credentials' }); }
    const problem = passwordProblem(b.next, s.getPerson(session.accountId)?.phone ?? null);
    if (problem) return reply.code(400).send({ error: 'weak_password', reason: problem });
    s.throttleClear(key);
    const next = await hashPassword(b.next as string);
    if (!sessionOf(req) || !s.replacePassword(session.accountId, stored, next, Math.floor(now() / 1000))) return unauth(reply);
    startSession(req, reply, s, session.accountId, nowSec);
    return view(session.accountId);
  });

  app.post('/app/api/account/person', { bodyLimit: 512 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    const b = req.body as { firstName?: unknown; lastName?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['firstName', 'lastName'])) return rejectBody(reply, 'body');
    const firstName = cleanName(b.firstName), lastName = cleanName(b.lastName);
    if (!firstName) return rejectBody(reply, 'firstName');
    if (!lastName) return rejectBody(reply, 'lastName');
    get()!.setPersonName(session.accountId, firstName, lastName, Math.floor(now() / 1000));
    return view(session.accountId);
  });

  app.post('/app/api/account/logout', { bodyLimit: 64 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req);
    if (session) get()!.revokeSession(session.token);
    reply.header('Set-Cookie', cookie('', 0));
    return { authenticated: false };
  });

  app.get('/app/api/account/consents', async (req, reply) => {
    if (!guard(req, reply, false)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    return { consents: get()!.consents(session.accountId), purposes: CONSENT_PURPOSES, consentVersion: CONSENT_VERSION };
  });

  app.post('/app/api/account/consents', { bodyLimit: 256 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    const b = req.body as { purpose?: unknown; granted?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['purpose', 'granted']) || typeof b.granted !== 'boolean' || !(CONSENT_PURPOSES as readonly unknown[]).includes(b.purpose)) return reply.code(400).send({ error: 'bad_request' });
    const state = get()!.setConsent(session.accountId, b.purpose as ConsentPurpose, b.granted, Math.floor(now() / 1000));
    return { purpose: b.purpose, ...state };
  });

  const prefsAllowed = (accountId: string) => get()!.consents(accountId).sync_preferences?.status === 'granted';

  app.get('/app/api/account/preferences', async (req, reply) => {
    if (!guard(req, reply, false)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    if (!prefsAllowed(session.accountId)) return reply.code(403).send({ error: 'consent_required', purpose: 'sync_preferences' });
    return get()!.getPreferences(session.accountId);
  });

  app.post('/app/api/account/preferences', { bodyLimit: 4096 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    if (!prefsAllowed(session.accountId)) return reply.code(403).send({ error: 'consent_required', purpose: 'sync_preferences' });
    const b = req.body as { expectedVersion?: unknown; values?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['expectedVersion', 'values']) || typeof b.expectedVersion !== 'number' || !Number.isInteger(b.expectedVersion) || b.expectedVersion < 0) return reply.code(400).send({ error: 'bad_request', field: 'expectedVersion' });
    const v = validatePreferences(b.values);
    if (!v.ok) return reply.code(400).send({ error: 'bad_request', field: v.field });
    const result = get()!.putPreferences(session.accountId, b.expectedVersion, v.value, Math.floor(now() / 1000));
    // With its own consent, the derived profile code follows the synced preferences.
    if (result.ok && profileAllowed(session.accountId)) get()!.putProfile(session.accountId, v.value, Math.floor(now() / 1000));
    return result.ok ? { version: result.version, values: v.value } : reply.code(409).send({ error: 'version_conflict', version: result.version });
  });

  // Profile code (D17). `describe` is stateless and works for guests: it only turns the stated preferences in the body into
  // the code and its meaning; nothing is stored or logged. The account endpoints store ONLY the code, and only with the
  // separate `profile_code` consent; revoking that consent deletes it.
  const profileAllowed = (accountId: string) => get()!.consents(accountId).profile_code?.status === 'granted';
  const profileView = (p: { code: string; codeVersion: number; updatedAt: number; name?: string } | null) =>
    ({ profile: p ? (PROFILE_TYPE_PATTERN.test(p.code) ? { ...p, positions: describeProfileType(p.code) } : { ...p, positions: describeProfileCode(p.code) }) : null });
  const QUESTIONS = questionnaire();

  // The questionnaire (texts and icons; the scoring stays here). Same for everyone, no state.
  app.get('/app/api/profile/questions', async (req, reply) => {
    if (!guard(req, reply, false)) return reply;
    return QUESTIONS;
  });

  app.post('/app/api/profile/describe', { bodyLimit: 4096 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const b = req.body as { values?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['values'])) return reply.code(400).send({ error: 'bad_request', field: 'body' });
    const v = validatePreferences(b.values);
    if (!v.ok) return reply.code(400).send({ error: 'bad_request', field: v.field });
    return encodeProfileType(v.value);
  });

  app.get('/app/api/account/profile', async (req, reply) => {
    if (!guard(req, reply, false)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    if (!profileAllowed(session.accountId)) return reply.code(403).send({ error: 'consent_required', purpose: 'profile_code' });
    return profileView(get()!.getProfile(session.accountId));
  });

  app.post('/app/api/account/profile', { bodyLimit: 4096 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    if (!profileAllowed(session.accountId)) return reply.code(403).send({ error: 'consent_required', purpose: 'profile_code' });
    const b = req.body as { values?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['values'])) return reply.code(400).send({ error: 'bad_request', field: 'body' });
    const v = validatePreferences(b.values);
    if (!v.ok) return reply.code(400).send({ error: 'bad_request', field: v.field });
    return profileView(get()!.putProfile(session.accountId, v.value, Math.floor(now() / 1000)));
  });

  app.post('/app/api/account/export', { bodyLimit: 64 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    return get()!.exportAll(session.accountId, Math.floor(now() / 1000));
  });

  app.post('/app/api/account/delete', { bodyLimit: 128 }, async (req, reply) => {
    if (!guard(req, reply, true)) return reply;
    const session = sessionOf(req); if (!session) return unauth(reply);
    const b = req.body as { confirm?: unknown } | null;
    if (!b || typeof b !== 'object' || !hasOnly(b, ['confirm']) || b.confirm !== 'DELETE') return reply.code(400).send({ error: 'bad_request', field: 'confirm' });
    get()!.deleteAccount(session.accountId);        // cascades to identities, sessions, consents and preferences
    reply.header('Set-Cookie', cookie('', 0));
    return { deleted: true };
  });
  return { get, sessionOf, guard, secure, trialsEnabled: !!opts.trialsEnabled };
}
