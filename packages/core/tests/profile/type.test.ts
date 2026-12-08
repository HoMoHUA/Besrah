// Besrah type v2 (owner 2026-12-08): six axes, a two-word Persian name, built only from stated answers.
import { describe, expect, it } from 'vitest';
import {
  answersFromPreferences, AXES, describeProfileType, encodeProfileType, nameOfStoredType, POLES, PROFILE_TYPE_PATTERN, QUESTIONS, questionnaire, storedFormOf, validAnswers,
} from '../../src/profile/type.js';

const all = (pick: (q: typeof QUESTIONS[number]) => string) => Object.fromEntries(QUESTIONS.map(q => [q.id, pick(q)]));

describe('profile type v2: questionnaire', () => {
  it('every axis is asked directly by at least two questions, and a middle answer still counts for it', () => {
    for (const axis of AXES) expect(QUESTIONS.filter(q => q.primary.includes(axis)).length, axis).toBeGreaterThanOrEqual(2);
    for (const q of QUESTIONS) for (const o of q.options) for (const axis of q.primary) expect(o.score[axis], `${q.id}.${o.id}.${axis}`).toBeTypeOf('number');
  });
  it('ids are unique, scores stay in [-1, 1], every option has text and an icon', () => {
    expect(new Set(QUESTIONS.map(q => q.id)).size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) {
      expect(new Set(q.options.map(o => o.id)).size).toBe(q.options.length);
      expect(q.options.length).toBeGreaterThanOrEqual(3);
      for (const o of q.options) {
        expect(o.text.length).toBeGreaterThan(1); expect(o.icon).toMatch(/^[a-z0-9_]+$/);
        for (const v of Object.values(o.score)) expect(Math.abs(v!)).toBeLessThanOrEqual(1);
      }
    }
  });
  it('each axis can reach both poles from the answers alone', () => {
    for (const axis of AXES) {
      const toward = (sign: number) => all(q => [...q.options].sort((a, b) => sign * ((b.score[axis] ?? 0) - (a.score[axis] ?? 0)))[0]!.id);
      const i = AXES.indexOf(axis);
      expect(encodeProfileType({ profileAnswers: toward(1) }).code[i], axis).toBe(POLES[axis].plus.letter);
      expect(encodeProfileType({ profileAnswers: toward(-1) }).code[i], axis).toBe(POLES[axis].minus.letter);
    }
  });
  it('the app copy carries no scores', () => {
    const q = questionnaire();
    expect(JSON.stringify(q)).not.toContain('score');
    expect(q.questions).toHaveLength(QUESTIONS.length);
    expect(q.axes.map(a => a.axis)).toEqual([...AXES]);
  });
});

describe('profile type v2: encoding', () => {
  it('nothing answered is XXXXXX, has no name and says so on every axis', () => {
    const t = encodeProfileType({});
    expect(t).toMatchObject({ version: 2, code: 'XXXXXX', name: '', complete: false, answered: 0 });
    expect(t.positions.every(p => p.source === 'not_stated')).toBe(true);
    expect(t.summary).toEqual([]);
  });
  it('the owner examples: a fast planner is «چابک و وقت‌شناس», a careful planner «حساس و وقت‌شناس»', () => {
    const fast = encodeProfileType({ profileAnswers: { trip_priority: 'time', route_tradeoff: 'faster', appointment: 'early', weekend: 'planned' } });
    expect(fast.name).toBe('چابک و وقت‌شناس');
    const careful = encodeProfileType({ profileAnswers: { new_place: 'reviews', buy_headphones: 'compare', lunch: 'compare', appointment: 'on_time', weekend: 'planned' } });
    expect(careful.name).toBe('حساس و وقت‌شناس');
    expect(careful.summary[0]).toBe(POLES.decide.plus.line);
  });
  it('a direct answer outweighs a side remark, and opposite direct answers cancel to the middle', () => {
    // walk_max w20 nudges pace +0.3; a direct «پیاده‌روی کمتر» (-1) wins.
    expect(encodeProfileType({ profileAnswers: { walk_max: 'w20', trip_priority: 'walk' } }).code[0]).toBe('R');
    // A lone side remark stays as weak as it is (0.3 → still leaning, not «100%»).
    const lone = encodeProfileType({ profileAnswers: { walk_max: 'w20' } }).axes[0]!;
    expect(lone).toMatchObject({ letter: 'F', strength: 30, poles: { plus: 'چابک', minus: 'آسوده' } });
    expect(encodeProfileType({ profileAnswers: { trip_priority: 'time', route_tradeoff: 'direct' } }).axes[0]).toMatchObject({ letter: 'M', word: 'متعادل' });
  });
  it('all-middle answers are «متعادل و همه‌فن‌حریف»; one leaning axis pairs with «متعادل»', () => {
    const middle = encodeProfileType({ profileAnswers: { trip_priority: 'balanced', usual_mode: 'mix', food_budget: 'b250', shop_priority: 'balanced' } });
    expect(middle.name).toBe('متعادل و همه‌فن‌حریف');
    expect(encodeProfileType({ profileAnswers: { shop_priority: 'price' } }).name).toBe('صرفه‌جو و متعادل');
  });
  it('the older single preferences still count, and a real answer replaces them', () => {
    const prefs = { foodBudgetToman: 250_000, transitPriority: 'time' as const, foodPreferredVerticals: ['cafe' as const], shopPriority: 'quality' as const };
    expect(answersFromPreferences(prefs)).toEqual({ trip_priority: 'time', food_budget: 'b250', food_style: 'cafe', shop_priority: 'quality' });
    expect(encodeProfileType(prefs).code).toBe('FQXXNX');
    expect(encodeProfileType({ ...prefs, profileAnswers: { trip_priority: 'walk' } }).code[0]).toBe('R');
    expect(answersFromPreferences({ transitMaxWalkMin: 3, foodBudgetToman: 5_000_000, foodPreferredVerticals: ['flowers', 'nuts'] })).toEqual({ walk_max: 'w5', food_budget: 'b_more', food_style: 'cook' });
  });
  it('a full random questionnaire spreads over many names and every pole word appears', () => {
    let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const names = new Set<string>(), words = new Set<string>();
    for (let i = 0; i < 4000; i++) {
      const t = encodeProfileType({ profileAnswers: all(q => q.options[Math.floor(rnd() * q.options.length)]!.id) });
      expect(t.complete).toBe(true); expect(PROFILE_TYPE_PATTERN.test(t.code)).toBe(true);
      names.add(t.name); t.name.split(' و ').forEach(w => words.add(w));
    }
    expect(names.size).toBeGreaterThan(80);
    for (const axis of AXES) { expect(words).toContain(POLES[axis].plus.word); expect(words).toContain(POLES[axis].minus.word); }
  });
});

describe('profile type v2: validation and stored codes', () => {
  it('accepts only known question/option pairs', () => {
    expect(validAnswers({ trip_priority: 'time' })).toEqual({ trip_priority: 'time' });
    for (const bad of [null, [], 'x', { trip_priority: 'teleport' }, { nope: 'time' }, { trip_priority: 1 }]) expect(validAnswers(bad)).toBeNull();
  });
  it('a stored code describes itself; strengths are not stored, so the name uses axis order', () => {
    expect(describeProfileType('FEPTNA')!.map(p => p.meaning)).toEqual(['رِتم: چابک', 'خرج: صرفه‌جو', 'برنامه: وقت‌شناس', 'جابه‌جایی: شهرنورد', 'کشف: کنجکاو', 'تصمیم: حساس']);
    expect(nameOfStoredType('MMPMMA')).toBe('وقت‌شناس و حساس');
    // With the stored axis numbers the name is the one the person saw, strongest first.
    const t = encodeProfileType({ profileAnswers: { usual_mode: 'metro', walk_max: 'w20', reorder: 'new', new_place: 'try_now' } });
    expect(t.name).toBe('کنجکاو و شهرنورد');
    expect(storedFormOf(t)).toBe('FXSTNG-54');
    expect(nameOfStoredType(storedFormOf(t))).toBe(t.name);
    expect(nameOfStoredType('FXSTNG-12')).toBe('چابک و خودجوش'); // 2 points at X: falls back to axis order
    expect(nameOfStoredType('XXXXXX-00')).toBe('');
    expect(nameOfStoredType(storedFormOf(encodeProfileType({ profileAnswers: { shop_priority: 'price' } })))).toBe('صرفه‌جو و متعادل');
    expect(nameOfStoredType('XXXXXX')).toBe('');
    for (const bad of ['', 'FEPTN', 'FEPTNAA', 'ZEPTNA', 'fepTNA', '2ACB', 7]) expect(describeProfileType(bad)).toBeNull();
  });
});
