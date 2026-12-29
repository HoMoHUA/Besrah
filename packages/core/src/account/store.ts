import { assistantAccount } from './assistant.js';
import { openBilling } from './billing.js';
// Phone accounts store the number as an identity and names in person. A password does not verify phone ownership.
// Besrah session tokens are stored as hashes.
// Schema 2 (2026-11-19) adds `profile` (only the derived profile code, see profile/code.ts); it is created on open, additively.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { FOOD_VERTICALS, type FoodVertical } from '../food/verticals.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PROFILE_CODE_PATTERN, SHOP_PRIORITIES, type ShopPriority } from '../profile/code.js';
import { encodeProfileType, nameOfStoredType, PROFILE_TYPE_STORED, PROFILE_TYPE_VERSION, storedFormOf, validAnswers, type ProfileAnswers } from '../profile/type.js';

// `profile_code` (D17): store only the derived 4-character profile code on the server, not the preferences it came from.
export const CONSENT_PURPOSES = ['sync_preferences', 'saved_places', 'history', 'notifications', 'profile_code'] as const;
export type ConsentPurpose = typeof CONSENT_PURPOSES[number];
export const CONSENT_VERSION = 1;
export const SESSION_TTL_SEC = 14 * 86400;
export const MAX_SESSIONS = 8;

export interface Preferences { transitMaxWalkMin?: number; transitPriority?: 'time' | 'walk' | 'cost' | 'balanced'; foodBudgetToman?: number; shopBudgetToman?: number; foodPreferredVerticals?: FoodVertical[]; shopPriority?: ShopPriority;
  /** Answers to the type questionnaire (profile/type.ts): question id -> option id, only what the person chose. */
  profileAnswers?: ProfileAnswers }
export const PREFERENCE_KEYS = ['transitMaxWalkMin', 'transitPriority', 'foodBudgetToman', 'shopBudgetToman', 'foodPreferredVerticals', 'shopPriority', 'profileAnswers'] as const;

/** Strict, whitelisted validation. Unknown keys and out-of-range values are rejected, never clamped silently. */
export function validatePreferences(input: unknown): { ok: true; value: Preferences } | { ok: false; field: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, field: 'values' };
  const v = input as Record<string, unknown>, out: Preferences = {};
  for (const key of Object.keys(v)) if (!(PREFERENCE_KEYS as readonly string[]).includes(key)) return { ok: false, field: key };
  const int = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
  if (v.transitMaxWalkMin !== undefined) { if (!int(v.transitMaxWalkMin, 3, 40)) return { ok: false, field: 'transitMaxWalkMin' }; out.transitMaxWalkMin = v.transitMaxWalkMin as number; }
  if (v.transitPriority !== undefined) { if (v.transitPriority !== 'time' && v.transitPriority !== 'walk' && v.transitPriority !== 'cost' && v.transitPriority !== 'balanced') return { ok: false, field: 'transitPriority' }; out.transitPriority = v.transitPriority; }
  if (v.foodBudgetToman !== undefined) { if (!int(v.foodBudgetToman, 20_000, 5_000_000)) return { ok: false, field: 'foodBudgetToman' }; out.foodBudgetToman = v.foodBudgetToman as number; }
  if (v.shopBudgetToman !== undefined) { if (!int(v.shopBudgetToman, 50_000, 1_000_000_000)) return { ok: false, field: 'shopBudgetToman' }; out.shopBudgetToman = v.shopBudgetToman as number; }
  // Only categories explicitly chosen by the user may be stored or synced.
  // No order history, merchant identity or location is inferred or persisted.
  if (v.foodPreferredVerticals !== undefined) {
    const a = v.foodPreferredVerticals;
    if (!Array.isArray(a) || a.length > 4 || new Set(a).size !== a.length ||
        a.some(x => typeof x !== 'string' || !FOOD_VERTICALS.includes(x as FoodVertical)))
      return { ok: false, field: 'foodPreferredVerticals' };
    out.foodPreferredVerticals = [...a] as FoodVertical[];
  }
  if (v.shopPriority !== undefined) { if (!(SHOP_PRIORITIES as readonly unknown[]).includes(v.shopPriority)) return { ok: false, field: 'shopPriority' }; out.shopPriority = v.shopPriority as ShopPriority; }
  if (v.profileAnswers !== undefined) {
    const a = validAnswers(v.profileAnswers);
    if (!a) return { ok: false, field: 'profileAnswers' };
    if (Object.keys(a).length) out.profileAnswers = a;
  }
  return { ok: true, value: out };
}

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface Person { firstName: string; lastName: string; phone: string | null; phoneVerified: boolean; hasPassword: boolean }
/** 5 wrong passwords within 15 minutes lock that number for 15 minutes. */
export const THROTTLE_MAX_FAILS = 5, THROTTLE_WINDOW_SEC = 900, THROTTLE_LOCK_SEC = 900;

export interface ConsentState { status: 'granted' | 'revoked'; version: number; updatedAt: number }
/** v2 codes carry the type's two-word name (derived from the stored code; see profile/type.ts). */
export interface StoredProfile { code: string; codeVersion: number; updatedAt: number; name?: string }
export type Trial = { status: 'eligible' | 'unverified' } | { status: 'trialing' | 'expired'; startedAt: number; endsAt: number };

export interface AccountStore {
  assistant: ReturnType<typeof assistantAccount>;
  billing: ReturnType<typeof openBilling>;
  sessions(id: string, token: string, now: number): { issued: number; expires: number; current: boolean; handle?: string }[];
  revokeDevice(id: string, token: string, handle: string): void;
  revokeOthers(id: string, token: string): void;
  reserveOtp(accountId: string, digest: string, now: number): boolean;
  cancelOtp(accountId: string, digest: string): void;
  consumeReset(id: string, digest: string, now: number): boolean;
  replacePassword(id: string, expected: string, next: string, now: number): boolean;
  verifyOtp(accountId: string, digest: string, now: number): boolean;
  trial(accountId: string, nowSec: number): Trial;
  startTrial(accountId: string, nowSec: number): Trial;
  loginTelegram(telegramId: string, nowSec: number): { accountId: string; created: boolean };
  createSession(accountId: string, nowSec: number): { token: string; expiresAt: number };
  getSession(token: string, nowSec: number): { accountId: string } | null;
  revokeSession(token: string): void;
  revokeAllSessions(accountId: string): void;
  consents(accountId: string): Partial<Record<ConsentPurpose, ConsentState>>;
  setConsent(accountId: string, purpose: ConsentPurpose, granted: boolean, nowSec: number): ConsentState;
  getPreferences(accountId: string): { version: number; values: Preferences };
  putPreferences(accountId: string, expectedVersion: number, values: Preferences, nowSec: number): { ok: true; version: number } | { ok: false; reason: 'version_conflict'; version: number };
  clearPreferences(accountId: string): void;
  getProfile(accountId: string): StoredProfile | null;
  /** Derives the code from the given (already validated) preferences and stores only the code. */
  putProfile(accountId: string, values: Preferences, nowSec: number): StoredProfile;
  clearProfile(accountId: string): void;
  /** The account that signed up with this stored `09…` number, if any. */
  findPhoneAccount(phone: string): string | null;
  /** One transaction: account + `phone` identity + password hash + name. `phone_taken` when the number already has an account. */
  registerPhoneAccount(input: { phone: string; passwordHash: string; firstName: string; lastName: string }, nowSec: number): { ok: true; accountId: string } | { ok: false; reason: 'phone_taken' };
  getPasswordHash(accountId: string): string | null;
  setPasswordHash(accountId: string, hash: string, nowSec: number): void;
  /** Sign-in methods of the account, e.g. ['phone'], ['telegram'], ['telegram', 'phone']. */
  methods(accountId: string): string[];
  getPerson(accountId: string): Person | null;
  setPersonName(accountId: string, firstName: string, lastName: string, nowSec: number): void;
  /** Failed-attempt lockout: `key` is a hash, never the number itself. */
  throttleCheck(key: string, nowSec: number): { locked: boolean; retryAfterSec: number };
  throttleFail(key: string, nowSec: number): void;
  throttleClear(key: string): void;
  exportAll(accountId: string, nowSec: number): unknown;
  deleteAccount(accountId: string): void;
  close(): void;
}

export function openAccountStore(path: string): AccountStore {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account(id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS identity(provider TEXT NOT NULL, subject TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE, linked_at INTEGER NOT NULL, PRIMARY KEY(provider, subject));
    CREATE TABLE IF NOT EXISTS session(token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS session_account ON session(account_id);
    CREATE TABLE IF NOT EXISTS consent(account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE, purpose TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(account_id, purpose));
    CREATE TABLE IF NOT EXISTS pref(account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE, version INTEGER NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS profile(account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE, code TEXT NOT NULL, code_version INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS credential(account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE, password_hash TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS person(account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE, first_name TEXT NOT NULL, last_name TEXT NOT NULL, phone_verified INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS phone_otp(account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
      digest TEXT, sent_at INTEGER NOT NULL, attempts INTEGER NOT NULL, window_start INTEGER NOT NULL, sends INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS trials(account_id TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE, started_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_throttle(key TEXT PRIMARY KEY, fails INTEGER NOT NULL, window_start INTEGER NOT NULL, locked_until INTEGER NOT NULL);
    INSERT INTO meta(k, v) VALUES('schema', '3') ON CONFLICT(k) DO UPDATE SET v = '3' WHERE CAST(v AS INTEGER) < 3;`);
  const q = {
    trial: db.prepare('SELECT started_at AS startedAt FROM trials WHERE account_id = ?'),
    startTrial: db.prepare('INSERT INTO trials(account_id, started_at) VALUES (?, ?) ON CONFLICT(account_id) DO NOTHING'),
    findIdentity: db.prepare('SELECT account_id AS accountId FROM identity WHERE provider = ? AND subject = ?'),
    insertAccount: db.prepare('INSERT INTO account(id, created_at) VALUES(?, ?)'),
    insertIdentity: db.prepare('INSERT INTO identity(provider, subject, account_id, linked_at) VALUES(?, ?, ?, ?)'),
    insertSession: db.prepare('INSERT INTO session(token_hash, account_id, issued_at, expires_at) VALUES(?, ?, ?, ?)'),
    sessionCount: db.prepare('SELECT COUNT(*) AS n FROM session WHERE account_id = ?'),
    dropOldest: db.prepare('DELETE FROM session WHERE token_hash IN (SELECT token_hash FROM session WHERE account_id = ? ORDER BY issued_at ASC LIMIT ?)'),
    getSession: db.prepare('SELECT account_id AS accountId, expires_at AS expiresAt FROM session WHERE token_hash = ?'),
    delSession: db.prepare('DELETE FROM session WHERE token_hash = ?'),
    delSessions: db.prepare('DELETE FROM session WHERE account_id = ?'),
    purgeExpired: db.prepare('DELETE FROM session WHERE expires_at <= ?'),
    consents: db.prepare('SELECT purpose, status, version, updated_at AS updatedAt FROM consent WHERE account_id = ?'),
    upsertConsent: db.prepare('INSERT INTO consent(account_id, purpose, status, version, updated_at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(account_id, purpose) DO UPDATE SET status = excluded.status, version = excluded.version, updated_at = excluded.updated_at'),
    getPref: db.prepare('SELECT version, json FROM pref WHERE account_id = ?'),
    upsertPref: db.prepare('INSERT INTO pref(account_id, version, json, updated_at) VALUES(?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET version = excluded.version, json = excluded.json, updated_at = excluded.updated_at'),
    delPref: db.prepare('DELETE FROM pref WHERE account_id = ?'),
    getProfile: db.prepare('SELECT code, code_version AS codeVersion, updated_at AS updatedAt FROM profile WHERE account_id = ?'),
    upsertProfile: db.prepare('INSERT INTO profile(account_id, code, code_version, updated_at) VALUES(?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET code = excluded.code, code_version = excluded.code_version, updated_at = excluded.updated_at'),
    delProfile: db.prepare('DELETE FROM profile WHERE account_id = ?'),
    findPhone: db.prepare("SELECT account_id AS accountId FROM identity WHERE provider = 'phone' AND subject = ?"),
    insertCredential: db.prepare('INSERT INTO credential(account_id, password_hash, updated_at) VALUES(?, ?, ?)'),
    insertPerson: db.prepare('INSERT INTO person(account_id, first_name, last_name, phone_verified, updated_at) VALUES(?, ?, ?, 0, ?)'),
    getPassword: db.prepare('SELECT password_hash AS hash FROM credential WHERE account_id = ?'),
    setPassword: db.prepare('INSERT INTO credential(account_id, password_hash, updated_at) VALUES(?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at'),
    getPerson: db.prepare("SELECT p.first_name AS firstName, p.last_name AS lastName, p.phone_verified AS verified, (SELECT subject FROM identity WHERE account_id = p.account_id AND provider = 'phone') AS phone, EXISTS(SELECT 1 FROM credential WHERE account_id = p.account_id) AS hasPassword FROM person p WHERE p.account_id = ?"),
    upsertPerson: db.prepare('INSERT INTO person(account_id, first_name, last_name, phone_verified, updated_at) VALUES(?, ?, ?, 0, ?) ON CONFLICT(account_id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, updated_at = excluded.updated_at'),
    getThrottle: db.prepare('SELECT fails, window_start AS windowStart, locked_until AS lockedUntil FROM auth_throttle WHERE key = ?'),
    putThrottle: db.prepare('INSERT INTO auth_throttle(key, fails, window_start, locked_until) VALUES(?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET fails = excluded.fails, window_start = excluded.window_start, locked_until = excluded.locked_until'),
    delThrottle: db.prepare('DELETE FROM auth_throttle WHERE key = ?'),
    purgeThrottle: db.prepare('DELETE FROM auth_throttle WHERE window_start + ? <= ? AND locked_until <= ?'),
    account: db.prepare('SELECT created_at AS createdAt FROM account WHERE id = ?'),
    identities: db.prepare('SELECT provider, linked_at AS linkedAt FROM identity WHERE account_id = ?'),
    delAccount: db.prepare('DELETE FROM account WHERE id = ?'),
  };
  const tx = <T>(fn: () => T): T => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

  function consume(id: string, digest: string, now: number) {
      const match = db.prepare('UPDATE phone_otp SET digest = NULL WHERE account_id = ? AND digest = ? AND attempts < 5 AND sent_at > ?')
        .run(id, digest, now - 120);
      if (!match.changes) {
        db.prepare('UPDATE phone_otp SET attempts = attempts + 1, digest = CASE WHEN attempts >= 4 OR sent_at <= ? THEN NULL ELSE digest END WHERE account_id = ? AND digest IS NOT NULL').run(now - 120, id);
        return false;
      }
      return true;
  }
  const store: AccountStore = {
    billing: openBilling(db, tx),
    assistant: assistantAccount(db, tx),
    sessions(id, token, now) {
      return db.prepare('SELECT issued_at issued, expires_at expires, token_hash, token_hash = ? AS mine FROM session WHERE account_id=? AND expires_at>? ORDER BY mine DESC, issued DESC')
        .all(hashToken(token), id, now).map(r => ({ issued: Number(r.issued), expires: Number(r.expires), current: Boolean(r.mine),
          ...(r.mine ? {} : { handle: hashToken('device:' + String(r.token_hash)) }) }));
    },
    revokeDevice(id, token, handle) {
      const rows = db.prepare('SELECT token_hash FROM session WHERE account_id=? AND token_hash<>?').all(id, hashToken(token));
      for (const row of rows) {
        const hash = String(row.token_hash);
        if (hashToken('device:' + hash) === handle) q.delSession.run(hash);
      }
    },
    revokeOthers(id, token) {
      db.prepare('DELETE FROM session WHERE account_id=? AND token_hash<>?').run(id, hashToken(token));
    },
    reserveOtp: (id, digest, now) => tx(() => {
      db.prepare('DELETE FROM phone_otp WHERE window_start <= ? AND sent_at <= ?').run(now - 3600, now - 120);
      db.prepare('UPDATE phone_otp SET digest = NULL WHERE sent_at <= ? AND digest IS NOT NULL').run(now - 120);
      const old = db.prepare('SELECT sent_at, window_start, sends FROM phone_otp WHERE account_id = ?').get(id) as
        { sent_at: number; window_start: number; sends: number } | undefined;
      if (old && (old.sent_at + 60 > now || (old.window_start + 3600 > now && old.sends >= 5))) return false;
      const same = old && old.window_start + 3600 > now;
      db.prepare('INSERT OR REPLACE INTO phone_otp VALUES (?, ?, ?, 0, ?, ?)').run(id, digest, now,
        same ? old.window_start : now, same ? old.sends + 1 : 1);
      return true;
    }),
    cancelOtp(id, digest) {
      db.prepare('UPDATE phone_otp SET digest = NULL WHERE account_id = ? AND digest = ?').run(id, digest);
    },
    replacePassword: (id, expected, next, now) => tx(() => {
      if (store.getPasswordHash(id) !== expected) return false;
      q.setPassword.run(id, next, now);
      db.prepare('UPDATE phone_otp SET digest = NULL WHERE account_id = ?').run(id);
      q.delSessions.run(id);
      return true;
    }),
    consumeReset: (id, digest, now) => tx(() => {
      if (!store.getPerson(id)?.phoneVerified) return false;
      return consume(id, digest, now);
    }),
    verifyOtp: (id, digest, now) => tx(() => {
      if (store.getPerson(id)?.phoneVerified || !consume(id, digest, now)) return false;
      return Boolean(db.prepare('UPDATE person SET phone_verified = 1, updated_at = ? WHERE account_id = ? AND phone_verified = 0').run(now, id).changes);
    }),
    trial(accountId, nowSec) {
      const person = store.getPerson(accountId);
      if (!person?.phoneVerified || !person.phone) return { status: 'unverified' };
      const row = q.trial.get(accountId) as { startedAt: number } | undefined;
      if (!row) return { status: 'eligible' };
      const endsAt = row.startedAt + 7 * 86400;
      return { status: nowSec < endsAt ? 'trialing' : 'expired', startedAt: row.startedAt, endsAt };
    },
    startTrial: (accountId, nowSec) => tx(() => {
      if (store.trial(accountId, nowSec).status === 'eligible') q.startTrial.run(accountId, nowSec);
      return store.trial(accountId, nowSec);
    }),
    loginTelegram: (telegramId, nowSec) => tx(() => {
      const found = q.findIdentity.get('telegram', telegramId) as { accountId: string } | undefined;
      if (found) return { accountId: found.accountId, created: false };
      const accountId = randomUUID();
      q.insertAccount.run(accountId, nowSec); q.insertIdentity.run('telegram', telegramId, accountId, nowSec);
      return { accountId, created: true };
    }),
    createSession: (accountId, nowSec) => tx(() => {
      q.purgeExpired.run(nowSec);
      const token = randomBytes(32).toString('base64url'), expiresAt = nowSec + SESSION_TTL_SEC;
      const n = (q.sessionCount.get(accountId) as { n: number }).n;
      if (n >= MAX_SESSIONS) q.dropOldest.run(accountId, n - MAX_SESSIONS + 1);
      q.insertSession.run(hashToken(token), accountId, nowSec, expiresAt);
      return { token, expiresAt };
    }),
    getSession(token, nowSec) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
      const row = q.getSession.get(hashToken(token)) as { accountId: string; expiresAt: number } | undefined;
      if (!row) return null;
      if (row.expiresAt <= nowSec) { q.delSession.run(hashToken(token)); return null; }
      return { accountId: row.accountId };
    },
    revokeSession: token => { q.delSession.run(hashToken(token)); },
    revokeAllSessions: accountId => { q.delSessions.run(accountId); },
    consents(accountId) {
      const out: Partial<Record<ConsentPurpose, ConsentState>> = {};
      for (const r of q.consents.all(accountId) as Array<{ purpose: ConsentPurpose; status: 'granted' | 'revoked'; version: number; updatedAt: number }>) out[r.purpose] = { status: r.status, version: r.version, updatedAt: r.updatedAt };
      return out;
    },
    setConsent(accountId, purpose, granted, nowSec) {
      return tx(() => {
        q.upsertConsent.run(accountId, purpose, granted ? 'granted' : 'revoked', CONSENT_VERSION, nowSec);
        // Revoking sync deletes what sync stored: the consent is the only reason that data exists.
        if (!granted && purpose === 'sync_preferences') q.delPref.run(accountId);
        if (!granted && purpose === 'profile_code') q.delProfile.run(accountId);
        return { status: granted ? 'granted' : 'revoked', version: CONSENT_VERSION, updatedAt: nowSec } as ConsentState;
      });
    },
    getPreferences(accountId) {
      const row = q.getPref.get(accountId) as { version: number; json: string } | undefined;
      return row ? { version: row.version, values: JSON.parse(row.json) as Preferences } : { version: 0, values: {} };
    },
    putPreferences: (accountId, expectedVersion, values, nowSec) => tx(() => {
      const row = q.getPref.get(accountId) as { version: number } | undefined, current = row?.version ?? 0;
      if (current !== expectedVersion) return { ok: false as const, reason: 'version_conflict' as const, version: current };
      q.upsertPref.run(accountId, current + 1, JSON.stringify(values), nowSec);
      return { ok: true as const, version: current + 1 };
    }),
    clearPreferences: accountId => { q.delPref.run(accountId); },
    getProfile(accountId) {
      const row = q.getProfile.get(accountId) as StoredProfile | undefined;
      if (row && PROFILE_TYPE_STORED.test(row.code)) return { code: row.code.slice(0, 6), name: nameOfStoredType(row.code), codeVersion: row.codeVersion, updatedAt: row.updatedAt };
      return row && PROFILE_CODE_PATTERN.test(row.code) ? { code: row.code, codeVersion: row.codeVersion, updatedAt: row.updatedAt } : null;
    },
    putProfile(accountId, values, nowSec) {
      const t = encodeProfileType(values), stored = storedFormOf(t);
      q.upsertProfile.run(accountId, stored, PROFILE_TYPE_VERSION, nowSec);
      return { code: t.code, name: nameOfStoredType(stored), codeVersion: PROFILE_TYPE_VERSION, updatedAt: nowSec };
    },
    clearProfile: accountId => { q.delProfile.run(accountId); },
    exportAll(accountId, nowSec) {
      const account = q.account.get(accountId) as { createdAt: number } | undefined;
      const person = store.getPerson(accountId);
      const orders = store.billing.receipts(accountId);
      const memory = store.assistant.read(accountId), membership = store.assistant.periods(accountId);
      return { ...(memory.revision ? { assistantMemory: memory } : {}), ...(membership.length ? { membership } : {}), ...(orders.length ? { sandboxOrders: orders } : {}), schemaVersion: 2, exportedAt: nowSec, account: account ? { createdAt: account.createdAt } : null,
        person, ...(q.trial.get(accountId) ? { trial: q.trial.get(accountId) } : {}), identities: q.identities.all(accountId), consents: store.consents(accountId), preferences: store.getPreferences(accountId), profile: store.getProfile(accountId) };
    },
    findPhoneAccount(phone) { return (q.findPhone.get(phone) as { accountId: string } | undefined)?.accountId ?? null; },
    registerPhoneAccount: (input, nowSec) => tx(() => {
      if (q.findPhone.get(input.phone)) return { ok: false as const, reason: 'phone_taken' as const };
      const accountId = randomUUID();
      q.insertAccount.run(accountId, nowSec); q.insertIdentity.run('phone', input.phone, accountId, nowSec);
      q.insertCredential.run(accountId, input.passwordHash, nowSec); q.insertPerson.run(accountId, input.firstName, input.lastName, nowSec);
      return { ok: true as const, accountId };
    }),
    getPasswordHash: accountId => (q.getPassword.get(accountId) as { hash: string } | undefined)?.hash ?? null,
    setPasswordHash(accountId, hash, nowSec) { q.setPassword.run(accountId, hash, nowSec); },
    methods: accountId => (q.identities.all(accountId) as Array<{ provider: string }>).map(r => r.provider).sort(),
    getPerson(accountId) {
      const r = q.getPerson.get(accountId) as { firstName: string; lastName: string; verified: number; phone: string | null; hasPassword: number } | undefined;
      return r ? { firstName: r.firstName, lastName: r.lastName, phone: r.phone, phoneVerified: r.verified === 1, hasPassword: r.hasPassword === 1 } : null;
    },
    setPersonName(accountId, firstName, lastName, nowSec) { q.upsertPerson.run(accountId, firstName, lastName, nowSec); },
    throttleCheck(key, nowSec) {
      const row = q.getThrottle.get(key) as { lockedUntil: number } | undefined;
      return row && row.lockedUntil > nowSec ? { locked: true, retryAfterSec: row.lockedUntil - nowSec } : { locked: false, retryAfterSec: 0 };
    },
    throttleFail: (key, nowSec) => tx(() => {
      q.purgeThrottle.run(THROTTLE_WINDOW_SEC, nowSec, nowSec);
      const row = q.getThrottle.get(key) as { fails: number; windowStart: number } | undefined;
      const fresh = !row || row.windowStart + THROTTLE_WINDOW_SEC <= nowSec, fails = fresh ? 1 : row.fails + 1;
      q.putThrottle.run(key, fails, fresh ? nowSec : row.windowStart, fails >= THROTTLE_MAX_FAILS ? nowSec + THROTTLE_LOCK_SEC : 0);
    }),
    throttleClear(key) { q.delThrottle.run(key); },
    deleteAccount: accountId => { q.delAccount.run(accountId); },
    close: () => { db.close(); },
  };
  return store;
}
