// The Besrah type card (D17, v2 2026-12-08): shown for guests (computed, not stored), filled through the step-by-step wizard,
// stored on the account only with its own consent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProfileView } from './views/profile.js';
import { createStore, sanitizePrefs } from './store.js';
import { installFoodDom, flushView, findAll, button } from './test-support/food-dom.mjs';
import { QUESTIONS, fakeType } from './test-support/profile-questions.mjs';

const click = async node => { await node.listeners.get('click')({ type: 'click', target: node }); await flushView(); };
const option = (root, text) => findAll(root, n => n.className.split(' ').includes('pw-opt') && n.textContent === text)[0];
const labelled = (root, label) => findAll(root, n => n.getAttribute?.('aria-label') === label)[0];
const codeText = view => findAll(view.el, n => n.className === 'pf-code')[0]?.textContent;

function profile(t, session, { actions = {} } = {}) {
  installFoodDom(t);
  const mm = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => { if (mm) Object.defineProperty(globalThis, 'matchMedia', mm); else delete globalThis.matchMedia; });
  const store = createStore(undefined), calls = [];
  let s = session;
  const api = {
    accountSession: async () => s,
    accountConsent: async (p, g) => { calls.push(['consent', p, g]); s = { ...s, consents: { ...s.consents, [p]: { status: g ? 'granted' : 'revoked' } } }; },
    accountPreferences: async () => ({ version: 0, values: {} }), accountSavePreferences: async v => ({ version: v + 1 }),
    profileQuestions: async () => { calls.push(['questions']); return QUESTIONS; },
    profileDescribe: async values => { calls.push(['describe', values]); return fakeType(values); },
    accountSaveProfile: async values => { calls.push(['saveProfile', values]); return { profile: { code: fakeType(values).code } }; },
  };
  const view = createProfileView({ api, store, actions: { go() {}, ...actions } });
  return { view, store, calls };
}

test('the answers to the type questions are a whitelisted device preference', () => {
  assert.deepEqual(sanitizePrefs({ shopPriority: 'installment' }), { shopPriority: 'installment' });
  assert.deepEqual(sanitizePrefs({ shopPriority: 'cheapest' }), {});
  assert.deepEqual(sanitizePrefs({ profileAnswers: { trip_priority: 'time', 'bad key': 'x', walk_max: 5, appointment: '<b>' } }), { profileAnswers: { trip_priority: 'time' } });
  assert.deepEqual(sanitizePrefs({ profileAnswers: ['time'] }), {});
});

test('a guest with nothing answered sees an invitation; the wizard fills the type and the card shows the two-word name', async t => {
  const { view, store, calls } = profile(t, { authenticated: false, available: true });
  view.onShow(); await flushView();
  assert.match(view.el.textContent, /شما چه تیپی هستید؟/);
  assert.equal(codeText(view), undefined);
  await click(button(view.el, 'ساختن تیپ من'));
  assert.deepEqual(calls.filter(c => c[0] === 'questions').length, 1);
  assert.equal(view.viewToken(), 'wizard');
  await click(button(view.el, 'شروع کنیم'));
  await click(option(view.el, 'زودتر رسیدن'));
  await click(labelled(view.el, 'بستن'));
  assert.equal(view.viewToken(), null);
  assert.deepEqual(store.prefs(), { transitPriority: 'time', profileAnswers: { trip_priority: 'time' } });
  assert.equal(codeText(view), 'FXXXXX');
  assert.match(view.el.textContent, /چابک و متعادل/);
  assert.match(view.el.textContent, /۱ از ۶ پرسش جواب داده شده/);
  assert.equal(calls.filter(c => c[0] === 'saveProfile').length, 0, 'a guest never stores a code');
  assert.equal(findAll(view.el, n => n.textContent === 'ذخیرهٔ تیپ در حساب').length, 0);
});

test('phone Back steps back inside the wizard and finally closes it', async t => {
  const { view } = profile(t, { authenticated: false, available: true });
  view.onShow(); await flushView();
  await click(button(view.el, 'ساختن تیپ من'));
  await click(button(view.el, 'شروع کنیم'));
  assert.equal(view.applyViewToken(null), 'consumed'); await flushView();
  assert.match(view.el.textContent, /شروع کنیم/);
  assert.equal(view.applyViewToken(null), undefined); await flushView();
  assert.equal(view.viewToken(), null);
  assert.equal(findAll(view.el, n => n.className === 'pw').length, 0);
});

test('a logged-in user stores the code only after turning on its own consent, and the stored copy follows later answers', async t => {
  const { view, calls, store } = profile(t, { authenticated: true, available: true, consents: {} });
  store.setPrefs({ shopPriority: 'quality' });
  view.onShow(); await flushView();
  assert.equal(codeText(view), 'XQXXXX');
  assert.ok(findAll(view.el, n => n.textContent === 'ذخیرهٔ تیپ در حساب').length);
  assert.equal(calls.filter(c => c[0] === 'saveProfile').length, 0);
  const group = labelled(view.el, 'ذخیرهٔ تیپ در حساب');
  await click(findAll(group, n => n.tagName === 'button' && n.textContent === 'روشن')[0]);
  assert.deepEqual(calls.find(c => c[0] === 'consent'), ['consent', 'profile_code', true]);
  assert.equal(calls.filter(c => c[0] === 'saveProfile').length, 1);
  await click(button(view.el, 'کامل کردن تیپ'));
  // The older single choice is already marked as the answer to its question.
  assert.equal(findAll(view.el, n => n.className.split(' ').includes('pw-opt')).length, 3);
  await click(option(view.el, 'زودتر رسیدن'));
  await click(labelled(view.el, 'بستن'));
  assert.deepEqual(calls.filter(c => c[0] === 'saveProfile').at(-1), ['saveProfile', { shopPriority: 'quality', transitPriority: 'time', profileAnswers: { trip_priority: 'time', shop_priority: 'quality' } }]);
  assert.equal(codeText(view), 'FQXXXX');
  assert.match(view.el.textContent, /فقط همین کد شش‌حرفی روی سرور می‌ماند/);
});

test('if the questions cannot be loaded, the page says so and nothing opens', async t => {
  installFoodDom(t);
  const store = createStore(undefined);
  const broken = createProfileView({ api: { accountSession: async () => ({ authenticated: false, available: true }), profileDescribe: async v => fakeType(v), profileQuestions: async () => { throw new Error('offline'); } }, store, actions: {} });
  broken.onShow(); await flushView();
  await click(button(broken.el, 'ساختن تیپ من'));
  assert.match(broken.el.textContent, /پرسش‌های تیپ الان بار نشد/);
  assert.equal(broken.viewToken(), null);
});

test('if the code cannot be computed, the page says so and keeps working', async t => {
  installFoodDom(t);
  const store = createStore(undefined);
  const view = createProfileView({ api: { accountSession: async () => ({ authenticated: false, available: true }), profileDescribe: async () => { throw new Error('offline'); } }, store, actions: { go() {} } });
  view.onShow(); await flushView();
  assert.match(view.el.textContent, /تیپ شما الان محاسبه نشد/);
});
