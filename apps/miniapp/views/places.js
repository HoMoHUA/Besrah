// «آدرس‌ها و برنامهٔ هفتگی»: the person's saved addresses (as in Snapp and Tapsi) and their weekly routine built on them:
// which days they are where, which meals they eat there, which dishes they prefer for each meal and when that meal is.
// From that, Jorin asks one question at the right time (ui/routine.js) instead of asking every time. All on this device.
import { h, icon, backButton } from '../ui/dom.js';
import { fa } from '../format.js';
import { DEFAULT_MEAL_TIMES, MAX_PLACES, MEALS, PLACE_KINDS } from '../store.js';
import { PLACE_ICONS, placeLabel } from '../ui/places.js';
import { createMapPicker } from '../ui/map-picker.js';
import { weekdayName } from '../ui/routine.js';
import { resolveUserCoords } from '../logic.js';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const BUDGETS = [null, 100000, 150000, 250000, 400000];
const budgetLabel = b => (b === null ? 'بدون سقف' : `تا ${fa((b / 1000).toLocaleString('en-US'))} هزار`);
/** «شنبه تا چهارشنبه»، «شنبه، دوشنبه و چهارشنبه»، «همهٔ روزها» */
export function daysText(days) {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return 'همهٔ روزها';
  if (d.length >= 3 && d.every((x, i) => i === 0 || x === d[i - 1] + 1)) return `${weekdayName(d[0])} تا ${weekdayName(d.at(-1))}`;
  const names = d.map(weekdayName);
  return names.length > 1 ? `${names.slice(0, -1).join('، ')} و ${names.at(-1)}` : names[0] ?? '';
}
const mealsText = meals => meals.map(m => MEALS[m]).join(' و ');

/** The kind for a place brought from Snapp, from its name («خونه» → home unless one exists, «شرکت» → work…). */
export function guessKind(name, existing = []) {
  const n = String(name ?? '');
  const has = k => existing.some(p => p.kind === k);
  if (/خ[وُ]*ونه|خانه|منزل/.test(n)) return has('home') ? 'other' : 'home';
  if (/کار|شرکت|اداره|دفتر/.test(n)) return has('work') ? 'other' : 'work';
  if (/دانشگاه|دانشکده/.test(n)) return 'uni';
  if (/مدرسه|دبیرستان/.test(n)) return 'school';
  if (/باشگاه/.test(n)) return 'gym';
  return 'other';
}

export function createPlacesView(ctx) {
  const { store, actions, api } = ctx;
  const S = { edit: null, block: null, message: '', prefDraft: { breakfast: '', lunch: '', dinner: '' }, snapp: { status: 'idle', places: [] } };
  const el = h('div', { class: 'view view--places', dataset: { view: 'places' } });
  const body = h('div', { class: 'pl-body' });
  let map = null;

  const chip = (label, pressed, onClick, extra = {}) => h('button', { type: 'button', class: ['cm-chip', 'fd-chip'], 'aria-pressed': String(Boolean(pressed)), onClick, ...extra }, label);
  const say = text => { S.message = text; draw(); };

  // ── addresses ──
  function startEdit(place) {
    S.edit = place ? { ...place, picked: true } : { kind: store.places().some(p => p.kind === 'home') ? 'work' : 'home', title: '', lat: null, lon: null, picked: false };
    S.message = ''; draw();
    map?.start?.();
    if (place) map?.recenter?.(place, 16);
  }
  function stopEdit() { map?.stop?.(); map = null; S.edit = null; draw(); }
  async function useHere() {
    S.edit.locating = true; draw();
    try {
      const c = await resolveUserCoords(globalThis.window?.Telegram?.WebApp);
      Object.assign(S.edit, { lat: Math.round(c.latitude * 1e5) / 1e5, lon: Math.round(c.longitude * 1e5) / 1e5, picked: true, locating: false });
      map?.recenter?.(S.edit, 17); S.message = 'نقطه از موقعیت فعلی گوشی گذاشته شد؛ اگر لازم است روی نقشه دقیق‌ترش کنید.';
    } catch { S.edit.locating = false; S.message = 'موقعیت خوانده نشد؛ نقطه را روی نقشه بگذارید.'; }
    draw();
  }
  function savePlace() {
    const e = S.edit;
    if (!e?.picked) return say('اول نقطه را روی نقشه تأیید کنید.');
    const saved = store.savePlace({ id: e.id, kind: e.kind, title: e.title.trim() || PLACE_KINDS[e.kind], lat: e.lat, lon: e.lon });
    if (!saved) return say(store.places().length >= MAX_PLACES ? `حداکثر ${fa(MAX_PLACES)} آدرس می‌شود ذخیره کرد.` : 'این نقطه ذخیره نشد؛ نقطه‌ای در ایران انتخاب کنید.');
    map?.stop?.(); map = null; S.edit = null; S.message = `«${saved.title}» ذخیره شد.`; draw();
  }

  function editor() {
    const e = S.edit;
    if (!map) {
      map = createMapPicker({ inline: true, label: 'آدرس', zoom: 17, start: e.lat ? e : undefined, onLocate: useHere,
        choices: [{ text: 'تأیید این نقطه', name: 'آدرس', onPick: p => { Object.assign(S.edit, { lat: p.lat, lon: p.lon, picked: true }); S.message = 'نقطه انتخاب شد؛ حالا «ذخیرهٔ آدرس» را بزنید.'; draw(); } }] });
    }
    const title = h('input', { class: 'fd-input', type: 'text', maxlength: '32', placeholder: `نام (مثلاً ${PLACE_KINDS[e.kind]} یا «شرکت»)`, 'aria-label': 'نام آدرس', value: e.title });
    title.addEventListener('input', () => { e.title = title.value; });
    return h('section', { class: 'cm-card pl-editor', 'aria-label': e.id ? 'ویرایش آدرس' : 'افزودن آدرس' },
      h('h2', { text: e.id ? 'ویرایش آدرس' : 'افزودن آدرس' }),
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'نوع آدرس' }, Object.entries(PLACE_KINDS).map(([k, label]) => chip(label, e.kind === k, () => { e.kind = k; draw(); }))),
      title,
      h('p', { class: 'fd-note', text: 'نقشه را جابه‌جا کنید تا نشانگر روی در ورودی بیفتد، بعد «تأیید این نقطه» را بزنید.' }),
      h('div', { class: 'pl-map' }, map.el),
      h('div', { class: 'fd-actions' },
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], disabled: e.locating ? 'true' : null, onClick: useHere }, e.locating ? 'در حال خواندن موقعیت…' : 'از موقعیت فعلی من'),
        e.picked ? h('span', { class: 'pl-picked', text: 'نقطه انتخاب شده است' }) : null),
      h('div', { class: 'fd-actions pl-editor__save' },
        h('button', { type: 'button', class: 'cm-btn', disabled: e.picked ? null : 'true', onClick: savePlace }, 'ذخیرهٔ آدرس'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: stopEdit }, 'انصراف')));
  }

  function placesSection() {
    const places = store.places();
    return h('section', { class: 'pl-section', 'aria-labelledby': 'pl-places-h' },
      h('h2', { id: 'pl-places-h', text: 'آدرس‌های من' }),
      h('p', { class: 'fd-note', text: 'این آدرس‌ها در جورین‌فود، «خرید با جورین» و مسیریابی به‌عنوان «کجا هستید؟» یا مبدأ انتخاب می‌شوند. فقط روی همین گوشی ذخیره می‌شوند.' }),
      places.length ? h('ul', { class: 'pl-list' }, places.map(p => h('li', { class: 'pl-item cm-card' },
        h('span', { class: 'pl-item__icon', 'aria-hidden': 'true' }, icon(PLACE_ICONS[p.kind])),
        h('div', { class: 'pl-item__text' }, h('b', { text: placeLabel(p) }), h('small', { text: p.title !== PLACE_KINDS[p.kind] ? PLACE_KINDS[p.kind] : 'روی نقشه' })),
        h('div', { class: 'pl-item__actions' },
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => actions.go('trip', { to: { lat: p.lat, lon: p.lon, name: placeLabel(p) } }) }, 'مسیر'),
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => startEdit(p) }, 'ویرایش'),
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'pl-danger'], 'aria-label': `حذف ${placeLabel(p)}`, onClick: () => { store.removePlace(p.id); say(`«${placeLabel(p)}» حذف شد.`); } }, 'حذف'))))) : h('p', { class: 'empty-state', text: 'هنوز آدرسی ذخیره نشده است.' }),
      S.edit ? editor() : places.length < MAX_PLACES ? h('button', { type: 'button', class: ['cm-btn', 'pl-add'], onClick: () => startEdit(null) }, icon('plus'), h('span', { text: 'افزودن آدرس' })) : null);
  }

  // ── addresses saved in the linked Snapp account: shown on request, each added only when the person taps it ──
  async function loadSnappPlaces() {
    const session = store?.snappSession?.();
    if (!session || typeof api?.snappSavedPlaces !== 'function' || S.snapp.status === 'loading') return;
    S.snapp = { status: 'loading', places: [] }; draw();
    try { const data = await api.snappSavedPlaces(session); S.snapp = { status: 'ok', places: Array.isArray(data?.places) ? data.places : [] }; }
    catch (e) { S.snapp = { status: e?.status === 401 ? 'expired' : 'error', places: [] }; }
    draw();
  }
  function addSnappPlace(p) {
    const kind = guessKind(p.name, store.places());
    const saved = store.savePlace({ kind, title: p.name, lat: p.lat, lon: p.lon, ...(p.address ? { note: p.address } : {}) });
    say(saved ? `«${p.name}» به آدرس‌های من اضافه شد.` : `حداکثر ${fa(MAX_PLACES)} آدرس می‌شود ذخیره کرد.`);
  }
  function snappSection() {
    if (!store?.snappSession?.() || typeof api?.snappSavedPlaces !== 'function') return null;
    const mine = store.places(), sn = S.snapp;
    const known = p => mine.some(m => Math.abs(m.lat - p.lat) < 0.0005 && Math.abs(m.lon - p.lon) < 0.0005);
    return h('section', { class: 'pl-section pl-snapp', 'aria-labelledby': 'pl-snapp-h' },
      h('h2', { id: 'pl-snapp-h', text: 'آدرس‌های ذخیره‌شده در اسنپ' }),
      sn.status === 'idle' ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: loadSnappPlaces }, 'نمایش آدرس‌های اسنپ')
        : sn.status === 'loading' ? h('p', { class: 'fd-note', role: 'status', text: 'در حال خواندن از اسنپ…' })
        : sn.status === 'expired' ? h('p', { class: 'fd-note', role: 'alert', text: 'اتصال حساب اسنپ منقضی شده است؛ از پروفایل دوباره وصل شوید.' })
        : sn.status === 'error' ? h('p', { class: 'fd-note', role: 'alert', text: 'آدرس‌ها از اسنپ نرسید؛ کمی بعد دوباره امتحان کنید.' })
        : !sn.places.length ? h('p', { class: 'empty-state', text: 'در اسنپ آدرسی ذخیره نشده است.' })
        : h('ul', { class: 'pl-list' }, sn.places.map(p => h('li', { class: 'pl-item cm-card' },
          h('div', { class: 'pl-item__text' }, h('b', { text: p.name }), h('small', { text: p.address ?? 'روی نقشه' })),
          h('div', { class: 'pl-item__actions' }, known(p) ? h('span', { class: 'pl-picked', text: 'در آدرس‌های من هست' })
            : h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], disabled: mine.length >= MAX_PLACES ? 'true' : null, onClick: () => addSnappPlace(p) }, 'افزودن'))))));
  }

  // ── weekly routine ──
  function saveRoutine(mutate) { const r = store.routine(); mutate(r); store.setRoutine(r); draw(); }
  function blockEditor() {
    const b = S.block, places = store.places();
    const ok = b.placeId && b.days.length && b.meals.length;
    const toggle = (list, v) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
    return h('section', { class: 'cm-card pl-editor', 'aria-label': 'برنامهٔ روزها' },
      h('h3', { text: b.id ? 'ویرایش برنامه' : 'کجا و کدام روزها؟' }),
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'کجا' }, places.map(p => chip(placeLabel(p), b.placeId === p.id, () => { b.placeId = p.id; draw(); }))),
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'روزهای هفته' },
        DAYS.map(d => chip(weekdayName(d), b.days.includes(d), () => { b.days = toggle(b.days, d); draw(); }))),
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'میان‌بر روزها' },
        chip('شنبه تا چهارشنبه', b.days.join() === '0,1,2,3,4', () => { b.days = [0, 1, 2, 3, 4]; draw(); }),
        chip('شنبه تا پنجشنبه', b.days.join() === '0,1,2,3,4,5', () => { b.days = [0, 1, 2, 3, 4, 5]; draw(); })),
      h('div', { class: 'fd-row', role: 'group', 'aria-label': 'وعده‌ها در این آدرس' },
        Object.entries(MEALS).map(([m, label]) => chip(label, b.meals.includes(m), () => { b.meals = toggle(b.meals, m); draw(); }))),
      h('div', { class: 'fd-actions' },
        h('button', { type: 'button', class: 'cm-btn', disabled: ok ? null : 'true', onClick: () => {
          saveRoutine(r => { const i = r.blocks.findIndex(x => x.id === b.id); const row = { id: b.id, placeId: b.placeId, days: b.days, meals: b.meals }; if (i >= 0) r.blocks[i] = row; else r.blocks.push(row); });
          S.block = null; say('برنامه ذخیره شد.');
        } }, 'ذخیره'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { S.block = null; draw(); } }, 'انصراف')));
  }

  function mealPrefs(r, meal) {
    const draft = h('input', { class: 'fd-input', type: 'text', maxlength: '40', placeholder: meal === 'breakfast' ? 'مثلاً املت، نان و پنیر' : meal === 'lunch' ? 'مثلاً چلو کباب، قیمه' : 'مثلاً پیتزا، سالاد', 'aria-label': `غذای دلخواه برای ${MEALS[meal]}`, value: S.prefDraft[meal], enterkeyhint: 'done' });
    const add = () => { const v = draft.value.trim(); if (!v) return; S.prefDraft[meal] = ''; saveRoutine(x => { x.prefs[meal] = [...x.prefs[meal].filter(y => y !== v), v]; }); };
    draft.addEventListener('input', () => { S.prefDraft[meal] = draft.value; });
    draft.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    const time = h('input', { class: ['fd-input', 'pl-time'], type: 'time', value: r.times[meal] ?? DEFAULT_MEAL_TIMES[meal], 'aria-label': `ساعت ${MEALS[meal]}` });
    time.addEventListener('change', () => { if (/^\d{2}:\d{2}$/.test(time.value)) saveRoutine(x => { x.times[meal] = time.value; }); });
    return h('div', { class: 'pl-meal cm-card' },
      h('div', { class: 'pl-meal__head' }, h('h3', { text: MEALS[meal] }), h('label', { class: 'pl-meal__time' }, h('span', { text: 'ساعت' }), time)),
      r.prefs[meal].length ? h('div', { class: 'fd-row', role: 'list', 'aria-label': `ترجیح‌های ${MEALS[meal]}` }, r.prefs[meal].map((p, i) => h('span', { class: ['cm-chip', 'fd-chip', 'pl-pref'], role: 'listitem' },
        h('span', { text: `${fa(i + 1)}. ${p}` }),
        h('button', { type: 'button', class: 'pl-pref__x', 'aria-label': `حذف ${p}`, onClick: () => saveRoutine(x => { x.prefs[meal] = x.prefs[meal].filter(y => y !== p); }) }, icon('xmark'))))) : h('p', { class: 'fd-note', text: 'هنوز غذایی برای این وعده ننوشته‌اید.' }),
      r.prefs[meal].length < 6 ? h('div', { class: 'pl-pref-add' }, draft, h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: add }, 'افزودن')) : null,
      h('div', { class: 'fd-row', role: 'group', 'aria-label': `سقف قیمت ${MEALS[meal]}` }, BUDGETS.map(v => chip(budgetLabel(v), (r.budget[meal] ?? null) === v, () => saveRoutine(x => { if (v === null) delete x.budget[meal]; else x.budget[meal] = v; })))));
  }

  function routineSection() {
    const r = store.routine(), places = store.places();
    const used = [...new Set(r.blocks.flatMap(b => b.meals))];
    return h('section', { class: 'pl-section', 'aria-labelledby': 'pl-routine-h' },
      h('h2', { id: 'pl-routine-h', text: 'برنامهٔ هفتگی من' }),
      h('p', { class: 'fd-note', text: 'بگویید کدام روزها کجا هستید و کدام وعده‌ها را آنجا می‌خورید. جورین فقط یک بار در روز، چند ساعت پیش از وعده، می‌پرسد غذا همراه دارید یا نه؛ اگر نه، ارزان‌ترین غذاهای دلخواهتان را نزدیک همان آدرس نشان می‌دهد.' }),
      !places.length ? h('p', { class: 'empty-state', text: 'برای ساختن برنامه، اول یک آدرس ذخیره کنید.' }) : null,
      r.blocks.length ? h('ul', { class: 'pl-list' }, r.blocks.map(b => {
        const p = places.find(x => x.id === b.placeId);
        return h('li', { class: 'pl-item cm-card' },
          h('span', { class: 'pl-item__icon', 'aria-hidden': 'true' }, icon(PLACE_ICONS[p?.kind] ?? 'calendar')),
          h('div', { class: 'pl-item__text' }, h('b', { text: `${daysText(b.days)} · ${p ? placeLabel(p) : ''}` }), h('small', { text: mealsText(b.meals) })),
          h('div', { class: 'pl-item__actions' },
            h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => { S.block = { ...b }; draw(); } }, 'ویرایش'),
            h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'pl-danger'], onClick: () => saveRoutine(x => { x.blocks = x.blocks.filter(y => y.id !== b.id); }) }, 'حذف')));
      })) : null,
      S.block ? blockEditor() : places.length ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'pl-add'], onClick: () => { S.block = { placeId: places[0].id, days: [0, 1, 2, 3, 4], meals: ['lunch'] }; draw(); } }, icon('plus'), h('span', { text: 'افزودن روزها و آدرس' })) : null,
      used.length ? h('h3', { class: 'pl-sub', text: 'غذاهای دلخواه هر وعده' }) : null,
      ...used.sort((a, b) => Object.keys(MEALS).indexOf(a) - Object.keys(MEALS).indexOf(b)).map(m => mealPrefs(r, m)),
      r.blocks.length ? h('label', { class: 'pl-ask' },
        h('input', { type: 'checkbox', checked: r.ask ? '' : null, onChange: e => saveRoutine(x => { x.ask = Boolean(e.target.checked); }) }),
        h('span', { text: 'پرسش روزانه «غذا همراه دارید؟» را نشان بده' })) : null);
  }

  function draw() {
    const scrollKeep = map?.el;
    body.replaceChildren(
      S.message ? h('p', { class: 'pl-message', role: 'status', text: S.message }) : h('p', { class: 'pl-message', role: 'status' }),
      ...[placesSection(), snappSection(), routineSection()].filter(Boolean));
    if (scrollKeep && S.edit) map.redraw?.();
  }

  el.append(
    h('header', { class: 'metro-head' }, backButton('بازگشت', () => actions.back()),
      h('div', null, h('h1', null, 'آدرس‌ها و برنامهٔ هفتگی'), h('p', null, 'جاهایی که معمولاً هستید و وعده‌هایی که آنجا می‌خورید'))),
    body);
  draw();
  return { el, onShow(options) { if (options?.add && !S.edit) startEdit(null); else draw(); }, onHide() { map?.stop?.(); } };
}
