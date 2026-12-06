// Besrah toasts (ui/toast.js): pill first, then the card opens; update() swaps the title in place; life ends it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFoodDom, findAll, button } from './test-support/food-dom.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const titles = el => findAll(el, n => n.className === 'bt-toast__title' || n.className === 'bt-toast__title is-leaving');

test('tone and timing rules', async () => {
  const { toneOf, collapseAt } = await import('./ui/toast.js');
  assert.equal(toneOf('checkmark_circle_fill'), 'success');
  assert.equal(toneOf('heart_slash'), 'success');
  assert.equal(toneOf('ellipsis_bubble'), 'loading');
  assert.equal(toneOf('info_circle_fill'), 'info');
  assert.equal(toneOf('something_else'), 'info');
  assert.equal(collapseAt(3600), 2340);
  assert.equal(collapseAt(6000), 4600);
  assert.equal(collapseAt(2000), 1800, 'never folds back sooner than 1.8 s');
  assert.equal(collapseAt(0), 0, 'a toast without a life stays open');
});

test('the pill opens into a card, update() swaps the title in place, an action runs once and closes it', async t => {
  installFoodDom(t);
  const { toast, setToastHost } = await import('./ui/toast.js');
  const host = document.createElement('div');
  setToastHost(host);
  const handle = toast({ title: 'در حال فهم پرسش…', icon: 'ellipsis_bubble', life: 0 });
  const el = handle.el;
  assert.equal(host.children.length, 1);
  assert.equal(el.dataset.tone, 'loading');
  assert.equal(el.dataset.expanded, 'false', 'it starts as a pill');
  await wait(260);
  assert.equal(el.dataset.ready, 'true');
  assert.equal(el.dataset.expanded, 'false', 'nothing to say yet: it stays a pill');

  handle.update({ title: 'از بسراه بپرس', text: 'مسیر مترو را باز کردم.', icon: 'info_circle_fill', life: 0 });
  assert.equal(el.dataset.tone, 'info');
  assert.deepEqual(titles(el).map(n => n.textContent), ['در حال فهم پرسش…', 'از بسراه بپرس'], 'the old title leaves while the new one comes');
  await wait(200);
  assert.equal(el.dataset.expanded, 'true', 'with a text it opens into a card');
  assert.match(el.textContent, /مسیر مترو را باز کردم/);

  let undone = 0;
  const second = toast({ title: 'حذف شد', text: 'ایستگاه احمدآباد', icon: 'heart_slash', life: 0, action: 'برگرداندن', onAction: () => undone++ });
  await button(second.el, 'برگرداندن').dispatch('click', { stopPropagation() {} });
  assert.equal(undone, 1);
  assert.equal(second.el.dataset.exiting, 'true');
});

test('a toast with a life leaves by itself, and at most three stay on screen', async t => {
  installFoodDom(t);
  const { toast, setToastHost } = await import('./ui/toast.js');
  const host = document.createElement('div');
  setToastHost(host);
  const short = toast({ title: 'ذخیره شد', life: 400 });
  await wait(700);
  assert.equal(short.el.dataset.exiting, 'true');
  const many = [1, 2, 3, 4].map(i => toast({ title: `پیام ${i}`, life: 0 }));
  assert.equal(many[0].el.dataset.exiting, 'true', 'the oldest makes room');
  assert.notEqual(many[3].el.dataset.exiting, 'true');
});
