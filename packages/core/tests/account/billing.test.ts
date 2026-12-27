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
    expect((await post({ ...approve(ref), amount: 1 })).statusCode).toBe(400);
    expect(s.billing.summary(id, sec).balance).toBe(100);
    expect(s.billing.summary(other, sec).balance).toBe(0);
    s.startTrial(id, sec);
    const order = (await post(monthly)).json().billing.rows[0].id;
    const preview = s.billing.read(id, sec, prices, sec + 604800).rows[0];
    expect(preview.previewStart).toBe(sec + 604800);
    const settled = (await post(approve(order))).json().billing;
    expect(settled.ends).toBe(preview.previewEnd);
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
    const refund = (key: string) => ({ ...approve(key), action: 'refund' });
    expect((await post(refund(order))).statusCode).toBe(409);
    expect((await post(refund(renewal), third)).statusCode).toBe(400);
    expect((await post(refund(renewal))).statusCode).toBe(200);
    expect(s.billing.summary(id, sec)).toMatchObject({ balance: 0, ends: settled.ends });
    await Promise.all([post(refund(order)), post(refund(order), second)]);
    expect((await post(approve(order))).statusCode).toBe(409);
    expect((await post(refund(ref))).statusCode).toBe(409);
    expect(s.billing.summary(id, sec)).toMatchObject({ balance: 100, ends: null });
    expect(s.billing.receipts(id).filter(r => r.refundId)).toHaveLength(2);
    const sessions = (await post({ confirm: true }, first, 'sessions/revoke-others')).json().sessions;
    expect(sessions).toEqual([{ current: true, issued: sec - 600, expires: expect.any(Number) }]);
    expect((await post(topup, second)).statusCode).toBe(401);
    expect((await post(topup, third)).statusCode).toBe(200);
    s.deleteAccount(id);
    expect(s.billing.receipts(id)).toEqual([]);
  } finally { await app.close(); }
});

it('reconciles all receipts beyond the UI window, including corrections and time boundaries', () => {
  const s = openAccountStore(':memory:');
  try {
    const id = s.loginTelegram('sandbox-test', 0).accountId;
    const trialEnd = 1800000000;
    let now = trialEnd - 600;
    const call = (action: string, props: Record<string, unknown>) => s.billing.change(id, now, prices, trialEnd, { action, ...props });
    const buy = (plan: string, channel: string) => {
      expect(call('quote', { plan, channel, amount: 100 })).toBe('ok');
      const key = s.billing.read(id, now, prices).rows[0].id;
      expect(call('confirm', { id: key, amount: 100 })).toBe('ok');
      return key;
    };
    for (let i = 0; i < 30; i++) buy('deposit', 'test');
    const first = buy('monthly', 'wallet');
    const second = buy('monthly', 'wallet');
    expect(call('refund', { id: second, amount: 100 })).toBe('ok');
    now = trialEnd;
    expect(call('refund', { id: first, amount: 100 })).toBe('closed');
    const history = s.billing.receipts(id);
    expect(history).toHaveLength(32);
    expect(s.billing.read(id, now, prices).rows).toHaveLength(25);
    const expected = history.reduce((sum, r) => sum + (r.refundId ? 0 : r.plan === 'deposit' ? r.amount : -r.amount), 0);
    expect(expected).toBe(2900);
    expect(s.billing.summary(id, now).balance).toBe(expected);
  } finally { s.close(); }
});

it('prices discounts on the server and preserves the original quote through reversal', () => {
  const s = openAccountStore(':memory:');
  try {
    const id = s.loginTelegram('discount-test', 0).accountId;
    const offer = sandboxPrices({ BESRAH_BILLING_SANDBOX: '1', BESRAH_MONTHLY_TOMAN: '101',
      BESRAH_QUARTERLY_TOMAN: '250', BESRAH_ANNUAL_TOMAN: '900', BESRAH_SANDBOX_DISCOUNT_PERCENT: '15' })!;
    const quote = { action: 'quote', plan: 'monthly', channel: 'test', amount: 86 };
    expect(s.billing.change(id, 1, offer, 100, { ...quote, amount: 85 })).toBe('invalid');
    expect(s.billing.change(id, 1, offer, 100, quote)).toBe('ok');
    const order = s.billing.read(id, 1, offer).rows[0];
    const payload = { action: 'confirm', id: order.id, amount: 86 };
    expect(s.billing.change(id, 1, prices, 100, payload)).toBe('price_changed');
    expect(s.billing.change(id, 1, offer, 100, payload)).toBe('ok');
    expect(s.billing.change(id, 2, offer, 100, { ...payload, action: 'refund' })).toBe('ok');
    expect(s.billing.receipts(id)[0]).toMatchObject({ listPrice: 101, amount: 86, refundedAt: 2 });
  } finally { s.close(); }
});

it('limits single-session revocation to another device belonging to this account', () => {
  const s = openAccountStore(':memory:');
  try {
    const a = s.loginTelegram('a', 1).accountId, b = s.loginTelegram('b', 1).accountId;
    const first = s.createSession(a, 2).token, second = s.createSession(a, 3).token;
    const third = s.createSession(b, 4).token;
    const handle = s.sessions(a, first, 5).find(r => !r.current)!.handle!;
    s.revokeDevice(b, third, handle);
    s.revokeDevice(a, second, handle);
    expect(s.getSession(second, 5)).toBeTruthy();
    s.revokeDevice(a, first, handle);
    expect(s.getSession(second, 5)).toBeNull();
    expect(s.getSession(first, 5)).toBeTruthy();
    expect(s.getSession(third, 5)).toBeTruthy();
  } finally { s.close(); }
});
