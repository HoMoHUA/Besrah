// Test balances and receipts never grant a production entitlement.
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export type Prices = Record<'monthly' | 'quarterly' | 'annual', number>;
type Offer = Prices & { original?: Prices };
const periods = { monthly: 1, quarterly: 3, annual: 12 };
export function sandboxPrices(env: NodeJS.ProcessEnv): Offer | undefined {
  if (env.NODE_ENV === 'production' || env.BESRAH_BILLING_SANDBOX !== '1') return;
  const prices = { monthly: Number(env.BESRAH_MONTHLY_TOMAN), quarterly: Number(env.BESRAH_QUARTERLY_TOMAN), annual: Number(env.BESRAH_ANNUAL_TOMAN) };
  if (Object.values(prices).every(n => Number.isSafeInteger(n) && n > 0 && n <= 100_000_000)) {
    const pct = Number(env.BESRAH_SANDBOX_DISCOUNT_PERCENT ?? 0);
    if (!Number.isInteger(pct) || pct < 0 || pct > 99) return;
    if (!pct) return prices;
    const sale = (value: number) => value - Math.floor(value * pct / 100);
    return { monthly: sale(prices.monthly), quarterly: sale(prices.quarterly), annual: sale(prices.annual), original: prices };
  }
}

export function addMonths(sec: number, months: number) {
  const d = new Date(sec * 1000), day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return d.getTime() / 1000;
}

type Row = { id: string; plan: keyof Prices | 'deposit'; channel: 'wallet' | 'test'; amount: number;
  delta: number; created: number; paid: number | null; starts: number | null; ends: number | null;
  refundId: string | null; refundedAt: number | null;
  status: 'pending' | 'paid' | 'cancelled' | 'expired' };
export function openBilling(db: DatabaseSync, tx: <T>(fn: () => T) => T) {
  db.exec(`CREATE TABLE IF NOT EXISTS sandbox_orders (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    plan TEXT NOT NULL, channel TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
    delta INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, paid INTEGER, starts INTEGER, ends INTEGER,
    status TEXT NOT NULL DEFAULT 'pending');
    CREATE TABLE IF NOT EXISTS sandbox_list_prices (
      order_id TEXT PRIMARY KEY REFERENCES sandbox_orders(id) ON DELETE CASCADE,
      list_price INTEGER NOT NULL CHECK(list_price>0));
    CREATE TABLE IF NOT EXISTS sandbox_refunds (
      id TEXT PRIMARY KEY, original TEXT UNIQUE NOT NULL REFERENCES sandbox_orders(id) ON DELETE CASCADE,
      refunded_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sandbox_history ON sandbox_orders(owner, created);
    CREATE UNIQUE INDEX IF NOT EXISTS sandbox_open ON sandbox_orders(owner) WHERE status='pending';`);
  const columns = '(SELECT list_price FROM sandbox_list_prices WHERE order_id=sandbox_orders.id) AS listPrice, id, plan, channel, amount, delta, created, paid, starts, ends, status, ' +
    '(SELECT id FROM sandbox_refunds WHERE original=sandbox_orders.id) AS refundId, ' +
    '(SELECT refunded_at FROM sandbox_refunds WHERE original=sandbox_orders.id) AS refundedAt';
  const receipts = (owner: string) => db.prepare('SELECT ' + columns + ' FROM sandbox_orders WHERE owner=? ORDER BY created DESC, rowid DESC').all(owner) as Row[];
  function summary(owner: string, now: number) {
    const totals = db.prepare("SELECT coalesce(sum(delta),0) balance, max(ends) ends FROM sandbox_orders WHERE owner=? AND status='paid' AND id NOT IN (SELECT original FROM sandbox_refunds)").get(owner) as { balance: number; ends: number | null };
    const next = db.prepare("SELECT min(starts) first FROM sandbox_orders WHERE owner=? AND status='paid' AND ends>? AND id NOT IN (SELECT original FROM sandbox_refunds)").get(owner, now) as { first: number | null };
    return { ...totals, active: next.first !== null && next.first <= now, nextStart: next.first };
  }
  function read(owner: string, now: number, prices: Offer, trialEnd = 0) {
    const rows: (Row & { previewStart?: number; previewEnd?: number; refundable?: boolean })[] = db.prepare('SELECT ' + columns + ' FROM sandbox_orders WHERE owner=? ORDER BY created DESC, rowid DESC LIMIT 25').all(owner) as Row[];
    const current = summary(owner, now);
    for (const row of rows) {
      if (row.status === 'pending' && row.created + 600 <= now) row.status = 'expired';
      if (row.status === 'pending' && row.plan !== 'deposit') {
        row.previewStart = Math.max(now, trialEnd, current.ends ?? 0);
        row.previewEnd = addMonths(row.previewStart, periods[row.plan]);
      }
      row.refundable = !row.refundId && row.status === 'paid' && row.starts !== null && row.starts > now && row.ends === current.ends;
    }
    return { mode: 'sandbox', currency: 'TOMAN', ...current,
      prices: { monthly: prices.monthly, quarterly: prices.quarterly, annual: prices.annual },
      original: prices.original, rows, serverTime: now };
  }
  function change(owner: string, now: number, prices: Offer, trialEnd: number, b: Record<string, unknown>) {
    return tx(() => {
      db.prepare("UPDATE sandbox_orders SET status='expired' WHERE owner=? AND status='pending' AND created<=?").run(owner, now - 600);
      const current = summary(owner, now);
      if (b.action === 'quote') {
        if (typeof b.plan !== 'string' || (b.channel !== 'wallet' && b.channel !== 'test')) return 'invalid';
        if (b.plan !== 'deposit' && !Object.hasOwn(periods, b.plan)) return 'invalid';
        if (b.plan === 'deposit' && b.channel !== 'test') return 'invalid';
        if (typeof b.amount !== 'number') return 'invalid';
        const amount = b.plan === 'deposit' ? b.amount : prices[b.plan as keyof Prices];
        if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100_000_000 || b.amount !== amount) return 'invalid';
        if (db.prepare("SELECT 1 FROM sandbox_orders WHERE owner=? AND status='pending'").get(owner)) return 'pending';
        const key = randomUUID();
        db.prepare('INSERT INTO sandbox_orders(id,owner,plan,channel,amount,created) VALUES(?,?,?,?,?,?)')
          .run(key, owner, b.plan, b.channel, amount, now);
        if (prices.original && b.plan !== 'deposit') {
          db.prepare('INSERT INTO sandbox_list_prices VALUES(?,?)').run(key, prices.original[b.plan as keyof Prices]);
        }
        return 'ok';
      }
      if (typeof b.id !== 'string' || (b.action !== 'confirm' && b.action !== 'cancel' && b.action !== 'refund')) return 'invalid';
      const row = db.prepare('SELECT ' + columns + ' FROM sandbox_orders WHERE owner=? AND id=?').get(owner, b.id) as Row | undefined;
      if (!row || (b.action !== 'cancel' && b.amount !== row.amount)) return 'invalid';
      if (row.refundId) return b.action === 'refund' ? 'ok' : 'closed';
      if (b.action === 'refund') {
        // Only unwind the last unstarted subscription. Never refund a top-up as credit.
        if (row.status !== 'paid' || !row.starts || row.starts <= now || row.ends !== current.ends) return 'closed';
        if (current.balance - row.delta > 100_000_000) return 'limit';
        if (db.prepare("SELECT 1 FROM sandbox_orders WHERE owner=? AND status='pending'").get(owner)) return 'pending';
        db.prepare('INSERT INTO sandbox_refunds(id,original,refunded_at) VALUES(?,?,?)').run(randomUUID(), row.id, now);
        return 'ok';
      }
      if (row.status !== 'pending') return row.status === 'paid' && b.action === 'confirm' ? 'ok' : 'closed';
      if (b.action === 'cancel') {
        db.prepare("UPDATE sandbox_orders SET status='cancelled' WHERE id=?").run(row.id);
        return 'ok';
      }
      const deposit = row.plan === 'deposit';
      if (row.plan !== 'deposit' && prices[row.plan] !== row.amount) return 'price_changed';
      const delta = deposit ? row.amount : row.channel === 'wallet' ? -row.amount : 0;
      if (current.balance + delta < 0) return 'insufficient';
      if (current.balance + delta > 100_000_000) return 'limit';
      const start = Math.max(now, trialEnd, current.ends ?? 0);
      const end = row.plan === 'deposit' ? null : addMonths(start, periods[row.plan]);
      db.prepare("UPDATE sandbox_orders SET status='paid',paid=?,delta=?,starts=?,ends=? WHERE id=? AND status='pending'")
        .run(now, delta, deposit ? null : start, end, row.id);
      return 'ok';
    });
  }
  return { read, change, receipts, summary };
}
