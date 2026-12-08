// A small copy of the server's type questionnaire (packages/core/src/profile/type.ts) and a stand-in for its scoring,
// enough to drive the wizard and the profile card in tests.
export const QUESTIONS = { version: 2, questions: [
  { id: 'trip_priority', section: 'سفر', title: 'در یک مسیر شهری، کدام برایتان مهم‌تر است؟', options: [
    { id: 'time', text: 'زودتر رسیدن', icon: 'bolt', prefs: { transitPriority: 'time' } },
    { id: 'walk', text: 'پیاده‌روی کمتر', icon: 'sofa_fill', prefs: { transitPriority: 'walk' } },
    { id: 'cost', text: 'هزینهٔ کمتر', icon: 'creditcard_fill', prefs: { transitPriority: 'cost' } } ] },
  { id: 'walk_max', section: 'سفر', title: 'تا ایستگاه، حداکثر چقدر پیاده می‌روید؟', options: [
    { id: 'w5', text: 'نهایتاً ۵ دقیقه', icon: 'figure_walk', prefs: { transitMaxWalkMin: 5 } },
    { id: 'w10', text: 'تا ۱۰ دقیقه', icon: 'figure_walk', prefs: { transitMaxWalkMin: 10 } } ] },
  { id: 'appointment', section: 'روزمره', title: 'قرار ساعت ۹ دارید. معمولاً…', options: [
    { id: 'early', text: 'ربع ساعت زودتر آنجام', icon: 'alarm_fill' }, { id: 'loose', text: 'چند دقیقه این‌ور آن‌ور مهم نیست', icon: 'wind' } ] },
  { id: 'food_budget', section: 'غذا', title: 'برای یک وعده غذای بیرون، تا چقدر خرج می‌کنید؟', options: [
    { id: 'b150', text: 'تا ۱۵۰ هزار', icon: 'creditcard', prefs: { foodBudgetToman: 150000 } }, { id: 'b_more', text: 'بیشتر؛ کیفیت مهم‌تر است', icon: 'crown' } ] },
  { id: 'food_style', section: 'غذا', title: 'کدام بیشتر حال‌تان را خوب می‌کند؟', options: [
    { id: 'cafe', text: 'کافه و یک چیز سبک', icon: 'cup' }, { id: 'restaurant', text: 'یک غذای ایرانی درست و حسابی', icon: 'fork_knife' } ] },
  { id: 'shop_priority', section: 'خرید', title: 'در خرید اینترنتی، کدام مهم‌تر است؟', options: [
    { id: 'price', text: 'کمترین قیمت', icon: 'creditcard', prefs: { shopPriority: 'price' } }, { id: 'quality', text: 'کیفیت و برند', icon: 'crown', prefs: { shopPriority: 'quality' } } ] },
] };

const AXES = [['pace', 'رِتم', 'F', 'چابک', 'R', 'آسوده'], ['spend', 'خرج', 'E', 'صرفه‌جو', 'Q', 'کیفیت‌پسند'], ['plan', 'برنامه', 'P', 'وقت‌شناس', 'S', 'خودجوش'],
  ['mode', 'جابه‌جایی', 'T', 'شهرنورد', 'D', 'مستقل'], ['explore', 'کشف', 'N', 'کنجکاو', 'L', 'وفادار'], ['decide', 'تصمیم', 'A', 'حساس', 'G', 'قاطع']];
/** Same output shape as POST /app/api/profile/describe (v2); only pace, spend and plan react, which is all the tests need. */
export function fakeType(values = {}) {
  const a = values.profileAnswers ?? {};
  const pace = (a.trip_priority ?? values.transitPriority) === 'time' ? 1 : (a.trip_priority ?? values.transitPriority) === 'walk' ? -1 : null;
  const spend = values.shopPriority === 'price' ? 1 : values.shopPriority === 'quality' ? -1 : null;
  const plan = a.appointment === 'early' ? 1 : a.appointment === 'loose' ? -1 : null;
  const scores = [pace, spend, plan, null, null, null];
  const axes = AXES.map(([axis, title, plus, pw, minus, mw], i) => {
    const s = scores[i];
    const poles = { plus: pw, minus: mw };
    return s === null ? { axis, title, letter: 'X', word: '', line: null, score: 0, strength: 0, answered: 0, poles }
      : { axis, title, letter: s > 0 ? plus : minus, word: s > 0 ? pw : mw, line: `${title}: ${s > 0 ? pw : mw}`, score: s, strength: 100, answered: 1, poles };
  });
  const lean = axes.filter(x => x.letter !== 'X');
  const name = !lean.length ? '' : lean.length === 1 ? `${lean[0].word} و متعادل` : `${lean[0].word} و ${lean[1].word}`;
  const answered = Object.keys(a).length;
  return { version: 2, code: axes.map(x => x.letter).join(''), name, complete: answered === QUESTIONS.questions.length, answered, total: QUESTIONS.questions.length, axes,
    summary: lean.slice(0, 3).map(x => x.line), positions: axes.map(x => ({ dimension: x.axis, symbol: x.letter, meaning: `${x.title}: ${x.word || 'پاسخ داده نشده'}`, source: x.letter === 'X' ? 'not_stated' : 'stated', from: null })) };
}
