// The weekly routine's one question a day: «امروز ناهار با خودت آوردی؟» at the right moment, for the place the person said
// they are at on that day. «آوردم» ends it for today; «نه، غذا پیدا کن» opens Besfood at that place with the person's own
// preferred dishes, cheapest first; «امروز نپرس» stays quiet until tomorrow. Nothing leaves the device.
import { h } from './dom.js';
import { MEALS } from '../store.js';

const WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
export const weekdayName = d => WEEKDAYS[d] ?? '';
/** Iranian week day for a date: Saturday = 0 … Friday = 6. */
export const iranDay = date => (date.getDay() + 1) % 7;
const minutes = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const pad = n => String(n).padStart(2, '0');
export const dateKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
// The question comes from three hours before the meal until one hour after it (lunch at 13:00 → 10:00–14:00).
export const ASK_BEFORE_MIN = 180, ASK_AFTER_MIN = 60;

/**
 * The meal to ask about now, or null. Only meals the person put in their routine for today, at a saved place, inside the
 * asking window, and not answered today. When two windows overlap the nearer meal wins.
 */
export function duePrompt(routine, places, answer, now = new Date()) {
  if (!routine?.ask || !Array.isArray(routine.blocks)) return null;
  const day = iranDay(now), at = now.getHours() * 60 + now.getMinutes(), key = dateKey(now);
  let best = null;
  for (const b of routine.blocks) {
    if (!b.days.includes(day)) continue;
    const place = places.find(p => p.id === b.placeId);
    if (!place) continue;
    for (const meal of b.meals) {
      const t = minutes(routine.times?.[meal] ?? '12:00');
      if (at < t - ASK_BEFORE_MIN || at > t + ASK_AFTER_MIN) continue;
      const answerKey = `${key}:${meal}`;
      if (answer(answerKey)) continue;
      const gap = Math.abs(t - at);
      if (!best || gap < best.gap) best = { meal, mealName: MEALS[meal], place, day, dayName: weekdayName(day), key: answerKey, prefs: routine.prefs?.[meal] ?? [], budget: routine.budget?.[meal] ?? null, gap };
    }
  }
  if (!best) return null;
  const { gap: _gap, ...prompt } = best;
  return prompt;
}

/** The question as a small dialog over the page. Returns { el, close } or null when there is nothing to ask. */
export function showRoutinePrompt({ store, actions, now = new Date(), host = globalThis.document?.body }) {
  if (store.assistantPrompts?.() && globalThis.document?.querySelector?.('.bi-host[data-meals="active"]:not([hidden])')) return null;
  const p = duePrompt(store.routine(), store.places(), k => store.routineAnswer(k), now);
  if (!p || !host) return null;
  const opener = globalThis.document?.activeElement ?? null;
  const close = () => { if (typeof el.remove === 'function') el.remove(); else el.parentNode?.removeChild?.(el); globalThis.document?.removeEventListener?.('keydown', onKey); opener?.focus?.(); };
  const answer = a => { store.answerRoutine(p.key, a); close(); };
  const onKey = e => { if (e.key === 'Escape') answer('skip'); };
  const title = h('h2', { class: 'rt-ask__title', id: 'rt-ask-title', text: `${p.mealName} امروز را با خودتان آورده‌اید؟` });
  const brought = h('button', { type: 'button', class: ['cm-btn'], onClick: () => answer('brought') }, 'بله، آورده‌ام');
  const el = h('div', { class: 'rt-ask', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rt-ask-title' },
    h('div', { class: 'rt-ask__card cm-card' },
      h('p', { class: 'rt-ask__when', text: `${p.dayName}، ${p.mealName} در «${p.place.title}»` }),
      title,
      p.prefs.length ? h('p', { class: 'rt-ask__prefs', text: `ترجیح شما: ${p.prefs.join('، ')}` }) : null,
      h('div', { class: 'rt-ask__actions' },
        brought,
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => {
          answer('order');
          actions.go('food', { q: p.prefs[0] ?? '', place: { lat: p.place.lat, lon: p.place.lon, title: p.place.title }, meal: p.meal, alternatives: p.prefs, budget: p.budget, view: 'items' });
        } }, 'نه، غذا پیدا کن'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'rt-ask__later'], onClick: () => answer('skip') }, 'امروز نپرس'))));
  host.append(el);
  globalThis.document?.addEventListener?.('keydown', onKey);
  brought.focus?.();
  return { el, close, prompt: p };
}
