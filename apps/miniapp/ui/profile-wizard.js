// The Jorin type wizard (owner 2026-12-08): the profile questions one at a time instead of one long page of chips.
// Each step floats in, the icons of the current section drift behind it, and the end reveals the six-letter code and
// the two-word name («چابک و وقت‌شناس»). Answers are a draft until the end (or a close), then saved once. Every step
// can be skipped; nothing is inferred from anything but the answers. With reduced motion every animation and pause is off.
import { h, icon, reducedMotion, trapFocus } from './dom.js';
import { fa } from '../format.js';

const SECTION_KEY = { 'سفر': 'trip', 'روزمره': 'daily', 'غذا': 'food', 'خرید': 'shop' };
const SECTION = {
  trip: ['سفر', 'tram_fill'], daily: ['روزمره', 'calendar'], food: ['غذا', 'fork_knife'], shop: ['خرید', 'bag_fill'], tune: ['تنظیم دقیق', 'wand_and_stars'],
};
// Background icons, hand-placed around the edges (x%, y%, seconds per drift) so they never sit under the question.
const FLOATERS = [
  ['trip', 'tram_fill', 7, 13, 9], ['trip', 'bus_fill', 84, 9, 11], ['trip', 'figure_walk', 90, 44, 10],
  ['daily', 'alarm_fill', 5, 52, 12], ['daily', 'sun_max_fill', 70, 4, 13], ['daily', 'calendar', 12, 88, 10.5],
  ['food', 'fork_knife', 86, 74, 11.5], ['food', 'cup', 44, 93, 9.5], ['food', 'flame_fill', 3, 30, 8.5],
  ['shop', 'bag_fill', 90, 92, 12.5], ['shop', 'creditcard_fill', 28, 5, 14], ['shop', 'gift_fill', 62, 88, 10],
  ['tune', 'star_fill', 52, 2, 15], ['tune', 'heart_fill', 95, 24, 9],
];
// The icon that stands for each pole letter on the reveal badge.
const POLE_ICON = { F: 'bolt', R: 'sofa_fill', E: 'creditcard', Q: 'crown', P: 'alarm_fill', S: 'wind', T: 'tram_fill', D: 'car_fill', N: 'wand_and_stars', L: 'heart_fill', A: 'magnifyingglass', G: 'flag_fill', M: 'wind' };
const FAVS = [
  ['restaurant', 'غذای ایرانی', 'fork_knife'], ['fast_food', 'فست‌فود', 'flame_fill'], ['cafe', 'کافه', 'cup'], ['sweets', 'شیرینی و دسر', 'gift_fill'],
  ['bakery', 'نانوایی', 'basket'], ['grocery', 'سوپرمارکت', 'cart'], ['produce', 'میوه و سبزی', 'leaf_fill'], ['protein', 'پروتئین', 'flame_fill'],
  ['nuts', 'آجیل', 'star_fill'], ['flowers', 'گل و هدیه', 'gift_fill'], ['other', 'سایر', 'list_bullet'],
];
const STYLE_TO_FAV = { restaurant: 'restaurant', fast_food: 'fast_food', cafe: 'cafe', sweets: 'sweets', cook: 'grocery' };
const SHOP = [null, 500000, 1000000, 2000000, 5000000];
const shopLabel = b => (b === null ? 'بدون سقف' : b >= 1000000 ? `تا ${fa(b / 1000000)} میلیون تومان` : `تا ${fa(b / 1000)} هزار تومان`);
const LETTERS = 'FREQPSTDNLAGM';

const setVar = (node, name, value) => { try { node?.style?.setProperty?.(name, String(value)); } catch { /* test DOM */ } };
const wait = ms => (reducedMotion() || !ms ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms)));
const sectionOf = q => SECTION_KEY[q.section] ?? 'daily';

/** One axis as a meter between its two pole words (plus at the start, the right in RTL); the chosen word is marked.
 *  Shared by the reveal and the profile card (`base` is the class prefix). */
export function axisRow(a, k, base) {
  const marker = h('i', { class: `${base}__dot` });
  const lean = a.letter === 'X' || a.letter === 'M' ? null : Number(a.score) > 0 ? 'plus' : 'minus';
  const word = (side, text) => h('span', { class: [`${base}__w`, `${base}__w--${side}`, lean === side && 'is-on'], text: text ?? '' });
  const row = h('li', { class: [base, a.letter === 'X' && 'is-x', a.letter === 'M' && 'is-m'], 'aria-label': `${a.title}: ${a.letter === 'X' ? 'بی‌پاسخ' : a.word}` },
    h('span', { class: `${base}__t`, 'aria-hidden': 'true' }, a.title, a.letter === 'M' ? h('em', { text: ' · متعادل' }) : a.letter === 'X' ? h('em', { text: ' · بی‌پاسخ' }) : null),
    word('plus', a.poles?.plus),
    h('span', { class: `${base}__track`, 'aria-hidden': 'true' }, h('span', { class: `${base}__mid` }), marker),
    word('minus', a.poles?.minus));
  setVar(row, '--i', k); setVar(marker, '--p', `${((1 - (Number(a.score) || 0)) / 2) * 100}%`);
  return row;
}

/** The option a person already chose through the older single preferences, if exactly one option matches them. */
export function optionFromPrefs(q, prefs) {
  const matches = q.options.filter(o => o.prefs && Object.entries(o.prefs).every(([k, v]) => prefs?.[k] === v));
  return matches.length === 1 ? matches[0].id : null;
}

/**
 * @param {{ questions: {questions: any[]}, prefs: object, onSave: (prefs: object) => Promise<any>, onClose: (saved: boolean) => void, startAt?: 'intro'|'first' }} o
 */
export function createProfileWizard({ questions, prefs, onSave, onClose, startAt = 'intro' }) {
  const Q = questions.questions;
  const draft = { ...prefs };
  const answers = { ...(prefs?.profileAnswers ?? {}) };
  for (const q of Q) if (!answers[q.id]) { const id = optionFromPrefs(q, prefs); if (id) answers[q.id] = id; }
  let favs = [...(prefs?.foodPreferredVerticals ?? [])];
  let changed = false;
  const steps = [{ kind: 'intro' }, ...Q.map(q => ({ kind: 'q', q, key: sectionOf(q) })), { kind: 'favs', key: 'tune' }, { kind: 'shop', key: 'tune' }, { kind: 'reveal', key: 'tune' }];
  const countable = steps.filter(s => s.kind === 'q' || s.kind === 'favs' || s.kind === 'shop');
  const S = { i: startAt === 'first' ? 1 : 0, busy: false, result: null, error: false, closed: false, timer: null };

  const titleId = 'pw-title';
  const sky = h('div', { class: 'pw__sky', 'aria-hidden': 'true' }, FLOATERS.map(([key, name, x, y, d], k) => {
    const node = h('span', { class: 'pw__float', dataset: { section: key } }, icon(name));
    setVar(node, '--x', `${x}%`); setVar(node, '--y', `${y}%`); setVar(node, '--d', `${d}s`); setVar(node, '--k', k);
    return node;
  }));
  const counter = h('p', { class: 'pw__count', 'aria-live': 'polite' });
  const bars = ['trip', 'daily', 'food', 'shop', 'tune'].map(key => {
    const fill = h('i', { class: 'pw__seg-fill' });
    return { key, fill, node: h('span', { class: 'pw__seg', dataset: { section: key }, title: SECTION[key][0] }, fill) };
  });
  const progress = h('div', { class: 'pw__progress', role: 'progressbar', 'aria-label': 'پیشرفت', 'aria-valuemin': '0' }, bars.map(b => b.node));
  const stage = h('div', { class: 'pw__stage' });
  const el = h('div', { class: 'pw', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1', dataset: { section: 'intro' } },
    sky,
    h('div', { class: 'pw__top' },
      h('button', { type: 'button', class: ['cm-icon-btn', 'pw__close'], 'aria-label': 'بستن', onClick: () => close() }, icon('xmark')),
      progress, counter),
    stage);

  function answeredCount() { return Q.filter(q => answers[q.id]).length; }
  function drawChrome() {
    const step = steps[S.i];
    el.dataset.section = step.kind === 'intro' ? 'intro' : step.key;
    const pos = countable.indexOf(step);
    counter.textContent = pos >= 0 ? `${fa(pos + 1)} از ${fa(countable.length)}` : step.kind === 'reveal' ? 'تیپ شما' : '';
    progress.setAttribute('aria-valuemax', String(countable.length));
    progress.setAttribute('aria-valuenow', String(Math.max(0, pos >= 0 ? pos : step.kind === 'reveal' ? countable.length : 0)));
    for (const b of bars) {
      const mine = countable.filter(s => s.key === b.key), done = mine.filter(s => steps.indexOf(s) < S.i).length + (step.key === b.key && pos >= 0 ? 0.5 : 0);
      setVar(b.fill, '--f', mine.length ? Math.min(1, done / mine.length) : 0);
      b.node.className = ['pw__seg', step.key === b.key && 'is-now', mine.length && done >= mine.length && 'is-done'].filter(Boolean).join(' ');
    }
  }

  async function show(panel, dir) {
    const old = stage.children?.[0];
    if (old && !reducedMotion()) { old.className += ` pw-panel--out-${dir}`; await wait(170); }
    panel.className += ` pw-panel--in-${dir}`;
    stage.replaceChildren(panel);
    drawChrome();
    panel.querySelector?.('[data-autofocus]')?.focus?.({ preventScroll: true });
  }
  async function go(to, dir = 'fwd') {
    if (S.closed || to < 0 || to >= steps.length) return;
    S.i = to;
    await show(panelFor(steps[to]), dir);
    if (steps[to].kind === 'reveal') reveal();
  }
  const next = () => go(S.i + 1, 'fwd');
  const back = () => go(S.i - 1, 'back');

  function nav(step, { canSkip = true } = {}) {
    const has = step.kind === 'q' ? Boolean(answers[step.q.id]) : true;
    return h('div', { class: 'pw-nav' },
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'pw-nav__back'], onClick: back }, icon('arrow_right'), 'قبلی'),
      canSkip ? h('button', { type: 'button', class: ['cm-btn', has ? '' : 'cm-btn--ghost', 'pw-nav__next'], onClick: next }, has ? 'بعدی' : 'رد کردن', icon('arrow_left')) : null);
  }
  function sectionTag(key) {
    return h('p', { class: 'pw-tag' }, icon(SECTION[key][1]), SECTION[key][0]);
  }

  function panelFor(step) {
    if (step.kind === 'intro') return introPanel();
    if (step.kind === 'q') return questionPanel(step);
    if (step.kind === 'favs') return favsPanel(step);
    if (step.kind === 'shop') return shopPanel(step);
    return h('section', { class: 'pw-panel pw-reveal', 'aria-busy': 'true' });
  }

  function introPanel() {
    const orbit = h('div', { class: 'pw-orbit', 'aria-hidden': 'true' },
      h('span', { class: 'pw-orbit__core' }, icon('star_fill')),
      ['tram_fill', 'fork_knife', 'bag_fill', 'alarm_fill'].map((name, k) => { const n = h('span', { class: 'pw-orbit__dot' }, icon(name)); setVar(n, '--k', k); return n; }));
    const again = answeredCount() > 0;
    return h('section', { class: 'pw-panel pw-intro' }, orbit,
      h('h2', { class: 'pw-title', id: titleId, text: again ? 'تیپ شما در جورین، دوباره' : 'تیپ شما در جورین چیست؟' }),
      h('p', { class: 'pw-lead', text: `${fa(Q.length)} پرسش کوتاه دربارهٔ سفر، روزمره، غذا و خرید. آخرش یک تیپ دوکلمه‌ای و یک کد شش‌حرفی می‌گیرید و جورین پیشنهادهایش را با آن جور می‌کند.` }),
      h('ul', { class: 'pw-facts' },
        h('li', {}, icon('timer'), 'حدود دو دقیقه'),
        h('li', {}, icon('arrow_clockwise'), 'هر پرسش را می‌شود رد کرد'),
        h('li', {}, icon('heart_fill'), 'فقط از جواب‌های خودتان؛ چیزی حدس زده نمی‌شود')),
      h('button', { type: 'button', class: ['cm-btn', 'pw-start'], dataset: { autofocus: '' }, onClick: next }, again ? 'ادامه و ویرایش' : 'شروع کنیم', icon('arrow_left')));
  }

  function questionPanel(step) {
    const { q } = step;
    const buttons = [];
    const mark = () => buttons.forEach(([o, b]) => { const on = answers[q.id] === o.id; b.setAttribute('aria-checked', String(on)); b.className = ['pw-opt', on && 'is-picked'].filter(Boolean).join(' '); });
    const pick = async o => {
      if (S.busy) return;
      S.busy = true;
      // A pick replaces whatever plain preference the earlier pick of this question set.
      for (const other of q.options) for (const k of Object.keys(other.prefs ?? {})) delete draft[k];
      Object.assign(draft, o.prefs ?? {});
      answers[q.id] = o.id; changed = true; mark();
      await wait(360);
      S.busy = false;
      if (steps[S.i] === step) next();
    };
    const opts = q.options.map((o, k) => {
      const b = h('button', { type: 'button', class: 'pw-opt', role: 'radio', 'aria-checked': 'false', dataset: { option: o.id, ...(k === 0 ? { autofocus: '' } : {}) }, onClick: () => pick(o) },
        h('span', { class: 'pw-opt__icon' }, icon(o.icon)), h('span', { class: 'pw-opt__text', text: o.text }), h('span', { class: 'pw-opt__check' }, icon('checkmark')));
      setVar(b, '--i', k);
      buttons.push([o, b]);
      return b;
    });
    mark();
    return h('section', { class: 'pw-panel pw-q' }, sectionTag(step.key),
      h('h2', { class: 'pw-title', id: titleId, text: q.title }),
      q.hint ? h('p', { class: 'pw-lead', text: q.hint }) : null,
      h('div', { class: 'pw-opts', role: 'radiogroup', 'aria-labelledby': titleId }, opts),
      nav(step));
  }

  function favsPanel(step) {
    if (!favs.length) { const s = STYLE_TO_FAV[answers.food_style]; if (s) favs = [s]; }
    const note = h('p', { class: 'pw-lead', 'aria-live': 'polite', text: 'تا چهار دسته؛ صفحهٔ اول و پیشنهادهای جورین‌فود با همین‌ها چیده می‌شود.' });
    const chips = FAVS.map(([id, label, ic], k) => {
      const b = h('button', { type: 'button', class: 'pw-chip', 'aria-pressed': String(favs.includes(id)), onClick: () => {
        if (!favs.includes(id) && favs.length >= 4) { note.textContent = 'حداکثر چهار دسته؛ اول یکی را بردارید.'; return; }
        favs = favs.includes(id) ? favs.filter(v => v !== id) : [...favs, id]; changed = true;
        b.setAttribute('aria-pressed', String(favs.includes(id)));
      } }, icon(ic), label);
      setVar(b, '--i', k);
      return b;
    });
    return h('section', { class: 'pw-panel pw-q' }, sectionTag(step.key),
      h('h2', { class: 'pw-title', id: titleId, text: 'از جورین‌فود بیشتر چه می‌گیرید؟' }), note,
      h('div', { class: 'pw-chips', role: 'group', 'aria-labelledby': titleId }, chips),
      nav(step));
  }

  function shopPanel(step) {
    const now = draft.shopBudgetToman ?? null;
    const opts = SHOP.map((b, k) => {
      const on = now === b;
      const node = h('button', { type: 'button', class: ['pw-opt', 'pw-opt--slim', on && 'is-picked'], role: 'radio', 'aria-checked': String(on), onClick: async () => {
        if (S.busy) return; S.busy = true;
        if (b === null) delete draft.shopBudgetToman; else draft.shopBudgetToman = b;
        changed = true;
        for (const other of opts) { const yes = other === node; other.setAttribute('aria-checked', String(yes)); other.className = ['pw-opt', 'pw-opt--slim', yes && 'is-picked'].filter(Boolean).join(' '); }
        await wait(320); S.busy = false; if (steps[S.i] === step) next();
      } }, h('span', { class: 'pw-opt__icon' }, icon(b === null ? 'creditcard_fill' : 'creditcard')), h('span', { class: 'pw-opt__text', text: shopLabel(b) }), h('span', { class: 'pw-opt__check' }, icon('checkmark')));
      setVar(node, '--i', k);
      return node;
    });
    return h('section', { class: 'pw-panel pw-q' }, sectionTag(step.key),
      h('h2', { class: 'pw-title', id: titleId, text: 'برای یک کالا تا چقدر هزینه می‌کنید؟' }),
      h('p', { class: 'pw-lead', text: 'کالاهای گران‌تر از این در نتایج جست‌وجوی کالا پایین‌تر می‌آیند.' }),
      h('div', { class: 'pw-opts', role: 'radiogroup', 'aria-labelledby': titleId }, opts),
      nav(step, { canSkip: true }));
  }

  function finalPrefs() {
    const out = { ...draft };
    const a = Object.fromEntries(Object.entries(answers).filter(([, v]) => v));
    if (Object.keys(a).length) out.profileAnswers = a; else delete out.profileAnswers;
    if (favs.length) out.foodPreferredVerticals = favs.slice(0, 4); else delete out.foodPreferredVerticals;
    return out;
  }

  // The reveal: six slots spin while the server works the type out (at least ~1 s, so the moment lands), then the
  // letters drop in one by one, the two words rise on either side of «و», and the six axes slide to their place.
  async function reveal() {
    const panel = stage.children?.[0]; if (!panel) return;
    S.error = false;
    const slots = Array.from({ length: 6 }, () => h('span', { class: 'pw-slot', text: '?' }));
    panel.replaceChildren(
      h('div', { class: 'pw-badge pw-badge--spin', 'aria-hidden': 'true' }, h('span', { class: 'pw-badge__ring' }), h('span', { class: 'pw-badge__core' }, icon('star_fill'))),
      h('p', { class: 'pw-eyebrow', text: 'در حال ساختن تیپ شما…' }),
      h('p', { class: 'pw-code pw-code--spin', dir: 'ltr', 'aria-hidden': 'true' }, slots));
    if (!reducedMotion()) S.timer = setInterval(() => slots.forEach(s => { s.textContent = LETTERS[Math.floor(Math.random() * LETTERS.length)]; }), 70);
    let result = null;
    try { [result] = await Promise.all([onSave(finalPrefs()), wait(1100)]); changed = false; }
    catch { S.error = true; }
    clearInterval(S.timer); S.timer = null;
    if (S.closed) return;
    if (S.error || !result?.code) {
      panel.setAttribute('aria-busy', 'false');
      panel.replaceChildren(
        h('h2', { class: 'pw-title', id: titleId, text: 'تیپ شما الان ساخته نشد' }),
        h('p', { class: 'pw-lead', text: 'جواب‌ها روی همین دستگاه ماند. اتصال را بررسی کنید و دوباره امتحان کنید.' }),
        h('div', { class: 'pw-nav' },
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: back }, 'برگشت'),
          h('button', { type: 'button', class: 'cm-btn', onClick: () => reveal() }, 'دوباره')));
      return;
    }
    S.result = result;
    panel.setAttribute('aria-busy', 'false');
    panel.replaceChildren(...revealContent(result).filter(Boolean));
  }

  function revealContent(t) {
    const axes = Array.isArray(t.axes) ? t.axes : [];
    const lead = axes.filter(a => a.letter !== 'M' && a.letter !== 'X').sort((a, b) => b.strength - a.strength)[0];
    const words = t.name ? t.name.split(' و ') : [];
    const letters = t.code.split('').map((c, k) => { const n = h('span', { class: ['pw-letter', c === 'X' && 'is-x'], text: c }); setVar(n, '--i', k); return n; });
    const name = words.length === 2
      ? h('h2', { class: 'pw-name', id: titleId }, h('span', { class: 'pw-name__w pw-name__w--a', text: words[0] }), ' ', h('span', { class: 'pw-name__and', text: 'و' }), ' ', h('span', { class: 'pw-name__w pw-name__w--b', text: words[1] }))
      : h('h2', { class: 'pw-name', id: titleId, text: t.name || 'هنوز تیپی ساخته نشده' });
    const bars = axes.map((a, k) => axisRow(a, k, 'pw-axis'));
    return [
      h('div', { class: 'pw-badge pw-badge--land', 'aria-hidden': 'true' }, h('span', { class: 'pw-badge__ring' }), h('span', { class: 'pw-badge__ring pw-badge__ring--2' }),
        h('span', { class: 'pw-badge__core' }, icon(POLE_ICON[lead?.letter] ?? 'star_fill'))),
      h('p', { class: 'pw-eyebrow', text: 'تیپ شما در جورین' }),
      name,
      h('p', { class: 'pw-code', dir: 'ltr', 'aria-label': `کد تیپ: ${t.code.split('').join(' ')}` }, letters),
      t.summary?.length ? h('ul', { class: 'pw-summary' }, t.summary.map((line, k) => { const n = h('li', { text: line }); setVar(n, '--i', k); return n; })) : null,
      bars.length ? h('ul', { class: 'pw-axes', 'aria-label': 'شش محور تیپ' }, bars) : null,
      t.complete === false ? h('p', { class: 'pw-lead pw-lead--small', text: `${fa(t.total - t.answered)} پرسش بی‌پاسخ ماند؛ هر وقت خواستید از پروفایل کاملش کنید.` }) : null,
      h('div', { class: 'pw-nav pw-nav--end' },
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => go(1, 'back') }, 'از اول'),
        h('button', { type: 'button', class: 'cm-btn', dataset: { autofocus: '' }, onClick: () => close() }, 'عالی، تمام')),
    ];
  }

  async function close() {
    if (S.closed) return;
    S.closed = true; clearInterval(S.timer);
    let saved = false;
    if (changed) { try { await onSave(finalPrefs()); saved = true; } catch { /* the device keeps the draft below */ } }
    el.classList?.add?.('is-closing');
    await wait(220);
    try { untrap(); } catch { /* a DOM without removeEventListener */ }
    onClose?.(saved || Boolean(S.result));
  }

  // Phone Back / Telegram Back: one step back; on the first screen it closes. Returns true when the press was used.
  function handleBack() {
    if (S.closed) return false;
    const kind = steps[S.i].kind;
    if (kind === 'intro' || kind === 'reveal') { close(); return false; }
    back(); return true;
  }

  // Keyboard: Escape closes, Tab stays inside the wizard while it is open.
  const untrap = trapFocus(el);
  el.addEventListener('keyup', event => { if (event.key === 'Escape') close(); });
  go(S.i, 'fwd');
  // Called once the wizard is on the page: the first focus can only land then.
  const focus = () => { try { (el.querySelector?.('[data-autofocus]') ?? el).focus?.({ preventScroll: true }); } catch { /* fine */ } };
  return { el, back: handleBack, close, focus, untrap, get step() { return steps[S.i].kind; }, get index() { return S.i; }, get answers() { return { ...answers }; } };
}
