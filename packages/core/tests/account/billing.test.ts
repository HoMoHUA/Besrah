import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { registerAccount } from '../../src/account/routes.js';
import { openAccountStore } from '../../src/account/store.js';
import { addMonths, sandboxPrices } from '../../src/account/billing.js';
const prices = { monthly: 100, quarterly: 250, annual: 900 };

it('clamps month ends and never enables a test balance in production', () => {
  expect(addMonths(Date.UTC(2028, 0, 31) / 1000, 1)).toBe(Date.UTC(2028, 1, 29) / 1000);
  const env = { BESRAH_BILLING_SANDBOX: '1', BESRAH_MONTHLY_TOMAN: '100', BESRAH_QUARTERLY_TOMAN: '250', BESRAH_ANNUAL_TOMAN: '900' };
  expect(sandboxPrices(env)).toEqual(prices);
  expect(sandboxPrices({ ...env, NODE_ENV: 'production' })).toBeUndefined();
  expect(sandboxPrices({ ...env, BESRAH_ANNUAL_TOMAN: '-1' })).toBeUndefined();
});

it('isolates balances, extends after trial, handles retries, expiry and device revocation', async () => {
  const app = Fastify(), s = openAccountStore(':memory:');
  let sec = 1800000000;
  registerAccount(app, { store: s, now: () => sec * 1000, sandbox: prices, trialsEnabled: true });
  function account(phone: string) {
    const r = s.registerPhoneAccount({ firstName: 'a', lastName: 'b', phone, passwordHash: 'test' }, sec);
    if (!r.ok) throw Error('fixture');
    return r.accountId;
  }
  const cookie = (id: string) => 'bsr_session=' + s.createSession(id, sec).token;
  const id = account('09120000000'), other = account('09120000001');
  const first = cookie(id), second = cookie(id), third = cookie(other);
  const post = (payload: Record<string, unknown>, who = first, path = 'sandbox/orders') =>
    app.inject({ method: 'POST', url: '/app/api/account/' + path, headers: { cookie: who }, payload });
  const monthly = { action: 'quote', plan: 'monthly', amount: 100, channel: 'wallet' };
  const topup = { ...monthly, channel: 'test', plan: 'deposit' };
  const approve = (ref: string) => ({ action: 'confirm', id: ref, amount: 100 });
  try {
    expect((await post(topup, '')).statusCode).toBe(401);
    expect((await post(topup)).statusCode).toBe(403);
    for (const owner of [id, other]) { s.reserveOtp(owner, 'test', sec); s.verifyOtp(owner, 'test', sec); }
    expect((await post({ ...monthly, amount: 1 })).statusCode).toBe(400);
    const ref = (await post(topup)).json().billing.rows[0].id;
    expect((await post(topup)).statusCode).toBe(409);
    expect((await post(approve(ref), third)).statusCode).toBe(400);
    expect((await post({ ...approve(ref), amount: 200 })).statusCode).toBe(400);
    await Promise.all([post(approve(ref)), post(approve(ref), second)]);
    expect(s.billing.summary(id, sec).balance).toBe(100);
    expect(s.billing.summary(other, sec).balance).toBe(0);
    s.startTrial(id, sec);
    const order = (await post(monthly)).json().billing.rows[0].id;
    const settled = (await post(approve(order))).json().billing;
    expect(settled.balance).toBe(0);
    expect(settled.nextStart).toBe(sec + 604800);
    expect(settled.active).toBe(false);
    const renewal = (await post({ ...monthly, channel: 'test' })).json().billing.rows[0].id;
    const end = (await post(approve(renewal))).json().billing.ends;
    expect(end).toBe(addMonths(settled.ends, 1));
    expect(s.billing.summary(id, end - 1).active).toBe(true);
    expect(s.billing.summary(id, end).active).toBe(false);
    const empty = (await post(monthly)).json().billing.rows[0].id;
    expect((await post(approve(empty))).json().error).toBe('insufficient');
    expect((await post({ action: 'cancel', id: empty })).statusCode).toBe(200);
    const stale = (await post(topup)).json().billing.rows[0].id;
    sec += 600;
    expect((await post(approve(stale))).statusCode).toBe(409);
    const sessions = (await post({ confirm: true }, first, 'sessions/revoke-others')).json().sessions;
    expect(sessions).toEqual([{ current: true, issued: sec - 600, expires: expect.any(Number) }]);
    expect((await post(topup, second)).statusCode).toBe(401);
    expect((await post(topup, third)).statusCode).toBe(200);
    s.deleteAccount(id);
    expect(s.billing.receipts(id)).toEqual([]);
  } finally { await app.close(); }
});
