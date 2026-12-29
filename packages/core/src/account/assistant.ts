import type { DatabaseSync } from 'node:sqlite';
import type { Preferences } from './store.js';
import { addMonths } from './billing.js';

export const TARIFF = { monthly: 79000, quarterly: 199000, annual: 699000 } as const;
export type Term = keyof typeof TARIFF;
export type AssistantPrefs = Pick<Preferences, 'foodBudgetToman' | 'foodPreferredVerticals' | 'shopPriority' | 'shopBudgetToman' | 'transitPriority'>;
export interface Memory { revision: number; enabled: boolean; updatedAt: number | null; values: AssistantPrefs }
type Grant = { starts: number; ends: number; term: Term; revoked: number | null };
export function assistantAccount(db: DatabaseSync, tx: <T>(fn: () => T) => T) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS assistant_model_budget (
      slot INTEGER PRIMARY KEY CHECK(slot=1), utc_day INTEGER NOT NULL,
      calls INTEGER NOT NULL CHECK(calls>=0), reserved INTEGER NOT NULL CHECK(reserved>=0));
    CREATE TABLE IF NOT EXISTS assistant_memory (
      owner TEXT PRIMARY KEY REFERENCES account(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, enabled INTEGER NOT NULL, updated INTEGER NOT NULL, prefs TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS membership_period (
      reference TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
      term TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL, revoked INTEGER,
      CHECK(ends>starts));
    CREATE INDEX IF NOT EXISTS membership_owner ON membership_period(owner, ends);
  `);
  function read(id: string): Memory {
    const row = db.prepare('SELECT * FROM assistant_memory WHERE owner=?').get(id);
    return row ? { revision: Number(row.revision), enabled: !!row.enabled, updatedAt: Number(row.updated),
      values: row.enabled ? JSON.parse(String(row.prefs)) : {} } : { revision: 0, enabled: false, updatedAt: null, values: {} };
  }
  function save(id: string, revision: number, values: AssistantPrefs | null, now: number) {
    return tx(() => {
      if (revision !== read(id).revision) return null;
      // Preserve the revision on revoke so an offline client cannot restore a previous grant.
      db.prepare('INSERT OR REPLACE INTO assistant_memory VALUES (?,?,?,?,?)')
        .run(id, revision + 1, Number(values !== null), now, JSON.stringify(values ?? {}));
      return read(id);
    });
  }
  function periods(id: string) {
    return db.prepare('SELECT starts,ends,term,revoked FROM membership_period WHERE owner=? ORDER BY starts').all(id) as Grant[];
  }
  // Internal entitlement boundary only. Never called by a browser, redirect or sandbox payment.
  function grant(id: string, reference: string, term: Term, now: number, trialEnd = 0) {
    if (!Object.hasOwn(TARIFF, term) || !reference.trim() || !Number.isSafeInteger(now) || !Number.isSafeInteger(trialEnd)) throw Error('invalid_grant');
    return tx(() => {
      const prior = db.prepare('SELECT * FROM membership_period WHERE reference=?').get(reference);
      if (prior) {
        if (prior.owner !== id || prior.term !== term) throw Error('reference_conflict');
        return { starts: Number(prior.starts), ends: Number(prior.ends), replay: true };
      }
      const last = db.prepare('SELECT max(ends) AS until FROM membership_period WHERE owner=? AND revoked IS NULL').get(id);
      const starts = Math.max(now, trialEnd, Number(last?.until ?? 0));
      const ends = addMonths(starts, { monthly: 1, quarterly: 3, annual: 12 }[term]);
      db.prepare('INSERT INTO membership_period VALUES (?,?,?,?,?,NULL)').run(reference, id, term, starts, ends);
      return { starts, ends, replay: false };
    });
  }
  // The aggregate survives restarts and is shared by processes using this database.
  // Reserve before I/O, including attempts that fail. Do not reopen an earlier UTC day after clock rollback.
  function modelBudget(day: number) {
    const row = db.prepare('SELECT utc_day,calls,reserved FROM assistant_model_budget WHERE slot=1').get();
    return row && Number(row.utc_day) >= day
      ? {dayUTC:Number(row.utc_day),calls:Number(row.calls),reservedToman:Number(row.reserved)}
      : {dayUTC:day,calls:0,reservedToman:0};
  }
  function reserveModel(day: number, maxCalls: number, cost: number, limit: number) {
    if (![day,maxCalls,cost,limit].every(Number.isSafeInteger) || day<0 || cost<=0) return false;
    return tx(() => {
      const current = modelBudget(day);
      if (current.dayUTC!==day || current.calls>=maxCalls || current.reservedToman>limit-cost) return false;
      db.prepare('INSERT OR REPLACE INTO assistant_model_budget VALUES (1,?,?,?)')
        .run(day,current.calls+1,current.reservedToman+cost);
      return true;
    });
  }
  return { read, save, grant, periods, modelBudget, reserveModel,
    active: (id: string, now: number) => !!db.prepare('SELECT 1 FROM membership_period WHERE owner=? AND starts<=? AND ends>? AND revoked IS NULL').get(id,now,now),
    revoke: (id: string, reference: string, now: number) => db.prepare('UPDATE membership_period SET revoked=? WHERE owner=? AND reference=? AND revoked IS NULL').run(now,id,reference).changes,
  };
}
