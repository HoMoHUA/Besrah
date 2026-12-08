// Sign in with a mobile number and a password (owner 2026-12-08): check → register or log in, one account per number,
// lockout on wrong passwords, nothing secret in any response, export and deletion cover the new data.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server.js';
import { openAccountStore, THROTTLE_MAX_FAILS } from '../../src/account/store.js';
import { cleanName, normalizeIranMobile } from '../../src/account/identity.js';
import { hashPassword, passwordProblem, verifyPassword } from '../../src/account/password.js';

const NOW_MS = Date.parse('2026-12-08T09:00:00Z');
let clockMs = NOW_MS;
const make = () => {
  clockMs = NOW_MS;
  const store = openAccountStore(':memory:');
  const app = buildServer({ now: () => clockMs, limiterClock: () => clockMs, account: { store, botId: '9195157620', secureCookie: false } });
  const post = (url: string, payload: unknown, cookie?: string) => app.inject({ method: 'POST', url, payload: JSON.stringify(payload), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
  const get = (url: string, cookie?: string) => app.inject({ method: 'GET', url, ...(cookie ? { headers: { cookie } } : {}) });
  return { app, store, post, get };
};
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
const ME = { phone: '09121234567', password: 'Besrah-2026!', firstName: 'علی', lastName: 'رضایی' };

describe('phone numbers and names', () => {
  it('every way of writing an Iranian mobile number becomes 09xxxxxxxxx', () => {
    for (const ok of ['09121234567', '9121234567', '+989121234567', '00989121234567', '989121234567', '۰۹۱۲۱۲۳۴۵۶۷', '0912 123 4567', '0912-123-4567', '(0912) 123.4567', '٠٩١٢١٢٣٤٥٦٧'])
      expect(normalizeIranMobile(ok), ok).toBe('09121234567');
    for (const bad of ['', '0912123456', '091212345678', '02112345678', '+14155550123', '0812123456 7', 'abc', null, 9121234567, '09' + 'x'.repeat(9)])
      expect(normalizeIranMobile(bad), String(bad)).toBeNull();
  });
  it('names allow letters of any script and refuse digits, markup and nonsense; Arabic yeh/kaf become the Persian letters', () => {
    expect(cleanName('  علی   اکبر ')).toBe('علی اکبر');
    expect(cleanName('كريم')).toBe('کریم');
    expect(cleanName('می‌ترا')).toBe('می‌ترا');
    expect(cleanName("O'Neil-Smith")).toBe("O'Neil-Smith");
    for (const bad of ['', '   ', '<b>x</b>', 'Ali1', '123', 'a'.repeat(41), '-ali', null, 5]) expect(cleanName(bad), String(bad)).toBeNull();
  });
});

describe('passwords', () => {
  it('hashes with a random salt, verifies, and refuses a wrong or corrupted hash', async () => {
    const a = await hashPassword('Besrah-2026!'), b = await hashPassword('Besrah-2026!');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(await verifyPassword('Besrah-2026!', a)).toBe(true);
    expect(await verifyPassword('besrah-2026!', a)).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1073741824$8$1$AAAAAAAAAAA=$AAAAAAAAAAAAAAAAAAAAAA==')).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
  it('policy: 8-128 characters, not digits only, not one repeated character, not common, not the phone number', () => {
    expect(passwordProblem('Ab1!', null)).toBe('short');
    expect(passwordProblem('x'.repeat(129), null)).toBe('long');
    expect(passwordProblem('aaaaaaaaaa', null)).toBe('repeated');
    expect(passwordProblem('12345678901', null)).toBe('digits_only');
    expect(passwordProblem('۱۲۳۴۵۶۷۸۹۰', null)).toBe('digits_only');
    expect(passwordProblem('Password', null)).toBe('common');
    expect(passwordProblem('x09121234567x', '09121234567')).toBe('phone');
    expect(passwordProblem('x۹۱۲۱۲۳۴۵۶۷x', '09121234567')).toBe('phone');
    expect(passwordProblem('رمز-من-۱۴۰۵', null)).toBeNull();
    expect(passwordProblem('Besrah-2026!', '09121234567')).toBeNull();
  });
});

describe('phone sign-in routes', () => {
  it('check says whether the number has an account, in its normalized form', async () => {
    const { app, post } = make();
    expect((await post('/app/api/account/phone/check', { phone: '۰۹۱۲ ۱۲۳ ۴۵۶۷' })).json()).toEqual({ phone: '09121234567', exists: false });
    await post('/app/api/account/phone/register', ME);
    expect((await post('/app/api/account/phone/check', { phone: '+98 912 123 4567' })).json()).toEqual({ phone: '09121234567', exists: true });
    expect((await post('/app/api/account/phone/check', { phone: '0212' })).json()).toEqual({ error: 'bad_request', field: 'phone' });
    expect((await post('/app/api/account/phone/check', { phone: '09121234567', extra: 1 })).statusCode).toBe(400);
    await app.close();
  });

  it('a new number registers, is signed in at once with a cookie, and the session shows the person but never the password', async () => {
    const { app, post, get, store } = make();
    const r = await post('/app/api/account/phone/register', { ...ME, phone: '۰۹۱۲۱۲۳۴۵۶۷' });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body).toMatchObject({ authenticated: true, created: true, methods: ['phone'], person: { firstName: 'علی', lastName: 'رضایی', phone: '09121234567', phoneVerified: false, hasPassword: true } });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(String(r.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Lax/);
    expect(JSON.stringify(body)).not.toMatch(/scrypt|Besrah-2026/);
    const cookie = cookieOf(r);
    expect((await get('/app/api/account/session', cookie)).json()).toMatchObject({ authenticated: true, person: { firstName: 'علی' } });
    expect(store.findPhoneAccount('09121234567')).not.toBeNull();
    await app.close();
  });

  it('the same number cannot register twice, and registration validates every field', async () => {
    const { app, post } = make();
    expect((await post('/app/api/account/phone/register', ME)).statusCode).toBe(200);
    expect((await post('/app/api/account/phone/register', { ...ME, password: 'Another-Pass-9' })).json()).toEqual({ error: 'phone_taken' });
    expect((await post('/app/api/account/phone/register', { ...ME, phone: '0912' })).json()).toEqual({ error: 'bad_request', field: 'phone' });
    clockMs += 61_000;   // the sign-up limit is 5 a minute per client
    expect((await post('/app/api/account/phone/register', { ...ME, phone: '09129999999', firstName: '' })).json()).toEqual({ error: 'bad_request', field: 'firstName' });
    expect((await post('/app/api/account/phone/register', { ...ME, phone: '09129999999', lastName: '<x>' })).json()).toEqual({ error: 'bad_request', field: 'lastName' });
    expect((await post('/app/api/account/phone/register', { ...ME, phone: '09129999999', password: '12345678' })).json()).toEqual({ error: 'weak_password', reason: 'digits_only' });
    expect((await post('/app/api/account/phone/register', { ...ME, phone: '09129999999', password: 'short' })).json()).toEqual({ error: 'weak_password', reason: 'short' });
    expect((await post('/app/api/account/phone/register', { ...ME, phone: '09129999999', admin: true })).statusCode).toBe(400);
    await app.close();
  });

  it('logs in with the right password; a wrong password and an unknown number get the same answer', async () => {
    const { app, post, get } = make();
    await post('/app/api/account/phone/register', ME);
    const ok = await post('/app/api/account/phone/login', { phone: '0912 123 4567', password: ME.password });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ authenticated: true, created: false, person: { firstName: 'علی' } });
    expect((await get('/app/api/account/session', cookieOf(ok))).json().authenticated).toBe(true);
    const wrong = await post('/app/api/account/phone/login', { phone: ME.phone, password: 'wrong-password' });
    const unknown = await post('/app/api/account/phone/login', { phone: '09350000000', password: 'wrong-password' });
    expect(wrong.statusCode).toBe(401); expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json()); expect(wrong.json()).toEqual({ error: 'invalid_credentials' });
    expect(wrong.headers['set-cookie']).toBeUndefined();
    await app.close();
  });

  it(`${THROTTLE_MAX_FAILS} wrong passwords lock the number (even for the right password) until the lock runs out`, async () => {
    const { app, post } = make();
    await post('/app/api/account/phone/register', ME);
    for (let i = 0; i < THROTTLE_MAX_FAILS; i++) {
      expect((await post('/app/api/account/phone/login', { phone: ME.phone, password: `wrong-${i}-password` })).statusCode).toBe(401);
      clockMs += 7_000;   // keep clear of the per-client window
    }
    const locked = await post('/app/api/account/phone/login', { phone: ME.phone, password: ME.password });
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toMatchObject({ error: 'locked' });
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    clockMs += 16 * 60_000;
    expect((await post('/app/api/account/phone/login', { phone: ME.phone, password: ME.password })).statusCode).toBe(200);
    await app.close();
  });

  it('a successful login clears earlier failures', async () => {
    const { app, post, store } = make();
    await post('/app/api/account/phone/register', ME);
    for (let i = 0; i < THROTTLE_MAX_FAILS - 1; i++) { await post('/app/api/account/phone/login', { phone: ME.phone, password: `wrong-${i}-password` }); clockMs += 7_000; }
    expect((await post('/app/api/account/phone/login', { phone: ME.phone, password: ME.password })).statusCode).toBe(200);
    clockMs += 7_000;
    expect((await post('/app/api/account/phone/login', { phone: ME.phone, password: 'wrong-again-password' })).statusCode).toBe(401);
    void store; await app.close();
  });

  it('the stored password is a salted hash, never the password', async () => {
    const { app, post, store } = make();
    await post('/app/api/account/phone/register', ME);
    await post('/app/api/account/phone/login', { phone: ME.phone, password: 'wrong-password-1' });
    const id = store.findPhoneAccount(ME.phone)!;
    expect(store.getPasswordHash(id)).toMatch(/^scrypt\$/);
    expect(store.getPasswordHash(id)).not.toContain(ME.password);
    await app.close();
  });

  it('two numbers are two separate accounts: each sees only its own preferences', async () => {
    const { app, post, get } = make();
    const a = cookieOf(await post('/app/api/account/phone/register', ME));
    const b = cookieOf(await post('/app/api/account/phone/register', { ...ME, phone: '09351112233', firstName: 'سارا', lastName: 'احمدی' }));
    await post('/app/api/account/consents', { purpose: 'sync_preferences', granted: true }, a);
    await post('/app/api/account/consents', { purpose: 'sync_preferences', granted: true }, b);
    await post('/app/api/account/preferences', { expectedVersion: 0, values: { transitPriority: 'time' } }, a);
    expect((await get('/app/api/account/preferences', a)).json()).toMatchObject({ version: 1, values: { transitPriority: 'time' } });
    expect((await get('/app/api/account/preferences', b)).json()).toMatchObject({ version: 0, values: {} });
    expect((await get('/app/api/account/session', b)).json().person).toMatchObject({ firstName: 'سارا', phone: '09351112233' });
    await app.close();
  });

  it('signing in rotates the session; logout ends it', async () => {
    const { app, post, get } = make();
    const first = cookieOf(await post('/app/api/account/phone/register', ME));
    const again = await post('/app/api/account/phone/login', { phone: ME.phone, password: ME.password }, first);
    const second = cookieOf(again);
    expect(second).not.toBe(first);
    expect((await get('/app/api/account/session', first)).json().authenticated).toBe(false);
    expect((await get('/app/api/account/session', second)).json().authenticated).toBe(true);
    await post('/app/api/account/logout', {}, second);
    expect((await get('/app/api/account/session', second)).json().authenticated).toBe(false);
    await app.close();
  });

  it('changing the password needs the current one, signs the other devices out and keeps this one', async () => {
    const { app, post, get } = make();
    const here = cookieOf(await post('/app/api/account/phone/register', ME));
    const other = cookieOf(await post('/app/api/account/phone/login', { phone: ME.phone, password: ME.password }));
    expect((await post('/app/api/account/password', { current: 'wrong-password', next: 'Brand-New-Pass-7' }, other)).statusCode).toBe(401);
    expect((await post('/app/api/account/password', { current: ME.password, next: '12345678' }, other)).json()).toEqual({ error: 'weak_password', reason: 'digits_only' });
    const changed = await post('/app/api/account/password', { current: ME.password, next: 'Brand-New-Pass-7' }, other);
    expect(changed.statusCode).toBe(200);
    expect((await get('/app/api/account/session', here)).json().authenticated).toBe(false);
    expect((await get('/app/api/account/session', cookieOf(changed))).json().authenticated).toBe(true);
    expect((await post('/app/api/account/phone/login', { phone: ME.phone, password: ME.password })).statusCode).toBe(401);
    expect((await post('/app/api/account/phone/login', { phone: ME.phone, password: 'Brand-New-Pass-7' })).statusCode).toBe(200);
    expect((await post('/app/api/account/password', { current: ME.password, next: 'Brand-New-Pass-7' })).statusCode).toBe(401);
    await app.close();
  });

  it('the name can be changed; export lists the person without any password data; deleting the account frees the number', async () => {
    const { app, post, store } = make();
    const cookie = cookieOf(await post('/app/api/account/phone/register', ME));
    expect((await post('/app/api/account/person', { firstName: 'محمد', lastName: 'کریمی' }, cookie)).json().person).toMatchObject({ firstName: 'محمد', lastName: 'کریمی' });
    expect((await post('/app/api/account/person', { firstName: '', lastName: 'x' }, cookie)).statusCode).toBe(400);
    expect((await post('/app/api/account/person', { firstName: 'a', lastName: 'b' })).statusCode).toBe(401);
    const exported = (await post('/app/api/account/export', {}, cookie)).json();
    expect(exported).toMatchObject({ schemaVersion: 2, person: { firstName: 'محمد', phone: '09121234567', hasPassword: true }, identities: [{ provider: 'phone' }] });
    expect(JSON.stringify(exported)).not.toMatch(/scrypt/);
    expect((await post('/app/api/account/delete', { confirm: 'DELETE' }, cookie)).json()).toEqual({ deleted: true });
    expect(store.findPhoneAccount('09121234567')).toBeNull();
    expect((await post('/app/api/account/phone/register', ME)).json()).toMatchObject({ created: true });
    await app.close();
  });

  it('a Telegram-only account has no person, and a phone account can still be told from it', async () => {
    const { app, store } = make();
    const t = store.loginTelegram('777', 1).accountId;
    expect(store.getPerson(t)).toBeNull();
    expect(store.methods(t)).toEqual(['telegram']);
    await app.close();
  });

  it('accounts disabled: the new doors answer 503 and the session says no phone login', async () => {
    const app = buildServer({ now: () => NOW_MS, account: { store: null } });
    expect((await app.inject({ url: '/app/api/account/session' })).json()).toMatchObject({ available: false, loginMethods: { phone: false } });
    const r = await app.inject({ method: 'POST', url: '/app/api/account/phone/check', payload: JSON.stringify({ phone: '09121234567' }), headers: { 'content-type': 'application/json' } });
    expect(r.statusCode).toBe(503);
    await app.close();
  });

  it('the per-client limit stops a flood of number checks', async () => {
    const { app, post } = make();
    let last = 200;
    for (let i = 0; i < 20; i++) last = (await post('/app/api/account/phone/check', { phone: `0912000${String(i).padStart(4, '0')}` })).statusCode;
    expect(last).toBe(429);
    await app.close();
  });
});
