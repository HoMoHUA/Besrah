// SMS-code fields: Persian/Arabic digits, a pasted whole SMS, automatic sign-in at six digits, and the field staying the same node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { asciiDigits, otpDigits, phoneDigits } from './ui/otp.js';
import { createSnappPayLinkCard } from './ui/snapppay-link.js';
import { createStore } from './store.js';
import { installFoodDom, flushView, button, findAll } from './test-support/food-dom.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

test('digits: Persian and Arabic digits become plain, a pasted SMS gives the code, a phone gets its leading 0', () => {
  assert.equal(asciiDigits('۱۲۳٤٥٦'), '123456');
  assert.equal(otpDigits('کد تأیید اسنپ‌پی: ۱۲۳۴۵۶ . ممنون'), '123456');
  assert.equal(otpDigits('12 34'), '1234');
  assert.equal(otpDigits('1234567890'), '123456');
  assert.equal(phoneDigits('+98 912 123 4567'), '09121234567');
  assert.equal(phoneDigits('۰۹۱۲-۱۲۳-۴۵۶۷'), '09121234567');
  assert.equal(phoneDigits('9121234567'), '09121234567');
});

test('Snapp Pay card: the code field is the same node after redraws; a complete code signs in by itself', async t => {
  installFoodDom(t);
  const calls = [];
  const api = {
    async snappPayLogin(phone) { calls.push(['login', phone]); return { loginId: 'id-1', resendAfterS: 60, masked: '0912***4567' }; },
    async snappPayVerify(id, code) { calls.push(['verify', code]); return { status: 'linked', session: { access: 'a'.repeat(30), refresh: 'r'.repeat(20), expAt: Date.now() + 3600e3 }, phoneHint: '4567' }; },
  };
  const store = createStore(memoryStorage());
  const card = createSnappPayLinkCard({ api, store });
  const input = () => findAll(card.el, n => n.tagName === 'input')[0];
  input().value = '۰۹۱۲۱۲۳۴۵۶۷';
  await button(card.el, 'دریافت کد اسنپ‌پی').dispatch('click'); await flushView();
  assert.deepEqual(calls[0], ['login', '09121234567']);
  const code = input();
  card.draw(); card.draw();
  assert.equal(input(), code, 'redrawing must not replace the field the person is typing in');
  code.value = '۱۲۳۴۵۶';
  await code.dispatch('input'); await flushView();
  assert.deepEqual(calls[1], ['verify', '123456']);
  assert.ok(store.snappPaySession());
});

test('Snapp Pay card: a short code asks for all six digits and does not call the server', async t => {
  installFoodDom(t);
  let verifies = 0;
  const api = { async snappPayLogin() { return { loginId: 'id-1', resendAfterS: 60 }; }, async snappPayVerify() { verifies++; return {}; } };
  const card = createSnappPayLinkCard({ api, store: createStore(memoryStorage()) });
  const input = () => findAll(card.el, n => n.tagName === 'input')[0];
  input().value = '09121234567';
  await button(card.el, 'دریافت کد اسنپ‌پی').dispatch('click'); await flushView();
  input().value = '123';
  await button(card.el, 'ورود به اسنپ‌پی').dispatch('click'); await flushView();
  assert.equal(verifies, 0);
  assert.match(card.el.textContent, /کد شش‌رقمی پیامک را کامل بنویسید/);
});
