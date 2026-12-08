// The Besrah type wizard (owner 2026-12-08): one question at a time, Back steps back, the end reveals the two-word type.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProfileWizard, optionFromPrefs } from './ui/profile-wizard.js';
import { installFoodDom, flushView, findAll, button, byClass } from './test-support/food-dom.mjs';
import { QUESTIONS, fakeType } from './test-support/profile-questions.mjs';

const click = async node => { await node.listeners.get('click')({ type: 'click', target: node }); await flushView(); };
const option = (root, text) => findAll(root, n => n.className.split(' ').includes('pw-opt') && n.textContent === text)[0];
const title = w => byClass(w.el, 'pw-title')?.textContent;
const labelled = (root, label) => findAll(root, n => n.getAttribute?.('aria-label') === label)[0];

function wizard(t, { prefs = {}, save, startAt } = {}) {
  installFoodDom(t);
  // Reduced motion: no pauses, so every step happens at once.
  const mm = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => { if (mm) Object.defineProperty(globalThis, 'matchMedia', mm); else delete globalThis.matchMedia; });
  const saves = [], closes = [];
  const w = createProfileWizard({ questions: QUESTIONS, prefs, startAt,
    onSave: save ?? (async p => { saves.push(p); return fakeType(p); }), onClose: saved => closes.push(saved) });
  return { w, saves, closes };
}

test('it opens on a short intro, then asks one question at a time with a counter', async t => {
  const { w } = wizard(t);
  await flushView();
  assert.equal(w.step, 'intro');
  assert.match(w.el.textContent, /۶ پرسش کوتاه/);
  await click(button(w.el, 'شروع کنیم'));
  assert.equal(title(w), QUESTIONS.questions[0].title);
  assert.equal(byClass(w.el, 'pw__count').textContent, '۱ از ۸');
  assert.equal(findAll(w.el, n => n.className.split(' ').includes('pw-opt')).length, 3);
  assert.equal(w.el.dataset.section, 'trip');
});

test('picking an option marks it, sets its plain preference and moves on; skip and «قبلی» work', async t => {
  const { w, saves } = wizard(t, { startAt: 'first' });
  await flushView();
  const fast = option(w.el, 'زودتر رسیدن');
  await click(fast);
  assert.equal(fast.getAttribute('aria-checked'), 'true');
  assert.equal(title(w), QUESTIONS.questions[1].title);
  await click(button(w.el, 'رد کردن'));
  assert.equal(title(w), QUESTIONS.questions[2].title);
  assert.equal(w.el.dataset.section, 'daily');
  await click(button(w.el, 'قبلی')); await click(button(w.el, 'قبلی'));
  assert.equal(title(w), QUESTIONS.questions[0].title);
  assert.equal(option(w.el, 'زودتر رسیدن').getAttribute('aria-checked'), 'true', 'the earlier answer is still shown');
  assert.equal(button(w.el, 'بعدی').tagName, 'button');
  assert.deepEqual(w.answers, { trip_priority: 'time' });
  assert.equal(saves.length, 0, 'nothing is saved before the end or a close');
});

test('a changed answer replaces the plain preference of the earlier pick', async t => {
  const { w, saves } = wizard(t, { startAt: 'first', prefs: { transitPriority: 'time', foodBudgetToman: 150000 } });
  await flushView();
  assert.equal(option(w.el, 'زودتر رسیدن').getAttribute('aria-checked'), 'true', 'the older preference preselects its option');
  await click(option(w.el, 'پیاده‌روی کمتر'));
  for (let i = 0; i < 2; i++) await click(button(w.el, 'رد کردن'));
  await click(option(w.el, 'بیشتر؛ کیفیت مهم‌تر است'));
  await click(labelled(w.el, 'بستن'));
  assert.equal(saves.length, 1);
  assert.equal(saves[0].transitPriority, 'walk');
  assert.equal(saves[0].foodBudgetToman, undefined, '«بیشتر» has no budget cap');
  assert.deepEqual(saves[0].profileAnswers, { trip_priority: 'walk', food_budget: 'b_more' });
});

test('older single preferences match an option only when exactly one fits', () => {
  assert.equal(optionFromPrefs(QUESTIONS.questions[0], { transitPriority: 'cost' }), 'cost');
  assert.equal(optionFromPrefs(QUESTIONS.questions[1], { transitMaxWalkMin: 30 }), null);
  assert.equal(optionFromPrefs(QUESTIONS.questions[2], {}), null);
});

test('the whole run: favourites start from the food answer (max four), then one save and the reveal of the two-word type', async t => {
  const { w, saves, closes } = wizard(t, { startAt: 'first' });
  await flushView();
  for (const text of ['زودتر رسیدن', 'تا ۱۰ دقیقه', 'ربع ساعت زودتر آنجام', 'تا ۱۵۰ هزار', 'کافه و یک چیز سبک', 'کمترین قیمت']) await click(option(w.el, text));
  assert.equal(w.step, 'favs');
  const chip = text => findAll(w.el, n => n.className === 'pw-chip' && n.textContent === text)[0];
  assert.equal(chip('کافه').getAttribute('aria-pressed'), 'true', 'the food answer is the first favourite');
  for (const text of ['آجیل', 'نانوایی', 'سوپرمارکت']) await click(chip(text));
  await click(chip('پروتئین'));
  assert.equal(chip('پروتئین').getAttribute('aria-pressed'), 'false');
  assert.match(w.el.textContent, /حداکثر چهار دسته/);
  await click(button(w.el, 'بعدی'));
  assert.equal(w.step, 'shop');
  await click(option(w.el, 'تا ۱ میلیون تومان'));
  assert.equal(w.step, 'reveal');
  await flushView();
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0], { transitPriority: 'time', transitMaxWalkMin: 10, foodBudgetToman: 150000, shopPriority: 'price', shopBudgetToman: 1000000,
    foodPreferredVerticals: ['cafe', 'nuts', 'bakery', 'grocery'],
    profileAnswers: { trip_priority: 'time', walk_max: 'w10', appointment: 'early', food_budget: 'b150', food_style: 'cafe', shop_priority: 'price' } });
  assert.equal(findAll(w.el, n => n.className.startsWith('pw-name__w')).map(n => n.textContent).join(' و '), 'چابک و صرفه‌جو');
  assert.equal(findAll(w.el, n => n.className.split(' ').includes('pw-letter')).map(n => n.textContent).join(''), 'FEPXXX');
  assert.equal(findAll(w.el, n => n.className.split(' ').includes('pw-axis')).length, 6);
  assert.equal(byClass(w.el, 'pw-code').getAttribute('aria-label'), 'کد تیپ: F E P X X X');
  await click(button(w.el, 'عالی، تمام'));
  assert.deepEqual(closes, [true]);
  assert.equal(saves.length, 1, 'finishing after the reveal does not save twice');
});

test('if the type cannot be made, the answers stay and «دوباره» tries again', async t => {
  let fail = true; const tries = [];
  const { w } = wizard(t, { startAt: 'first', save: async p => { tries.push(p); if (fail) throw new Error('offline'); return fakeType(p); } });
  await flushView();
  await click(option(w.el, 'زودتر رسیدن'));
  for (let i = 0; i < 5; i++) await click(button(w.el, 'رد کردن'));
  await click(button(w.el, 'بعدی')); await click(button(w.el, 'بعدی'));
  await flushView();
  assert.match(w.el.textContent, /تیپ شما الان ساخته نشد/);
  fail = false;
  await click(button(w.el, 'دوباره')); await flushView();
  assert.equal(tries.length, 2);
  assert.match(w.el.textContent, /چابک و متعادل/);
});

test('phone Back steps back through the questions and closes from the intro; a close keeps what was answered', async t => {
  const { w, saves, closes } = wizard(t);
  await flushView();
  await click(button(w.el, 'شروع کنیم'));
  await click(option(w.el, 'هزینهٔ کمتر'));
  assert.equal(w.back(), true); await flushView();
  assert.equal(title(w), QUESTIONS.questions[0].title);
  assert.equal(w.back(), true); await flushView();
  assert.equal(w.step, 'intro');
  assert.equal(w.back(), false); await flushView();
  assert.deepEqual(closes, [true]);
  assert.deepEqual(saves[0].profileAnswers, { trip_priority: 'cost' });
  assert.equal(saves[0].transitPriority, 'cost');
});

test('closing without a change saves nothing', async t => {
  const { w, saves, closes } = wizard(t);
  await flushView();
  await click(labelled(w.el, 'بستن'));
  assert.equal(saves.length, 0); assert.deepEqual(closes, [false]);
});
