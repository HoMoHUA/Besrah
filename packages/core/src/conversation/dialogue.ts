import { amounts, normalize, type AskParams } from '../ask/parse.js';
import { normalizeFa } from '../food/search.js';
import type { FoodVerticalFilter } from '../food/verticals.js';
import type { AssistantPrefs } from '../account/assistant.js';

export type Scope = 'basket' | 'per_person' | 'unresolved';
export interface Line { q: string; quantity: number }
export interface FoodState {
  lines: Line[];
  vertical?: FoodVerticalFilter;
  people: number;
  budget?: number;
  pending?: number;
  scope: Scope;
  order: 'price' | 'distance' | 'balanced';
  omit: string[];
  restriction?: boolean;
  provider?: 's' | 't';
  strictLess?: boolean;
  disregardProfileBudget?: boolean;
  explicitQuantity?: boolean;
}
export function emptyState(): FoodState {
  return { lines: [], people: 1, scope: 'unresolved', order: 'balanced', omit: [] };
}
const digits: Record<string, number> = {'یک':1,'یه':1,'دو':2,'سه':3,'چهار':4,'پنج':5,'شش':6,'هفت':7,'هشت':8,'نه':9,'ده':10};
const count = (token: string) => Object.hasOwn(digits,token) ? digits[token] : Number(token);
const number = '(\\d+|یک|یه|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده)';
const persons = new RegExp('(?:^| )' + number + ' *نفر(?:ه|ی)?(?: |$)');
const quantity = new RegExp('^' + number + ' *(?:تا|عدد) +');
const prices = /(?:زیر|تا |کمتر از|حداکثر|نفری|بودجه|zire|toman|تومن|تومان|هزار|میلیون)/;
const unit = /(?:^| )(?:هزار|میلیون|تومن|تومان|toman|hezar|k)(?: |$)/;
export function isFollowUp(text: string) {
  const t = normalize(text);
  return persons.test(t) || prices.test(t) || /نفری یکی|هر نفر یکی|یک عدد برای همه|برای هر نفر|همه پلتفرم|جفت|هردو|هر دو|برای همه|نزدیک|ارزون|ارزان|بدون|نداشته|نمی خوام|جمعا|همون|^بله$|^نه$|قبلی|حذف سقف|تپسی فود|اسنپ فود/.test(t);
}

export function advance(prior: FoodState, message: string, params: AskParams, lines?: Line[]) {
  const t = normalize(message);
  const state = structuredClone(prior);
  let ask = '';
  const n = t.match(persons)?.[1];
  if (n || /دوتامون|جفتمون|جفت مون/.test(t)) {
    const people = n ? count(n) : 2;
    if (people < 1 || people > 12) return {state: prior, ask: 'تعداد نفرات را از ۱ تا ۱۲ وارد کنید.'};
    state.people = people;
  }
  if (!/(?:نفری|هر نفر) یکی/.test(t) && /نفری|هر نفر|برای هر نفر/.test(t)) state.scope = 'per_person';
  else if (!t.includes('یک عدد برای همه') && /جفت|هر دو|هردو|جمعا|مجموع|برای همه|کل سبد|روی هم/.test(t)) state.scope = 'basket';
  if (/نزدیک|nazdik/.test(t) || params.near) state.order = 'distance';
  if (/ارزون|ارزان|اقتصادی/.test(t)) state.order = 'price';
  if (/تپسی ?فود/.test(t)) state.provider = 't';
  if (/اسنپ ?فود/.test(t)) state.provider = 's';
  if (/همه پلتفرم/.test(t)) delete state.provider;
  const exclusion = t.match(/بدون +([^ ]+)/)?.[1] ?? t.match(/([^ ]+) (?:هم )?(?:نداشته|نمی خوام|نمیخوام)/)?.[1];
  if (exclusion && !state.omit.includes(exclusion)) {
    if (state.omit.length >= 8) return {state:prior, ask:'برای محدودیت‌های بیشتر، گفت‌وگوی تازه‌ای شروع کنید.'};
    state.omit.push(exclusion);
  }
  if (/حساسیت|الرژی|آلرژی|بدون |نداشته|ممنوع|گلوتن|وگان|گیاه ?خوار/.test(t)) state.restriction = true;
  if (lines) {
    state.lines = lines;
    state.explicitQuantity = true;
    state.vertical = 'all';
  } else if (!exclusion && (params.q || params.vertical || /^جستجو /.test(t))) {
    const dishes = t.split(/ +و +/).map(x => x.trim());
    const parsed: Line[] = [];
    for (const part of dishes) {
      const match = part.match(quantity) ?? (dishes.length > 1 ? part.match(new RegExp('^' + number + ' +')) : null);
      if (!match && dishes.length === 1) continue;
      if (!match && /^(?:برای |نفری |تا |ارزان|نزدیک|بودجه|زیر )/.test(part)) continue;
      if (/(?:هزار|میلیون|تومان|تومن) *$/.test(part) && !part.includes(' زیر ') && !part.includes(' تا ')) continue;
      const title = normalizeFa(part.slice(match?.[0].length ?? 0).split(/ (?:با بودجه|زیر|تا |برای |می خوام|میخوام|حداکثر)/)[0]);
      if (title && !/^(?:نفر|هزار|میلیون|برای|زیر|تا)( |$)/.test(title)) parsed.push({q:title,quantity:match ? count(match[1]) : 1});
    }
    const ingredient = t.match(/(?:خمیر|پنیر|سس|نان|پودر) پیتزا/)?.[0];
    const direct = t.startsWith('جستجو ') ? t.slice(6).trim().split(/ (?:زیر|تا |برای )/)[0] : undefined;
    // Keep an explicit menu qualifier. A generic pizza should not satisfy «پیتزا پپرونی».
    const suffix = params.q && t.startsWith(params.q+' ') ? t.slice(params.q.length+1)
      .split(/(?:^| )(?:زیر|تا|برای|نفری|با بودجه|می خوام|میخوام|حداکثر|نزدیک|اسنپ|تپسی|ارزون|ارزان|پیدا|خوب|با کیفیت|کمتر از|از|\d+)(?: |$)/)[0].trim() : '';
    const term = ingredient ?? direct ?? (suffix ? params.q+' '+suffix : params.q);
    if (term && term.length>60) return {state:prior, ask:'نام کوتاه‌تری برای غذا بنویسید.'};
    if (parsed.length > 6 || parsed.some(l => l.quantity < 1 || l.quantity > 12 || l.q.length > 60)) {
      return {state:prior, ask:'حداکثر شش قلم و ۱۲ عدد از هر قلم قابل بررسی است.'};
    }
    if (parsed.length || term) {
      if (new Set(parsed.map(l=>l.q)).size!==parsed.length) return {state:prior,ask:'تعداد هر قلم را یکجا بنویسید.'};
      state.explicitQuantity=parsed.length>0;
      state.lines = parsed.length ? parsed : [{q:term!, quantity:1}];
      state.vertical = 'all';
    } else if (!state.lines.length || params.vertical !== 'meals') {
      state.lines = []; state.vertical = params.vertical;
    }
  }
  if (state.lines.length===1 && /(?:نفری|هر نفر) یکی|یک عدد برای همه/.test(t)) {
    state.lines[0].quantity=t.includes('یک عدد برای همه') ? 1 : state.people;
    state.explicitQuantity=true;
  }
  if (/حذف سقف/.test(t)) {
    state.disregardProfileBudget=true;
    delete state.budget; delete state.pending;
  } else if (state.pending && /^(بله|اره|آره|درسته|تایید)$/.test(t)) {
    state.budget = state.pending; delete state.pending;
  } else {
    const moneyText = t.replace(persons, ' ').replace(/(\d+) *(?:تا|عدد) +(?=[^\d ])/g,' ');
    const found = amounts(moneyText);
    const short = moneyText.match(/(?:زیر|تا|نفری|حداکثر|بودجه|zire) +(\d{1,3})(?: |$)/);
    const value = found[0] ?? (short && !unit.test(moneyText) ? Number(short[1])*1000 : undefined);
    if (found.length > 1 || /ریال/.test(t)) ask = 'یک سقف مشخص به تومان بنویسید.';
    else if (value) {
      state.strictLess = /زیر|کمتر از|zire/.test(t);
      if (!/(هزار|میلیون|hezar|million|\d{4,}|\d+ *k)/.test(moneyText)) state.pending = value;
      else { state.budget = value; delete state.pending; }
    } else if (/\d/.test(moneyText) && prices.test(moneyText)) ask = 'مبلغ دقیق را با واحد تومان بنویسید.';
  }
  if (ask) return {state:prior,ask};
  if (state.pending) ask = 'منظورتان ' + state.pending.toLocaleString('fa-IR') + ' تومان است؟';
  else if (state.budget && state.scope === 'unresolved' && state.people > 1) ask = 'این بودجه برای همه است یا برای هر نفر؟';
  return {state,ask};
}

// Never copy a preference into session state. Revocation affects the next decision.
export function budgetOf(state: FoodState, prefs: AssistantPrefs) {
  const amount = state.budget ?? (state.disregardProfileBudget ? undefined : prefs.foodBudgetToman);
  if (!amount) return null;
  const per = !!state.budget && state.scope === 'per_person';
  const multiplier = per ? state.people : 1;
  return { amountToman: amount, source: state.budget ? 'conversation' : 'profile',
    scope: per ? 'per_person' : 'basket', ceiling: (amount - (state.strictLess && state.budget ? 1 : 0)) * multiplier };
}
