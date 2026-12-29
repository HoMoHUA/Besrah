import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { registerAccount } from '../../src/account/routes.js';
import { openAccountStore } from '../../src/account/store.js';
import { meliPayamak } from '../../src/account/melipayamak.js';

const env = { BESRAH_MELIPAYAMAK_USERNAME: 'fixture', BESRAH_MELIPAYAMAK_PASSWORD: 'fixture',
  BESRAH_MELIPAYAMAK_BODY_ID: '123', BESRAH_SMS_ENABLED: '1', BESRAH_OTP_SECRET: 'x'.repeat(48) };

it('disables incomplete SMS settings and rejects failed gateway responses', async () => {
  expect(meliPayamak({})).toBeUndefined();
  expect(meliPayamak({ ...env, BESRAH_MELIPAYAMAK_BODY_ID: '' })).toBeUndefined();
  for (const result of [{ RetStatus: 1, Value: '-6' }, { RetStatus: 0, Value: '123456789012345' }]) {
    const sms = meliPayamak(env, async () => Response.json(result))!;
    await expect(sms.send('09120000000', '123456')).rejects.toThrow();
  }
});

it('binds SMS to the current session, verifies once and starts a single explicit 168 hour trial', async () => {
  const app = Fastify(), store = openAccountStore(':memory:');
  let sec = 1800000000, code = '', count = 0;
  const sms = meliPayamak(env, async (url, init) => {
    expect(String(url)).toBe('https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber');
    const form = init!.body as URLSearchParams;
    expect(form.get('bodyId')).toBe('123');
    expect(form.get('to')).toBe('09120000000');
    code = form.get('text')!; count++;
    return Response.json({ RetStatus: 1, Value: '123456789012345' });
  })!;
  registerAccount(app, { store, now: () => sec * 1000, sms, trialsEnabled: true });
  const result = store.registerPhoneAccount({ firstName: 'a', lastName: 'b', phone: '09120000000', passwordHash: 'fixture' }, sec);
  if (!result.ok) throw Error('fixture');
  const id = result.accountId;
  const cookie = () => 'bsr_session=' + store.createSession(id, sec).token;
  const first = cookie(), other = cookie();
  const post = (path: string, payload: Record<string, unknown>, session = first) =>
    app.inject({ method: 'POST', url: '/app/api/account/' + path, headers: { cookie: session }, payload });
  const send = 'phone/otp/send', verify = 'phone/otp/verify';
  try {
    expect((await post('trial', { activate: true })).statusCode).toBe(403);
    expect((await post(send, { send: true }, '')).statusCode).toBe(401);
    expect((await post(send, { send: true, phone: '09120000001' })).statusCode).toBe(400);
    expect(count).toBe(0);
    const sent = await post(send, { send: true });
    expect(sent.statusCode).toBe(200);
    expect(sent.body).not.toContain(code);
    expect((await post(send, { send: true })).statusCode).toBe(429);
    expect((await post(verify, { code }, other)).statusCode).toBe(400);
    expect((await post(verify, { code })).json().trial.status).toBe('eligible');
    expect((await post(verify, { code })).statusCode).toBe(409);
    expect((await post('trial', {})).statusCode).toBe(400);
    const activate = () => post('trial', { activate: true });
    const [a, b] = await Promise.all([activate(), activate()]);
    expect(a.json().trial).toEqual({ status: 'trialing', startedAt: sec, endsAt: sec + 604800 });
    expect(b.json()).toEqual(a.json());
    sec += 604800;
    expect((await activate()).json().trial.status).toBe('expired');
  } finally { await app.close(); }
});

it('invalidates after five wrong attempts, cancellation or the exact expiry', () => {
  const s = openAccountStore(':memory:');
  const registered = s.registerPhoneAccount({ firstName: 'a', lastName: 'b', phone: '09120000000', passwordHash: 'fixture' }, 0);
  if (!registered.ok) throw Error('fixture');
  const id = registered.accountId;
  try {
    s.reserveOtp(id, 'test', 0);
    for (let i = 0; i < 5; i++) expect(s.verifyOtp(id, 'no', 1)).toBe(false);
    expect(s.verifyOtp(id, 'test', 2)).toBe(false);
    s.reserveOtp(id, 'second', 60);
    s.cancelOtp(id, 'second');
    expect(s.verifyOtp(id, 'second', 61)).toBe(false);
    s.reserveOtp(id, 'third', 120);
    expect(s.verifyOtp(id, 'third', 240)).toBe(false);
  } finally { s.close(); }
});

it('recovers verified phones only, expires challenges, revokes sessions and rejects replay', async () => {
  const app = Fastify(), store = openAccountStore(':memory:');
  const phone = '09120000000', next = 'Only-test-4938';
  let sec = 1800000000, code = '', count = 0;
  const sms = meliPayamak(env, async (_, init) => {
    code = (init!.body as URLSearchParams).get('text')!; count++;
    return Response.json({ RetStatus: 1, Value: '123456789012345' });
  })!;
  registerAccount(app, { store, now: () => sec * 1000, sms });
  const result = store.registerPhoneAccount({ firstName: 'a', lastName: 'b', phone, passwordHash: 'old' }, sec);
  if (!result.ok) throw Error('fixture');
  const id = result.accountId, token = store.createSession(id, sec).token;
  const post = (path: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/app/api/account/phone/' + path, payload });
  const request = async (value = phone) => (await post('recovery', { phone: value })).json().challenge;
  const reset = (challenge: string) => post('reset', { phone, next, code, challenge });
  try {
    expect(await request('09120000001')).toHaveLength(36);
    expect(await request()).toHaveLength(36);
    expect(count).toBe(0);
    store.reserveOtp(id, 'test', sec);
    store.verifyOtp(id, 'test', sec);
    sec += 61;
    const expired = await request();
    sec += 120;
    expect((await reset(expired)).statusCode).toBe(400);
    const valid = await request();
    expect(count).toBe(2);
    expect((await reset(expired)).statusCode).toBe(400);
    expect(store.getSession(token, sec)).toBeTruthy();
    const attempts = await Promise.all([reset(valid), reset(valid)]);
    expect(attempts.map(r => r.statusCode).sort()).toEqual([200, 400]);
    expect(store.getSession(token, sec)).toBeNull();
    expect((await post('login', { phone, password: next })).statusCode).toBe(200);
  } finally { await app.close(); }
});
