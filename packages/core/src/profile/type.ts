// Besrah type v2 (owner 2026-12-08): a six-letter code and a two-word Persian name («چابک و وقت‌شناس»), measured by a short
// step-by-step questionnaire instead of four single choices. Same rules as v1 (D17): it is built ONLY from what the person
// answered; nothing is inferred from browsing, orders, places or time; no sensitive category is a dimension; an axis
// nobody answered is "X", never a guess.
//
// Six bipolar axes. Every answer moves one or more axes by a value in [-1, 1]. An axis's score is the sum of what moved it
// divided by max(1, total weight): an answer to a question that asks about that axis weighs 1 (a middle answer counts as 0
// with weight 1), a side effect of an answer weighs its own size. So a lone side remark stays as weak as it is, a direct
// answer outweighs it, and several answers agree or cancel out. |score| < 0.2 is the middle (M). Each axis is asked
// directly by at least two questions.
//
//   1 pace     F چابک (arrive sooner)            R آسوده (comfort, less walking)
//   2 spend    E صرفه‌جو (lower cost)              Q کیفیت‌پسند (quality, pays for it)
//   3 plan     P وقت‌شناس (planned, early)         S خودجوش (last minute, goes with it)
//   4 mode     T شهرنورد (metro, bus, walking)     D مستقل (ride-hailing, door to door)
//   5 explore  N کنجکاو (new places and things)    L وفادار (the usual, the known)
//   6 decide   A حساس (compares, reads reviews)    G قاطع (decides fast)
import type { Preferences } from '../account/store.js';

export const PROFILE_TYPE_VERSION = 2 as const;
export const AXES = ['pace', 'spend', 'plan', 'mode', 'explore', 'decide'] as const;
export type Axis = typeof AXES[number];
type Score = Partial<Record<Axis, number>>;

interface Pole { letter: string; word: string; line: string }
export const POLES: Record<Axis, { title: string; plus: Pole; minus: Pole }> = {
  pace: { title: 'رِتم', plus: { letter: 'F', word: 'چابک', line: 'زودتر رسیدن برایتان از راحتی مسیر مهم‌تر است.' }, minus: { letter: 'R', word: 'آسوده', line: 'مسیر راحت و پیاده‌روی کم را به چند دقیقه زودتر رسیدن ترجیح می‌دهید.' } },
  spend: { title: 'خرج', plus: { letter: 'E', word: 'صرفه‌جو', line: 'قیمت را دقیق نگاه می‌کنید و برای ارزان‌تر کمی زحمت می‌کشید.' }, minus: { letter: 'Q', word: 'کیفیت‌پسند', line: 'برای کیفیت و راحتی حاضرید بیشتر بپردازید.' } },
  plan: { title: 'برنامه', plus: { letter: 'P', word: 'وقت‌شناس', line: 'از قبل برنامه می‌ریزید و زودتر از موعد می‌رسید.' }, minus: { letter: 'S', word: 'خودجوش', line: 'لحظه‌ای تصمیم می‌گیرید و با جریان روز پیش می‌روید.' } },
  mode: { title: 'جابه‌جایی', plus: { letter: 'T', word: 'شهرنورد', line: 'مترو، اتوبوس و پیاده‌روی بخشی از روزتان است.' }, minus: { letter: 'D', word: 'مستقل', line: 'تاکسی اینترنتی یا خودروی شخصی، از در تا در.' } },
  explore: { title: 'کشف', plus: { letter: 'N', word: 'کنجکاو', line: 'جای تازه و طعم تازه را دوست دارید امتحان کنید.' }, minus: { letter: 'L', word: 'وفادار', line: 'جای آشنا و سفارش همیشگی را به ریسک تازه ترجیح می‌دهید.' } },
  decide: { title: 'تصمیم', plus: { letter: 'A', word: 'حساس', line: 'پیش از انتخاب مقایسه می‌کنید و نظرها را می‌خوانید.' }, minus: { letter: 'G', word: 'قاطع', line: 'سریع تصمیم می‌گیرید و روی اولین گزینهٔ خوب می‌مانید.' } },
};
const MIDDLE_WORD = 'متعادل';

export interface QuestionOption { id: string; text: string; icon: string; score: Score; prefs?: Partial<Preferences> }
export interface Question { id: string; section: 'سفر' | 'غذا' | 'خرید' | 'روزمره'; title: string; hint?: string; primary: Axis[]; options: QuestionOption[] }

/** The questionnaire. Option ids are stable: stored answers refer to them. Texts may change without a new version. */
export const QUESTIONS: readonly Question[] = Object.freeze([
  { id: 'trip_priority', section: 'سفر', title: 'در یک مسیر شهری، کدام برایتان مهم‌تر است؟', primary: ['pace'], options: [
    { id: 'time', text: 'زودتر رسیدن', icon: 'bolt', score: { pace: 1 }, prefs: { transitPriority: 'time' } },
    { id: 'walk', text: 'پیاده‌روی کمتر', icon: 'sofa_fill', score: { pace: -1, mode: -0.3 }, prefs: { transitPriority: 'walk' } },
    { id: 'cost', text: 'هزینهٔ کمتر', icon: 'creditcard_fill', score: { pace: 0, spend: 0.5 }, prefs: { transitPriority: 'cost' } },
    { id: 'balanced', text: 'هر سه به یک اندازه', icon: 'wind', score: { pace: 0 }, prefs: { transitPriority: 'balanced' } },
  ] },
  { id: 'route_tradeoff', section: 'سفر', title: 'مسیر اول ۵ دقیقه زودتر می‌رساند ولی یک تعویض خط و ۱۰ دقیقه پیاده‌روی دارد؛ مسیر دوم مستقیم است.', primary: ['pace'], options: [
    { id: 'faster', text: 'مسیر اول؛ زودتر برسم', icon: 'bolt', score: { pace: 1 } },
    { id: 'direct', text: 'مسیر دوم؛ راحت و بی‌دردسر', icon: 'sofa_fill', score: { pace: -1 } },
    { id: 'seat', text: 'هر کدام که جای نشستن دارد', icon: 'bed_double_fill', score: { pace: -0.6 } },
    { id: 'depends', text: 'بستگی دارد چقدر عجله دارم', icon: 'timer', score: { pace: 0 } },
  ] },
  { id: 'walk_max', section: 'سفر', title: 'تا ایستگاه مترو یا اتوبوس، حداکثر چقدر پیاده می‌روید؟', primary: ['mode'], options: [
    { id: 'w5', text: 'نهایتاً ۵ دقیقه', icon: 'figure_walk', score: { mode: -0.8, pace: -0.4 }, prefs: { transitMaxWalkMin: 5 } },
    { id: 'w10', text: 'تا ۱۰ دقیقه', icon: 'figure_walk', score: { mode: -0.2 }, prefs: { transitMaxWalkMin: 10 } },
    { id: 'w15', text: 'تا ۱۵ دقیقه', icon: 'figure_walk', score: { mode: 0.4 }, prefs: { transitMaxWalkMin: 15 } },
    { id: 'w20', text: '۲۰ دقیقه و بیشتر هم مشکلی نیست', icon: 'figure_run', score: { mode: 0.8, pace: 0.3 }, prefs: { transitMaxWalkMin: 20 } },
  ] },
  { id: 'usual_mode', section: 'سفر', title: 'بیشتر روزها با چه چیزی در شهر جابه‌جا می‌شوید؟', primary: ['mode'], options: [
    { id: 'metro', text: 'مترو', icon: 'tram_fill', score: { mode: 1 } },
    { id: 'bus', text: 'اتوبوس', icon: 'bus_fill', score: { mode: 1, spend: 0.3 } },
    { id: 'ride', text: 'اسنپ یا تپسی', icon: 'car_fill', score: { mode: -1, spend: -0.4 } },
    { id: 'car', text: 'خودروی خودم', icon: 'car', score: { mode: -0.8, spend: -0.3 } },
    { id: 'mix', text: 'هر بار هر چه بهتر بود', icon: 'shuffle', score: { mode: 0 } },
  ] },
  { id: 'surge', section: 'سفر', title: 'تاکسی اینترنتی الان ۲۰٪ گران‌تر شده. چه می‌کنید؟', primary: ['spend'], options: [
    { id: 'pay_more', text: 'قیمت بالاتر پیشنهاد می‌دهم تا زودتر بیاید', icon: 'bolt', score: { spend: -0.8, pace: 0.7, mode: -0.3 } },
    { id: 'wait', text: 'چند دقیقه صبر می‌کنم تا ارزان شود', icon: 'hourglass', score: { spend: 0.8 } },
    { id: 'transit', text: 'می‌روم سراغ مترو یا اتوبوس', icon: 'tram_fill', score: { spend: 0.4, mode: 0.7 } },
    { id: 'move_pin', text: 'مبدأ را کمی جابه‌جا می‌کنم تا ارزان‌تر شود', icon: 'map', score: { spend: 0.8, decide: 0.4 } },
    { id: 'just_go', text: 'مهم نیست، درخواست می‌دهم', icon: 'paperplane_fill', score: { spend: -0.8, decide: -0.6, plan: -0.4, mode: -0.3 } },
  ] },
  { id: 'appointment', section: 'روزمره', title: 'قرار ساعت ۹ دارید. معمولاً…', primary: ['plan'], options: [
    { id: 'early', text: 'ربع ساعت زودتر آنجام', icon: 'alarm_fill', score: { plan: 1 } },
    { id: 'on_time', text: 'سر ساعت می‌رسم، نه زودتر نه دیرتر', icon: 'clock_fill', score: { plan: 0.6 } },
    { id: 'loose', text: 'چند دقیقه این‌ور آن‌ور مهم نیست', icon: 'wind', score: { plan: -0.6, pace: -0.3 } },
    { id: 'last_minute', text: 'لحظهٔ آخر راه می‌افتم و تند می‌روم', icon: 'figure_run', score: { plan: -1, pace: 0.4 } },
  ] },
  { id: 'weekend', section: 'روزمره', title: 'آخر هفتهٔ خوب برای شما یعنی…', primary: ['plan', 'explore'], options: [
    { id: 'planned', text: 'برنامه‌ای که از قبل چیده‌ام', icon: 'calendar', score: { plan: 1, explore: 0 } },
    { id: 'discover', text: 'یک جای تازه که تا حالا نرفته‌ام', icon: 'location_north_up_right_circle_fill', score: { explore: 1, plan: 0 } },
    { id: 'whatever', text: 'هر چه پیش آمد', icon: 'shuffle', score: { plan: -1, explore: 0.2 } },
    { id: 'home', text: 'خانه و استراحت', icon: 'house_fill', score: { explore: -0.6, pace: -0.5, plan: 0 } },
  ] },
  { id: 'food_budget', section: 'غذا', title: 'برای یک وعده غذای بیرون، معمولاً تا چقدر خرج می‌کنید؟', primary: ['spend'], options: [
    { id: 'b100', text: 'تا ۱۰۰ هزار تومان', icon: 'creditcard', score: { spend: 1 }, prefs: { foodBudgetToman: 100_000 } },
    { id: 'b150', text: 'تا ۱۵۰ هزار', icon: 'creditcard', score: { spend: 0.5 }, prefs: { foodBudgetToman: 150_000 } },
    { id: 'b250', text: 'تا ۲۵۰ هزار', icon: 'creditcard', score: { spend: 0 }, prefs: { foodBudgetToman: 250_000 } },
    { id: 'b400', text: 'تا ۴۰۰ هزار', icon: 'creditcard_fill', score: { spend: -0.6 }, prefs: { foodBudgetToman: 400_000 } },
    { id: 'b_more', text: 'بیشتر؛ کیفیت مهم‌تر است', icon: 'crown', score: { spend: -1 } },
  ] },
  { id: 'food_style', section: 'غذا', title: 'کدام بیشتر حال‌تان را خوب می‌کند؟', primary: ['explore'], options: [
    { id: 'restaurant', text: 'یک غذای ایرانی درست و حسابی', icon: 'fork_knife', score: { explore: -0.3 } },
    { id: 'fast_food', text: 'فست‌فود، سریع و خوشمزه', icon: 'flame_fill', score: { explore: 0, pace: 0.3, decide: -0.3 } },
    { id: 'cafe', text: 'کافه و یک چیز سبک', icon: 'cup', score: { explore: 0.4 } },
    { id: 'sweets', text: 'شیرینی و دسر', icon: 'gift_fill', score: { explore: 0.2 } },
    { id: 'cook', text: 'خرید مواد و آشپزی در خانه', icon: 'basket', score: { explore: -0.2, spend: 0.4, plan: 0.3 } },
  ] },
  { id: 'new_place', section: 'غذا', title: 'یک رستوران تازه نزدیک شما باز شده…', primary: ['explore', 'decide'], options: [
    { id: 'try_now', text: 'همین امشب امتحانش می‌کنم', icon: 'wand_and_stars', score: { explore: 1, decide: -0.6, plan: -0.3 } },
    { id: 'reviews', text: 'اول نظرها و امتیازش را می‌خوانم', icon: 'magnifyingglass', score: { explore: 0.3, decide: 1 } },
    { id: 'friends', text: 'صبر می‌کنم یکی از دوستان برود', icon: 'person_2_fill', score: { explore: -0.3, decide: 0.2 } },
    { id: 'usual', text: 'جای همیشگی خودم بهتر است', icon: 'heart_fill', score: { explore: -1, decide: -0.3 } },
  ] },
  { id: 'reorder', section: 'غذا', title: 'وقتی غذا سفارش می‌دهید، بیشتر…', primary: ['explore'], options: [
    { id: 'same', text: 'همان سفارش همیشگی', icon: 'repeat', score: { explore: -1, decide: -0.4 } },
    { id: 'new', text: 'هر بار یک چیز تازه', icon: 'shuffle', score: { explore: 1, plan: -0.2 } },
    { id: 'deals', text: 'اول تخفیف‌ها را نگاه می‌کنم', icon: 'gift_fill', score: { explore: 0, spend: 0.6, decide: 0.2 } },
    { id: 'rating', text: 'بالاترین امتیاز اطرافم', icon: 'star_fill', score: { explore: 0, decide: 0.5, spend: -0.5 } },
  ] },
  { id: 'lunch', section: 'غذا', title: 'ظهر است و گرسنه‌اید. چطور انتخاب می‌کنید؟', primary: ['decide'], options: [
    { id: 'nearest', text: 'اولین جای خوب نزدیکم', icon: 'location_north_up_right_circle_fill', score: { decide: -1, pace: 0.3, plan: -0.4 } },
    { id: 'compare', text: 'چند منو را کنار هم مقایسه می‌کنم', icon: 'list_bullet', score: { decide: 1 } },
    { id: 'known', text: 'از قبل می‌دانم چه می‌خواهم', icon: 'flag_fill', score: { decide: -0.7, plan: 0.6 } },
    { id: 'cheap_good', text: 'ارزان‌ترین گزینه‌ای که امتیاز خوبی دارد', icon: 'star_fill', score: { decide: 0.4, spend: 0.5 } },
  ] },
  { id: 'shop_priority', section: 'خرید', title: 'در خرید اینترنتی، کدام مهم‌تر است؟', primary: ['spend'], options: [
    { id: 'price', text: 'کمترین قیمت', icon: 'creditcard', score: { spend: 1 }, prefs: { shopPriority: 'price' } },
    { id: 'quality', text: 'کیفیت و برند', icon: 'crown', score: { spend: -1 }, prefs: { shopPriority: 'quality' } },
    { id: 'installment', text: 'قسطی بودن', icon: 'calendar', score: { spend: 0.2, plan: 0.3 }, prefs: { shopPriority: 'installment' } },
    { id: 'balanced', text: 'تعادل قیمت و کیفیت', icon: 'wind', score: { spend: 0 }, prefs: { shopPriority: 'balanced' } },
  ] },
  { id: 'buy_headphones', section: 'خرید', title: 'می‌خواهید هدفون بخرید. چطور انتخاب می‌کنید؟', primary: ['decide'], options: [
    { id: 'compare', text: 'چند فروشگاه را مقایسه می‌کنم و نظرها را می‌خوانم', icon: 'list_bullet', score: { decide: 1 } },
    { id: 'brand', text: 'برندی که می‌شناسم را برمی‌دارم', icon: 'bookmark_fill', score: { decide: -0.6, explore: -0.6, spend: -0.5 } },
    { id: 'first_good', text: 'اولین گزینهٔ خوب را می‌خرم', icon: 'hand_thumbsup_fill', score: { decide: -1, pace: 0.3, plan: -0.3 } },
    { id: 'wait_sale', text: 'صبر می‌کنم تا تخفیف بخورد', icon: 'hourglass', score: { decide: 0.2, spend: 0.7, plan: 0.4 } },
  ] },
] satisfies Question[]);

/** Answers: question id → option id. Unknown questions or options are rejected by validation, never guessed. */
export type ProfileAnswers = Record<string, string>;
const OPTION = new Map(QUESTIONS.flatMap(q => q.options.map(o => [`${q.id}:${o.id}`, { q, o }] as const)));
export function validAnswers(input: unknown): ProfileAnswers | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: ProfileAnswers = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v !== 'string' || !OPTION.has(`${k}:${v}`)) return null;
    out[k] = v;
  }
  return out;
}

/** Answers from the older single preferences, so a person who set them on the profile page is not asked from zero. */
export function answersFromPreferences(p: Preferences): ProfileAnswers {
  const a: ProfileAnswers = {};
  if (p.transitPriority) a.trip_priority = p.transitPriority;
  if (typeof p.transitMaxWalkMin === 'number') a.walk_max = p.transitMaxWalkMin <= 7 ? 'w5' : p.transitMaxWalkMin <= 12 ? 'w10' : p.transitMaxWalkMin <= 17 ? 'w15' : 'w20';
  if (typeof p.foodBudgetToman === 'number') a.food_budget = p.foodBudgetToman <= 100_000 ? 'b100' : p.foodBudgetToman <= 150_000 ? 'b150' : p.foodBudgetToman <= 250_000 ? 'b250' : p.foodBudgetToman <= 400_000 ? 'b400' : 'b_more';
  const style = (p.foodPreferredVerticals ?? []).map(v => (v === 'bakery' ? 'cafe' : ['grocery', 'produce', 'protein', 'nuts'].includes(v) ? 'cook' : v))
    .find(v => ['restaurant', 'fast_food', 'cafe', 'sweets', 'cook'].includes(v));
  if (style) a.food_style = style;
  if (p.shopPriority) a.shop_priority = p.shopPriority;
  return a;
}

export interface AxisResult { axis: Axis; title: string; letter: string; word: string; line: string | null; score: number; strength: number; answered: number;
  /** Both pole words, so a meter can name its two ends (plus first). */
  poles: { plus: string; minus: string } }
export interface ProfileType {
  version: typeof PROFILE_TYPE_VERSION; code: string; name: string; complete: boolean; answered: number; total: number;
  axes: AxisResult[]; summary: string[];
  /** Same shape as v1 positions, so the stored-code view keeps working. */
  positions: { dimension: Axis; symbol: string; meaning: string; source: 'stated' | 'not_stated'; from: string | null }[];
}

const MIDDLE = 0.2;
const round2 = (x: number) => Math.round(x * 100) / 100;

/** The type from the answers (stated answers first; the older preferences fill only questions not answered). */
export function encodeProfileType(values: Preferences & { profileAnswers?: ProfileAnswers }): ProfileType {
  const answers = { ...answersFromPreferences(values), ...(validAnswers(values.profileAnswers) ?? {}) };
  const sum: Record<Axis, number> = { pace: 0, spend: 0, plan: 0, mode: 0, explore: 0, decide: 0 };
  const weight: Record<Axis, number> = { pace: 0, spend: 0, plan: 0, mode: 0, explore: 0, decide: 0 };
  const count: Record<Axis, number> = { pace: 0, spend: 0, plan: 0, mode: 0, explore: 0, decide: 0 };
  for (const [qid, oid] of Object.entries(answers)) {
    const hit = OPTION.get(`${qid}:${oid}`); if (!hit) continue;
    for (const [axis, v] of Object.entries(hit.o.score) as [Axis, number][]) {
      const w = hit.q.primary.includes(axis) ? 1 : Math.abs(v);
      if (w === 0) continue;
      sum[axis] += v; weight[axis] += w; count[axis] += 1;
    }
  }
  const axes: AxisResult[] = AXES.map(axis => {
    const P = POLES[axis];
    const poles = { plus: P.plus.word, minus: P.minus.word };
    if (!weight[axis]) return { axis, title: P.title, letter: 'X', word: '', line: null, score: 0, strength: 0, answered: 0, poles };
    const score = Math.max(-1, Math.min(1, sum[axis] / Math.max(1, weight[axis])));
    const pole = score >= MIDDLE ? P.plus : score <= -MIDDLE ? P.minus : null;
    return { axis, title: P.title, letter: pole?.letter ?? 'M', word: pole?.word ?? MIDDLE_WORD, line: pole?.line ?? null, score: round2(score), strength: Math.round(Math.abs(score) * 100), answered: count[axis], poles };
  });
  // The name: the two most pronounced axes, strongest first (ties: the order of the axes). Fewer than two leaning axes
  // fill with «متعادل»; nothing answered has no name.
  const leaning = axes.filter(a => a.letter !== 'M' && a.letter !== 'X').sort((a, b) => b.strength - a.strength || AXES.indexOf(a.axis) - AXES.indexOf(b.axis));
  const anyAnswer = axes.some(a => a.letter !== 'X');
  const words = leaning.slice(0, 2).map(a => a.word);
  const name = !anyAnswer ? '' : words.length === 2 ? `${words[0]} و ${words[1]}` : words.length === 1 ? `${words[0]} و ${MIDDLE_WORD}` : `${MIDDLE_WORD} و همه‌فن‌حریف`;
  const total = QUESTIONS.length, answered = QUESTIONS.filter(q => answers[q.id]).length;
  return {
    version: PROFILE_TYPE_VERSION, code: axes.map(a => a.letter).join(''), name, complete: answered === total, answered, total, axes,
    summary: leaning.slice(0, 3).map(a => a.line!).filter(Boolean),
    positions: axes.map(a => ({ dimension: a.axis, symbol: a.letter, meaning: a.letter === 'X' ? `${a.title}: پاسخ داده نشده` : `${a.title}: ${a.word}`, source: a.letter === 'X' ? 'not_stated' : 'stated', from: a.letter === 'X' ? null : 'profileAnswers' })),
  };
}

export const PROFILE_TYPE_PATTERN = /^[FRMX][EQMX][PSMX][TDMX][NLMX][AGMX]$/;

/** Meaning of a stored v2 code (letters only; the strengths are not stored). */
export function describeProfileType(code: unknown): ProfileType['positions'] | null {
  if (typeof code !== 'string' || !PROFILE_TYPE_PATTERN.test(code)) return null;
  return AXES.map((axis, i) => {
    const P = POLES[axis], letter = code[i]!;
    const word = letter === P.plus.letter ? P.plus.word : letter === P.minus.letter ? P.minus.word : letter === 'M' ? MIDDLE_WORD : null;
    return { dimension: axis, symbol: letter, meaning: word ? `${P.title}: ${word}` : `${P.title}: پاسخ داده نشده`, source: word ? 'stated' : 'not_stated', from: null };
  });
}

/** The account keeps only the code plus which two axes make the name (their 1-based numbers, 0 = none), e.g. "FXSTNG-54":
 *  the strengths are not stored, so without them the name could not be told again. */
export const PROFILE_TYPE_STORED = /^[FRMX][EQMX][PSMX][TDMX][NLMX][AGMX]-[0-6]{2}$/;
export function storedFormOf(t: Pick<ProfileType, 'code' | 'axes' | 'name'>): string {
  const leaning = t.axes.filter(a => a.letter !== 'M' && a.letter !== 'X').sort((a, b) => b.strength - a.strength || AXES.indexOf(a.axis) - AXES.indexOf(b.axis));
  const n = (k: number) => (leaning[k] ? AXES.indexOf(leaning[k]!.axis) + 1 : 0);
  return `${t.code}-${n(0)}${n(1)}`;
}

/** The name of a stored code. With the stored axis numbers it is the same name the person saw; a bare code (or numbers that
 *  do not point at a leaning letter) falls back to the first two leaning axes in axis order. */
export function nameOfStoredType(stored: string): string {
  const code = stored.slice(0, 6), pos = describeProfileType(code); if (!pos) return '';
  if (!pos.some(p => p.symbol !== 'X')) return '';
  const wordAt = (i: number) => (i >= 0 && i < 6 && pos[i]!.symbol !== 'M' && pos[i]!.symbol !== 'X' ? pos[i]!.meaning.split(': ')[1]! : null);
  const leaningInOrder = pos.map((_, i) => wordAt(i)).filter((w): w is string => Boolean(w));
  let words = leaningInOrder.slice(0, 2);
  if (PROFILE_TYPE_STORED.test(stored)) {
    const picked = [Number(stored[7]) - 1, Number(stored[8]) - 1].filter(i => i >= 0).map(wordAt);
    if (picked.every(Boolean) && picked.length === Math.min(2, leaningInOrder.length)) words = picked as string[];
  }
  return words.length >= 2 ? `${words[0]} و ${words[1]}` : words.length === 1 ? `${words[0]} و ${MIDDLE_WORD}` : `${MIDDLE_WORD} و همه‌فن‌حریف`;
}

/** The questionnaire as the app shows it: texts, icons and the plain preference an answer sets; no scores. */
export function questionnaire() {
  return { version: PROFILE_TYPE_VERSION, axes: AXES.map(a => ({ axis: a, title: POLES[a].title, plus: { letter: POLES[a].plus.letter, word: POLES[a].plus.word }, minus: { letter: POLES[a].minus.letter, word: POLES[a].minus.word } })),
    questions: QUESTIONS.map(q => ({ id: q.id, section: q.section, title: q.title, ...(q.hint ? { hint: q.hint } : {}), options: q.options.map(o => ({ id: o.id, text: o.text, icon: o.icon, ...(o.prefs ? { prefs: o.prefs } : {}) })) })) };
}
