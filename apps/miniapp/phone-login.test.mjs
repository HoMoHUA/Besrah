// Sign in / sign up with a mobile number and a password (owner 2026-12-08), through the profile page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProfileView } from './views/profile.js';
import { createStore } from './store.js';
import { createApi, ApiError } from './api.js';
import { normalizePhone, showPhone, messageFor } from './ui/phone-login.js';
import { installFoodDom, flushView, findAll, byClass, button } from './test-support/food-dom.mjs';
import { QUESTIONS, fakeType } from './test-support/profile-questions.mjs';

const click = async node => { await node.listeners.get('click')({ type: 'click', target: node }); await flushView(); };
const type = async (root, id, value) => { const n = findAll(root, x => x.getAttribute?.('id') === id)[0]; assert.ok(n, id); n.value = value; await n.listeners.get('input')?.({ type: 'input', target: n }); };
const submit = async root => { const f = findAll(root, n => n.tagName === 'form')[0]; assert.ok(f, 'form'); await f.listeners.get('submit')({ type: 'submit', preventDefault() {} }); await flushView(); };
const card = view => byClass(view.el, 'pf-phone');
const errorText = view => byClass(view.el, 'pf-phone__err')?.textContent ?? '';
const fail = (reason, extra = {}) => Object.assign(new ApiError('server'), { reason, ...extra });

function setup(t, { exists = false, login, register, check } = {}) {
  installFoodDom(t);
  const calls = [];
  let session = { authenticated: false, available: true, loginMethods: { telegram: true, phone: true } };
  const signedIn = { authenticated: true, available: true, methods: ['phone'], person: { firstName: 'علی', lastName: 'رضایی', phone: '09121234567', phoneVerified: false, hasPassword: true }, consents: {} };
  const api = {
    accountSession: async () => session,
    accountPhoneCheck: check ?? (async phone => { calls.push(['check', phone]); return { phone, exists }; }),
    accountPhoneLogin: login ?? (async (phone, password) => { calls.push(['login', phone, password]); session = signedIn; return { ...signedIn, created: false }; }),
    accountPhoneRegister: register ?? (async body => { calls.push(['register', body]); session = signedIn; return { ...signedIn, created: true }; }),
    accountPreferences: async () => ({ version: 0, values: {} }), accountSavePreferences: async v => ({ version: v + 1 }), accountConsent: async () => ({}),
    accountLogout: async () => { calls.push(['logout']); session = { authenticated: false, available: true }; },
    profileQuestions: async () => QUESTIONS, profileDescribe: async v => fakeType(v), accountSaveProfile: async () => ({}),
  };
  const view = createProfileView({ api, store: createStore(undefined), actions: { go() {} } });
  return { view, calls, api };
}

test('numbers are read the way people write them, and shown in groups', () => {
  for (const ok of ['09121234567', '9121234567', '+98 912 123 4567', '۰۹۱۲ ۱۲۳ ۴۵۶۷', '0912-123-4567']) assert.equal(normalizePhone(ok), '09121234567', ok);
  for (const bad of ['', '0912', '02112345678', '+14155550123', 'abc']) assert.equal(normalizePhone(bad), null, bad);
  assert.equal(showPhone('09121234567'), '۰۹۱۲ ۱۲۳ ۴۵۶۷');
});

test('every refusal has one plain Persian sentence', () => {
  assert.match(messageFor(fail('invalid_credentials'), 'login'), /شماره یا رمز عبور درست نیست/);
  assert.match(messageFor(fail('locked', { retryAfterS: 600 }), 'login'), /۱۰ دقیقه/);
  assert.match(messageFor(fail('weak_password', { detail: 'digits_only' }), 'register'), /فقط عدد/);
  assert.match(messageFor(fail('phone_taken'), 'register'), /حساب ساخته شده/);
  assert.match(messageFor(Object.assign(new ApiError('rate_limited'), {}), 'login'), /تلاش‌های زیاد/);
  assert.match(messageFor(new ApiError('network'), 'login'), /ارتباط با سرور/);
  assert.doesNotMatch(messageFor(new Error('boom stack trace'), 'login'), /boom|stack/);
});

test('a guest sees the sign-in card with the number step first; a signed-in person does not', async t => {
  const { view } = setup(t);
  view.onShow(); await flushView();
  assert.equal(card(view).getAttribute('hidden'), null);
  assert.match(card(view).textContent, /ورود یا ثبت‌نام/);
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-password').length, 0);
});

test('a number with an account asks for the password, signs in, and the page shows the person (never the password)', async t => {
  const { view, calls } = setup(t, { exists: true });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '۰۹۱۲ ۱۲۳ ۴۵۶۷'); await submit(card(view));
  assert.deepEqual(calls[0], ['check', '09121234567']);
  assert.match(card(view).textContent, /ورود به حساب/); assert.match(card(view).textContent, /۰۹۱۲ ۱۲۳ ۴۵۶۷/);
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-password')[0].getAttribute('autocomplete'), 'current-password');
  await type(card(view), 'pl-password', 'Besrah-2026!'); await submit(card(view));
  assert.deepEqual(calls[1], ['login', '09121234567', 'Besrah-2026!']);
  await flushView();
  assert.equal(card(view).getAttribute('hidden'), '');
  assert.match(view.el.textContent, /وارد شده اید: علی رضایی/);
  assert.match(view.el.textContent, /۰۹۱۲ ۱۲۳ ۴۵۶۷/);
  assert.match(view.el.textContent, /هنوز با پیامک تأیید نشده/);
  assert.doesNotMatch(view.el.textContent, /Besrah-2026/);
});

test('a number with no account shows the sign-up form right there, and creates the account with the typed details', async t => {
  const { view, calls } = setup(t, { exists: false });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  assert.match(card(view).textContent, /ساخت حساب جدید/);
  assert.match(card(view).textContent, /برای این شماره هنوز حسابی نیست/);
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-newpw')[0].getAttribute('autocomplete'), 'new-password');
  await type(card(view), 'pl-first', 'علی'); await type(card(view), 'pl-last', '  رضایی '); await type(card(view), 'pl-newpw', 'Besrah-2026!'); await type(card(view), 'pl-repeat', 'Besrah-2026!');
  await submit(card(view));
  assert.deepEqual(calls[1], ['register', { phone: '09121234567', password: 'Besrah-2026!', firstName: 'علی', lastName: 'رضایی' }]);
  await flushView();
  assert.match(view.el.textContent, /وارد شده اید: علی رضایی/);
});

test('the sign-up form checks what it can before asking the server', async t => {
  const { view, calls } = setup(t, { exists: false });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await submit(card(view)); assert.match(errorText(view), /نام را بنویسید/);
  await type(card(view), 'pl-first', 'علی'); await submit(card(view)); assert.match(errorText(view), /نام خانوادگی را بنویسید/);
  await type(card(view), 'pl-last', 'رضایی'); await type(card(view), 'pl-newpw', 'short'); await submit(card(view)); assert.match(errorText(view), /دست‌کم ۸ نویسه/);
  await type(card(view), 'pl-newpw', 'Besrah-2026!'); await type(card(view), 'pl-repeat', 'Besrah-2027!'); await submit(card(view)); assert.match(errorText(view), /تکرار رمز عبور/);
  assert.equal(calls.filter(c => c[0] === 'register').length, 0, 'nothing is sent while the form is wrong');
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-first')[0].value, 'علی', 'what was typed stays');
});

test('a wrong number format is refused on the device; a wrong password clears the field and says so', async t => {
  const { view, calls } = setup(t, { exists: true, login: async () => { throw fail('invalid_credentials'); } });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '0212'); await submit(card(view));
  assert.match(errorText(view), /شمارهٔ موبایل درست نیست/); assert.equal(calls.length, 0);
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await type(card(view), 'pl-password', 'nope-nope-nope'); await submit(card(view));
  assert.match(errorText(view), /شماره یا رمز عبور درست نیست/);
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-password')[0].value, '', 'the wrong password is wiped');
  assert.match(card(view).textContent, /ورود به حساب/, 'still on the password step');
});

test('if somebody took the number meanwhile, the sign-up turns into a sign-in', async t => {
  const { view } = setup(t, { exists: false, register: async () => { throw fail('phone_taken'); } });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await type(card(view), 'pl-first', 'علی'); await type(card(view), 'pl-last', 'رضایی'); await type(card(view), 'pl-newpw', 'Besrah-2026!'); await type(card(view), 'pl-repeat', 'Besrah-2026!');
  await submit(card(view));
  assert.match(card(view).textContent, /ورود به حساب/);
  assert.match(errorText(view), /حساب ساخته شده/);
});

test('«تغییر شماره» goes back to the number step; a failed check keeps the number and says why', async t => {
  const { view } = setup(t, { exists: true });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await click(button(card(view), 'تغییر شماره'));
  assert.match(card(view).textContent, /ورود یا ثبت‌نام/);
  const { view: v2 } = setup(t, { check: async () => { throw new ApiError('network'); } });
  v2.onShow(); await flushView();
  await type(card(v2), 'pl-phone', '09121234567'); await submit(card(v2));
  assert.match(errorText(v2), /ارتباط با سرور/);
  assert.equal(findAll(card(v2), n => n.getAttribute?.('id') === 'pl-phone')[0].value, '09121234567');
});

test('the card is kept across redraws: a half-typed number survives the page refreshing around it', async t => {
  const { view } = setup(t);
  view.onShow(); await flushView();
  const before = card(view);
  await type(card(view), 'pl-phone', '0912');
  view.onShow(); await flushView();
  assert.equal(card(view), before, 'the same element');
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-phone')[0].value, '0912');
});

test('after signing out the card is a clean number step again, with no password kept', async t => {
  const { view, calls } = setup(t, { exists: true });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await type(card(view), 'pl-password', 'Besrah-2026!'); await submit(card(view));
  await flushView();
  await click(button(view.el, 'خروج')); await flushView();
  assert.deepEqual(calls.at(-1), ['logout']);
  assert.equal(card(view).getAttribute('hidden'), null);
  assert.match(card(view).textContent, /ورود یا ثبت‌نام/);
  assert.equal(findAll(card(view), n => n.getAttribute?.('id') === 'pl-phone')[0].value, '');
});

test('if the browser drops the cookie, the page says so instead of pretending to be signed in', async t => {
  const { view, api } = setup(t, { exists: true });
  api.accountPhoneLogin = async () => ({ authenticated: true });   // the answer was fine, but the session never stuck
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await type(card(view), 'pl-password', 'Besrah-2026!'); await submit(card(view));
  await flushView();
  assert.match(view.el.textContent, /کوکی را نگه نمی‌دارد/);
  assert.equal(card(view).getAttribute('hidden'), null);
});

test('the account calls send the session cookie; every other call stays cookie-free', async () => {
  const seen = [];
  const api = createApi({ fetch: async (url, init) => { seen.push([url, init.credentials]); return { ok: true, status: 200, json: async () => ({ authenticated: true, phone: '09121234567', exists: true, version: 0, values: {}, code: 'x', positions: [] }) }; } });
  await api.accountSession(); await api.accountPhoneCheck('09121234567'); await api.accountPhoneLogin('09121234567', 'pw'); await api.accountPhoneRegister({ phone: '09121234567', password: 'pw', firstName: 'a', lastName: 'b' });
  await api.accountPreferences(); await api.accountLogout(); await api.accountChangePassword('a', 'b'); await api.accountSetName('a', 'b');
  for (const [url, credentials] of seen) assert.equal(credentials, 'same-origin', url);
  await api.profileDescribe({}).catch(() => {});
  assert.equal(seen.at(-1)[1], 'omit', 'the stateless type call needs no cookie');
});

test('the failure carries the server\'s reason, field and wait for the form to explain', async () => {
  const api = createApi({ fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: 'locked', retryAfterS: 840 }) }) });
  await assert.rejects(api.accountPhoneLogin('09121234567', 'x'), e => e.kind === 'rate_limited' && e.reason === 'locked' && e.retryAfterS === 840);
  const weak = createApi({ fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: 'weak_password', reason: 'digits_only' }) }) });
  await assert.rejects(weak.accountPhoneRegister({ phone: '09121234567', password: '1', firstName: 'a', lastName: 'b' }), e => e.reason === 'weak_password' && e.detail === 'digits_only');
  const bad = createApi({ fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: 'bad_request', field: 'phone' }) }) });
  await assert.rejects(bad.accountPhoneCheck('x'), e => e.field === 'phone');
});

test('failed logout stays signed in with a retry action', async t => {
  const { view, api } = setup(t, { exists: true });
  view.onShow(); await flushView();
  await type(card(view), 'pl-phone', '09121234567'); await submit(card(view));
  await type(card(view), 'pl-password', 'Besrah-2026!'); await submit(card(view)); await flushView();
  const logout = api.accountLogout;
  api.accountLogout = async () => { throw new Error('offline'); };
  await click(button(view.el, 'خروج'));
  assert.match(view.el.textContent, /خروج از سرور تأیید نشد/);
  api.accountLogout = logout;
  await click(button(view.el, 'خروج'));
  assert.equal(card(view).getAttribute('hidden'), null);
});

test('profile waits for explicit SMS and trial actions and opens provider credit', async t => {
  installFoodDom(t);
  const calls = [];
  const session = { authenticated: true, available: true, smsAvailable: true, person: { phone: '09121234567', phoneVerified: false }, trial: { status: 'unverified' } };
  const api = {
    accountSession: async () => session,
    accountSendCode: async () => calls.push('send'),
    accountVerifyCode: async code => { calls.push(code); return { ...session, person: { ...session.person, phoneVerified: true }, trial: { status: 'eligible' } }; },
    accountStartTrial: async () => { calls.push('activate'); return { trial: { status: 'trialing', endsAt: 1800000000 } }; },
  };
  const view = createProfileView({ api, store: createStore(), actions: { go: name => calls.push(name) } });
  view.onShow(); await flushView();
  assert.deepEqual(calls, []);
  await click(button(view.el, 'ارسال کد تأیید بسراه'));
  await byClass(view.el, 'otp-input').dispatch('input', '۱۲۳۴۵۶');
  await click(button(view.el, 'تأیید کد بسراه'));
  assert.deepEqual(calls, ['send', '123456']);
  await click(button(view.el, 'شروع دورهٔ آزمایشی ۷ روزه'));
  assert.match(view.el.textContent, /به وقت تهران/);
  await click(button(view.el, 'مشاهدهٔ اعتبار اسنپ‌پی'));
  assert.deepEqual(calls, ['send', '123456', 'activate', 'shop']);
});
