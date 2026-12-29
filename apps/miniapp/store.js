// Device-local preferences. Saved addresses include coordinates. Provider credentials are persisted exclusively through the encrypted vault.
// The storage object is injected so the module is testable and survives blocked/full storage.
export const KEYS = Object.freeze({
  recents: 'besrah:recents', favs: 'besrah:favs', last: 'besrah:last', theme: 'besrah:theme', prefs: 'besrah:prefs', suggest: 'besrah:suggest-location', choices: 'besrah:explicit-saves:v1', mealPlan: 'besrah:meal-plan:v1', dismissed: 'besrah:dismissed-suggestions:v1', activeTrip: 'besrah:active-trip:v1', snapp: 'besrah:snapp-session:v1', tapsi: 'besrah:tapsi-session:v1', snappPay: 'besrah:snapppay-session:v1',
  places: 'besrah:places:v1', activePlace: 'besrah:active-place:v1', routine: 'besrah:routine:v1', routineAnswers: 'besrah:routine-answers:v1', creditHistory: 'besrah:snapppay-credit-history:v1', settings: 'besrah:settings:v1',
});
const MAX_NAME = 64;
const THEMES = ['auto', 'light', 'dark'];
/** App settings (the «تنظیمات» page): every key, its default and the values it may take. Anything else is dropped. */
export const SETTINGS = Object.freeze({
  mapCars: { def: true, ok: v => typeof v === 'boolean' },          // cars of Snapp and Tapsi around the pickup on the map
  mapTransit: { def: true, ok: v => typeof v === 'boolean' },       // metro stations and bus stops on the map
  mapLocate: { def: true, ok: v => typeof v === 'boolean' },        // the trip map opens on the person's position
  rideFirst: { def: 'cheapest', ok: v => ['cheapest', 'snapp', 'tapsi'].includes(v) },   // the ride chosen first in the list
  rideBoost: { def: 0, ok: v => v === 0 || v === 1 },               // the price offer starts at the base price or one step up
  dataSaver: { def: false, ok: v => typeof v === 'boolean' },       // fewer refreshes (cars every 30 s, not 10)
  keepAwake: { def: true, ok: v => typeof v === 'boolean' },        // the screen stays on while a route is followed
  motion: { def: 'auto', ok: v => ['auto', 'reduce'].includes(v) }, // animations: as the phone says, or always calm
  liveTrip: { def: true, ok: v => typeof v === 'boolean' },
  launchDone: { def: false, ok: v => typeof v === 'boolean' },      // the person says Huawei «App launch» is set to manual         // «trip in progress» notification in the Android app
});
export function sanitizeSettings(input) {
  const out = {};
  for (const [k, spec] of Object.entries(SETTINGS)) out[k] = input && Object.hasOwn(input, k) && spec.ok(input[k]) ? input[k] : spec.def;
  return out;
}
// Same whitelist and ranges as the server (packages/core/src/account/store.ts): a value that would be rejected there is dropped here.
export const PREF_RANGES = Object.freeze({ transitMaxWalkMin: [3, 40], foodBudgetToman: [20000, 5000000], shopBudgetToman: [50000, 1000000000] });
export function sanitizePrefs(input) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [key, [lo, hi]] of Object.entries(PREF_RANGES)) { const v = input[key]; if (Number.isInteger(v) && v >= lo && v <= hi) out[key] = v; }
  if (['time', 'walk', 'cost', 'balanced'].includes(input.transitPriority)) out.transitPriority = input.transitPriority;
  if (['price', 'quality', 'installment', 'balanced'].includes(input.shopPriority)) out.shopPriority = input.shopPriority;
  // Keep in sync with the backend's explicit category whitelist; never infer from browsing.
  const FOOD_VERTICALS = ['restaurant','fast_food','cafe','sweets','bakery','flowers','grocery','produce','protein','nuts','other'];
  const favorites = input.foodPreferredVerticals;
  if (Array.isArray(favorites) && favorites.length <= 4 &&
      new Set(favorites).size === favorites.length && favorites.every(x => FOOD_VERTICALS.includes(x)))
    out.foodPreferredVerticals = [...favorites];
  // The type questionnaire's answers (question id -> option id). The server checks them against its question list.
  const answers = input.profileAnswers;
  if (answers && typeof answers === 'object' && !Array.isArray(answers)) {
    const ok = Object.entries(answers).filter(([k, v]) => /^[a-z0-9_]{1,24}$/.test(k) && typeof v === 'string' && /^[a-z0-9_]{1,24}$/.test(v)).slice(0, 32);
    if (ok.length) out.profileAnswers = Object.fromEntries(ok);
  }
  return out;
}
const isName = v => typeof v === 'string' && v.length > 0 && v.length <= MAX_NAME;
const MAX_SAVED = 24;
// "Not useful" on a home suggestion hides that suggestion id on this device for a while, then it may come back. Only a short
// id (never a place, query or coordinate) and an expiry are kept; nothing is sent to the server.
export const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DISMISSED = 16;
// "Trip in progress" (Live View pattern): one trip the user explicitly started. Only public station names, line numbers and
// times are kept, never coordinates or typed addresses; it ends by itself 15 minutes after the planned arrival, after 8 hours
// at most, or when the user ends it.
export const ACTIVE_TRIP_MAX_S = 8 * 3600, ACTIVE_TRIP_AFTER_ARRIVAL_S = 15 * 60;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export function sanitizeActiveTrip(t) {
  if (!t || typeof t !== 'object') return null;
  const int = v => Number.isSafeInteger(v) ? v : null;
  const leaveEpoch = int(t.leaveEpoch), arriveEpoch = int(t.arriveEpoch), startedAt = int(t.startedAt);
  if (leaveEpoch === null || arriveEpoch === null || startedAt === null || arriveEpoch < leaveEpoch || arriveEpoch - startedAt > ACTIVE_TRIP_MAX_S) return null;
  if (!['metro', 'car', 'walk'].includes(t.kind) || !isName(t.title)) return null;
  const ride = t.ride && typeof t.ride === 'object' && isName(t.ride.from) && isName(t.ride.to) && [1, 2].includes(t.ride.line) && HHMM.test(t.ride.departAt) && HHMM.test(t.ride.arriveAt)
    ? { line: t.ride.line, from: t.ride.from, to: t.ride.to, toward: isName(t.ride.toward) ? t.ride.toward : null, departAt: t.ride.departAt, arriveAt: t.ride.arriveAt } : null;
  const endsAt = Math.min(arriveEpoch + ACTIVE_TRIP_AFTER_ARRIVAL_S, startedAt + ACTIVE_TRIP_MAX_S);
  return { kind: t.kind, title: t.title, leaveEpoch, arriveEpoch, startedAt, endsAt, ride };
}
// Inside the Besrah Android app, the same trip also becomes a real ongoing notification with a countdown (and the
// HarmonyOS 4.x status-bar capsule where the phone allows it). In a browser or Telegram this does nothing.
export function nativeTrip(action, trip) {
  try {
    const bridge = globalThis.window?.BesrahNative;
    if (!bridge) return false;
    if (action === 'start') return Boolean(bridge.startTrip(JSON.stringify(trip)));
    bridge.endTrip(); return true;
  } catch { return false; }
}
const isSuggestionId = v => typeof v === 'string' && /^(transit|food)(\.[a-z_]{1,24}){1,2}$/.test(v);
// Only explicitly tapped food vendors / product references. No GPS, history, phone or order details.
export function sanitizeSavedChoice(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (!['food','shop'].includes(input.kind)) return null;
  if (typeof input.id !== 'string' || !/^[a-z]{1,12}:[A-Za-z0-9._-]{1,80}$/.test(input.id)) return null;
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 100) return null;
  if (input.vertical !== undefined && (!['restaurant','fast_food','cafe','sweets','bakery','flowers','grocery','produce','protein','nuts','other'].includes(input.vertical))) return null;
  return {kind:input.kind,id:input.id,title:input.title.trim(),...(input.vertical?{vertical:input.vertical}:{})};
}

// Explicit weekly category planning only, not a food order, subscription or inferred history.
const MEAL_SLOTS = ['breakfast','lunch','snack','dinner'];
const PLAN_VERTICALS = ['restaurant','fast_food','cafe','sweets','bakery','grocery'];
export function sanitizeMealPlanEntry(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (!Number.isInteger(input.day) || input.day < 0 || input.day > 6) return null; // Saturday=0
  if (!MEAL_SLOTS.includes(input.slot) || !PLAN_VERTICALS.includes(input.vertical)) return null;
  if (Object.keys(input).some(k => !['day','slot','vertical'].includes(k))) return null;
  return {day:input.day,slot:input.slot,vertical:input.vertical};
}
// A Snapp session the person created by logging in to their own Snapp inside Besrah. It stays on this device; it is
// sent only with Snapp price requests and removed by «قطع اتصال».
// The person's own Tapsi session (two JWT-like tokens), kept on this device only.
export const validTapsiSession = s => Boolean(s) && typeof s.accessToken === 'string' && typeof s.refreshToken === 'string'
  && /^[A-Za-z0-9._~+/=-]{20,4096}$/.test(s.accessToken) && /^[A-Za-z0-9._~+/=-]{20,4096}$/.test(s.refreshToken);
export const validSnappSession = s => Boolean(s) && typeof s.access === 'string' && typeof s.refresh === 'string' && typeof s.deviceId === 'string'
  && s.access.length > 20 && s.access.length < 4096 && s.refresh.length > 10 && s.refresh.length < 2048 && /^[0-9a-f-]{36}$/i.test(s.deviceId);
// A Snapp Pay session the person created by logging in to their own Snapp Pay inside Besrah (F6). It stays on this device;
// the device itself asks Snapp Pay for the account summary, search and in-store shops with it. «قطع اتصال» removes it.
export const validSnappPaySession = s => Boolean(s) && typeof s.access === 'string' && typeof s.refresh === 'string'
  && s.access.length > 20 && s.access.length < 8192 && s.refresh.length > 10 && s.refresh.length < 4096 && (s.expAt === null || Number.isFinite(s.expAt));
// ── Saved places and the weekly routine (owner spec 2026-12-06) ──
// Places are addresses the person saved by hand («خانه»، «محل کار»…). Unlike everything else in this file they keep a
// point, because their whole use is «use this as where I am / where I start». They stay on this device only.
export const PLACE_KINDS = Object.freeze({ home: 'خانه', work: 'محل کار', uni: 'دانشگاه', school: 'مدرسه', gym: 'باشگاه', other: 'سایر' });
export const MAX_PLACES = 12;
const inIran = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat >= 24 && lat <= 40.5 && lon >= 43.5 && lon <= 64;
const cleanText = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n) : '');
export function sanitizePlace(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  if (typeof p.id !== 'string' || !/^p[0-9a-z]{4,16}$/.test(p.id) || !Object.hasOwn(PLACE_KINDS, p.kind)) return null;
  const lat = Number(p.lat), lon = Number(p.lon);
  if (!inIran(lat, lon)) return null;
  const title = cleanText(p.title, 32) || PLACE_KINDS[p.kind];
  const note = cleanText(p.note, 120);
  return { id: p.id, kind: p.kind, title, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, ...(note ? { note } : {}) };
}
export const newPlaceId = (rand = Math.random) => 'p' + Array.from({ length: 8 }, () => '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(rand() * 36)]).join('');

// The weekly routine: «Saturday to Wednesday I'm at work; breakfast and lunch there», and per meal the dishes the person
// prefers. Days: Saturday = 0 … Friday = 6 (Iranian week). Times are the usual meal times, HH:MM.
export const MEALS = Object.freeze({ breakfast: 'صبحانه', lunch: 'ناهار', dinner: 'شام' });
export const DEFAULT_MEAL_TIMES = Object.freeze({ breakfast: '07:30', lunch: '13:00', dinner: '20:30' });
const MAX_BLOCKS = 8, MAX_PREFS = 6;
export function sanitizeRoutine(r, placeIds = null) {
  const out = { blocks: [], prefs: { breakfast: [], lunch: [], dinner: [] }, times: { ...DEFAULT_MEAL_TIMES }, budget: {}, ask: true };
  if (!r || typeof r !== 'object' || Array.isArray(r)) return out;
  const seen = new Set();
  for (const b of Array.isArray(r.blocks) ? r.blocks.slice(0, MAX_BLOCKS) : []) {
    if (!b || typeof b !== 'object' || typeof b.placeId !== 'string' || (placeIds && !placeIds.has(b.placeId))) continue;
    const days = [...new Set(Array.isArray(b.days) ? b.days : [])].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort((x, y) => x - y);
    const meals = [...new Set(Array.isArray(b.meals) ? b.meals : [])].filter(m => Object.hasOwn(MEALS, m));
    if (!days.length || !meals.length) continue;
    const id = typeof b.id === 'string' && /^b[0-9a-z]{4,16}$/.test(b.id) && !seen.has(b.id) ? b.id : 'b' + newPlaceId().slice(1);
    seen.add(id);
    out.blocks.push({ id, placeId: b.placeId, days, meals });
  }
  for (const m of Object.keys(MEALS)) {
    const list = Array.isArray(r.prefs?.[m]) ? r.prefs[m] : [];
    out.prefs[m] = [...new Set(list.map(x => cleanText(x, 40)).filter(Boolean))].slice(0, MAX_PREFS);
    if (typeof r.times?.[m] === 'string' && HHMM.test(r.times[m])) out.times[m] = r.times[m];
    const cap = r.budget?.[m];
    if (Number.isInteger(cap) && cap >= 20000 && cap <= 5000000) out.budget[m] = cap;
  }
  out.ask = r.ask !== false;
  return out;
}
const ANSWERS = ['brought', 'order', 'skip'];
const ANSWER_KEY = /^\d{4}-\d{2}-\d{2}:(breakfast|lunch|dinner)$/;

export function createStore(storage, { maxRecents = 6, maxFavourites = 24, vault } = {}) {
  const listeners = new Set();
  const read = key => { try { return storage?.getItem(key) ?? null; } catch { return null; } };
  const write = (key, value) => { try { storage?.setItem(key, value); } catch { /* keep working in memory */ } };
  const names = key => {
    try {
      const parsed = JSON.parse(read(key));
      return Array.isArray(parsed) ? [...new Set(parsed.filter(isName))] : [];
    } catch { return []; }
  };
  const state = {
    recents: names(KEYS.recents).slice(0, maxRecents),
    favs: names(KEYS.favs).slice(0, maxFavourites),
    last: null,
    theme: 'auto',
    prefs: {},
    suggestLocation: false,
    savedChoices: [],
    mealPlan: [],
    dismissed: {},
    activeTrip: null,
    places: [],
    activePlace: null,
    routine: sanitizeRoutine(null),
    routineAnswers: {},
    creditHistory: [],
    settings: sanitizeSettings(null),
  };
  try { state.prefs = sanitizePrefs(JSON.parse(read(KEYS.prefs))); } catch { state.prefs = {}; }
  state.suggestLocation = read(KEYS.suggest) === '1';
  try {
    const raw = JSON.parse(read(KEYS.choices));
    if (Array.isArray(raw)) {
      const dedup = new Set();
      state.savedChoices = raw.slice(0, MAX_SAVED).map(sanitizeSavedChoice).filter(v => {
        if (!v) return false;
        const key = v.kind + ':' + v.id;
        if (dedup.has(key)) return false;
        dedup.add(key); return true;
      });
    }
  } catch { /* corrupt storage is ignored */ }
  try {
    const raw = JSON.parse(read(KEYS.mealPlan));
    if (Array.isArray(raw)) {
      const entries = new Map();
      for (const row of raw.slice(0,28)) {
        const safe = sanitizeMealPlanEntry(row);
        if (safe) entries.set(safe.day + ':' + safe.slot, safe);
      }
      state.mealPlan = [...entries.values()];
    }
  } catch { /* invalid/corrupt local plan is ignored */ }
  try {
    const raw = JSON.parse(read(KEYS.dismissed)), now = Date.now();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, until] of Object.entries(raw).slice(0, MAX_DISMISSED)) {
        if (isSuggestionId(id) && Number.isFinite(until) && until > now && until <= now + DISMISS_TTL_MS) state.dismissed[id] = until;
      }
    }
  } catch { /* corrupt storage is ignored */ }
  try { state.activeTrip = sanitizeActiveTrip(JSON.parse(read(KEYS.activeTrip))); } catch { state.activeTrip = null; }
  try {
    const raw = JSON.parse(read(KEYS.places)), ids = new Set();
    if (Array.isArray(raw)) state.places = raw.slice(0, MAX_PLACES).map(sanitizePlace).filter(p => p && !ids.has(p.id) && ids.add(p.id));
  } catch { state.places = []; }
  { const a = read(KEYS.activePlace); state.activePlace = a === 'gps' || state.places.some(p => p.id === a) ? a : null; }
  try { state.routine = sanitizeRoutine(JSON.parse(read(KEYS.routine)), new Set(state.places.map(p => p.id))); } catch { state.routine = sanitizeRoutine(null); }
  try {
    const raw = JSON.parse(read(KEYS.routineAnswers));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw).slice(-30)) if (ANSWER_KEY.test(k) && ANSWERS.includes(v)) state.routineAnswers[k] = v;
  } catch { /* ignore */ }
  try {
    const raw = JSON.parse(read(KEYS.creditHistory));
    const num = v => (v === null || Number.isFinite(v) ? v : undefined);
    if (Array.isArray(raw)) state.creditHistory = raw.filter(x => x && /^\d{4}-\d{2}-\d{2}$/.test(x.d) && Number.isFinite(x.total) && [x.balance, x.debt, x.score].every(v => num(v) !== undefined)).slice(-180);
  } catch { state.creditHistory = []; }
  try { const last = JSON.parse(read(KEYS.last)); if (isName(last)) state.last = last; } catch { /* ignore */ }
  { const theme = read(KEYS.theme); if (THEMES.includes(theme)) state.theme = theme; }
  try { state.settings = sanitizeSettings(JSON.parse(read(KEYS.settings))); } catch { state.settings = sanitizeSettings(null); }

  const emit = key => listeners.forEach(fn => { try { fn(key); } catch { /* listener errors never break state */ } });
  const save = key => {
    if (key === 'recents') write(KEYS.recents, JSON.stringify(state.recents));
    else if (key === 'favs') write(KEYS.favs, JSON.stringify(state.favs));
    else if (key === 'last') write(KEYS.last, JSON.stringify(state.last));
    else if (key === 'theme') write(KEYS.theme, state.theme);
    else if (key === 'choices') write(KEYS.choices, JSON.stringify(state.savedChoices));
    else if (key === 'mealPlan') write(KEYS.mealPlan, JSON.stringify(state.mealPlan));
    else if (key === 'dismissed') write(KEYS.dismissed, JSON.stringify(state.dismissed));
    else if (key === 'activeTrip') write(KEYS.activeTrip, JSON.stringify(state.activeTrip));
    else if (key === 'prefs') write(KEYS.prefs, JSON.stringify(state.prefs));
    else if (key === 'suggest') write(KEYS.suggest, state.suggestLocation ? '1' : '0');
    else if (key === 'places') write(KEYS.places, JSON.stringify(state.places));
    else if (key === 'activePlace') write(KEYS.activePlace, state.activePlace ?? '');
    else if (key === 'routine') write(KEYS.routine, JSON.stringify(state.routine));
    else if (key === 'routineAnswers') write(KEYS.routineAnswers, JSON.stringify(state.routineAnswers));
    else if (key === 'creditHistory') write(KEYS.creditHistory, JSON.stringify(state.creditHistory));
    else if (key === 'settings') write(KEYS.settings, JSON.stringify(state.settings));
    emit(key);
  };

  function restore(name, valid) {
    const key = KEYS[name];
    const current = vault?.initial?.[name];
    let legacy;
    try { if (vault && !current) legacy = JSON.parse(read(key)); } catch { /* malformed legacy data */ }
    const value = current ?? legacy;
    const ok = valid(value?.session) && /^\d{4}$/.test(value.phoneHint);
    if (ok && !current) vault.save(name, value, true);
    try { storage?.removeItem(key); } catch { /* blocked storage */ }
    if (vault?.initial) delete vault.initial[name];
    return ok ? value : null;
  }
  let snapp = restore('snapp', validSnappSession);
  let snappPay = restore('snappPay', validSnappPaySession);
  let tapsi = restore('tapsi', validTapsiSession);
  vault?.observe?.(name => {
    if (name === 'snapp') snapp = null;
    if (name === 'snappPay') snappPay = null;
    if (name === 'tapsi') tapsi = null;
    emit(name);
  });
  return {
    flushSessions: () => vault?.flush(),
    // Reload immediately after this operation to discard in-memory view state.
    // Leave cancellation handles for active reminders and opt-out flags intact.
    clearLocalProfile() {
      for (const name of ['snapp', 'snappPay', 'tapsi']) vault?.save(name, null);
      if (!storage) return false;
      let complete = true;
      for (const key of [...Object.values(KEYS), 'besrah:services:v1', 'besrah:assistant-prompts:v2']) {
        try {
          storage.removeItem(key);
          if (storage.getItem(key) !== null) complete = false;
        } catch { complete = false; }
      }
      snapp = snappPay = tapsi = null;
      return complete;
    },
    snappPayLink: () => (snappPay ? { phoneHint: snappPay.phoneHint, since: snappPay.since } : null),
    snappPaySession: () => snappPay?.session ?? null,
    setSnappPaySession(session, phoneHint) {
      if (session === null) { vault?.save('snappPay', null); snappPay = null; try { storage?.removeItem(KEYS.snappPay); } catch { /* ignore */ } emit('snappPay'); return; }
      if (!validSnappPaySession(session) || (!snappPay && phoneHint === undefined)) return;
      snappPay = { session, phoneHint: /^\d{4}$/.test(phoneHint ?? '') ? phoneHint : (snappPay?.phoneHint ?? '0000'), since: snappPay?.since ?? Date.now() };
      vault?.save('snappPay', snappPay, phoneHint !== undefined);
      emit('snappPay');
    },
    tapsiLink: () => (tapsi ? { phoneHint: tapsi.phoneHint, since: tapsi.since } : null),
    tapsiSession: () => tapsi?.session ?? null,
    setTapsiSession(session, phoneHint) {
      if (session === null) { vault?.save('tapsi', null); tapsi = null; try { storage?.removeItem(KEYS.tapsi); } catch { /* ignore */ } emit('tapsi'); return; }
      if (!validTapsiSession(session) || (!tapsi && phoneHint === undefined)) return;
      tapsi = { session: { accessToken: session.accessToken, refreshToken: session.refreshToken }, phoneHint: /^\d{4}$/.test(phoneHint ?? '') ? phoneHint : (tapsi?.phoneHint ?? '0000'), since: tapsi?.since ?? Date.now() };
      vault?.save('tapsi', tapsi, phoneHint !== undefined);
      emit('tapsi');
    },
    snappLink: () => (snapp ? { phoneHint: snapp.phoneHint, since: snapp.since } : null),
    snappSession: () => snapp?.session ?? null,
    setSnappSession(session, phoneHint) {
      if (session === null) { vault?.save('snapp', null); snapp = null; try { storage?.removeItem(KEYS.snapp); } catch { /* ignore */ } emit('snapp'); return; }
      if (!validSnappSession(session) || (!snapp && phoneHint === undefined)) return;
      snapp = { session, phoneHint: /^\d{4}$/.test(phoneHint ?? '') ? phoneHint : (snapp?.phoneHint ?? '0000'), since: snapp?.since ?? Date.now() };
      vault?.save('snapp', snapp, phoneHint !== undefined);
      emit('snapp');
    },
    recents: () => [...state.recents],
    favourites: () => [...state.favs],
    last: () => state.last,
    themePref: () => state.theme,
    settings: () => ({ ...state.settings }),
    setting: key => state.settings[key] ?? SETTINGS[key]?.def,
    setSetting(key, value) { const spec = SETTINGS[key]; if (!spec || !spec.ok(value) || state.settings[key] === value) return; state.settings = { ...state.settings, [key]: value }; save('settings'); },
    resetSettings() { state.settings = sanitizeSettings(null); save('settings'); },
    savedChoices: () => state.savedChoices.map(x => ({...x})),
    mealPlan: () => state.mealPlan.map(x => ({...x})),
    setMealPlanEntry(entry) {
      const safe = sanitizeMealPlanEntry(entry);
      if (!safe) return false;
      state.mealPlan = [...state.mealPlan.filter(x => x.day !== safe.day || x.slot !== safe.slot),safe]
        .sort((a,b) => a.day-b.day || MEAL_SLOTS.indexOf(a.slot)-MEAL_SLOTS.indexOf(b.slot));
      save('mealPlan'); return true;
    },
    removeMealPlanEntry(day,slot) {
      const n=state.mealPlan.filter(x=>x.day!==day||x.slot!==slot);
      if(n.length!==state.mealPlan.length){state.mealPlan=n;save('mealPlan');}
    },
    clearMealPlan() {state.mealPlan=[];save('mealPlan');},
    isSavedChoice(kind,id) { return state.savedChoices.some(x => x.kind === kind && x.id === id); },
    toggleSavedChoice(kind, item) {
      const safe = sanitizeSavedChoice({...item,kind});
      if (!safe) return {on:false,reason:'invalid'};
      const i=state.savedChoices.findIndex(x=>x.kind===kind&&x.id===safe.id);
      if (i>=0) {
        state.savedChoices.splice(i,1); save('choices'); return {on:false};
      }
      if (state.savedChoices.length>=MAX_SAVED) return {on:false,reason:'full'};
      state.savedChoices.unshift(safe); save('choices'); return {on:true};
    },
    removeSavedChoice(kind,id) {
      const next=state.savedChoices.filter(x=>x.kind!==kind||x.id!==id);
      if(next.length!==state.savedChoices.length){state.savedChoices=next;save('choices');}
    },
    clearSavedChoices() { state.savedChoices=[]; save('choices'); },
    dismissedSuggestions(now = Date.now()) { return Object.keys(state.dismissed).filter(id => state.dismissed[id] > now); },
    dismissSuggestion(id, now = Date.now()) {
      if (!isSuggestionId(id)) return false;
      const live = Object.entries(state.dismissed).filter(([, until]) => until > now);
      const next = Object.fromEntries(live.filter(([key]) => key !== id).slice(-(MAX_DISMISSED - 1)));
      next[id] = now + DISMISS_TTL_MS; state.dismissed = next; save('dismissed'); return true;
    },
    activeTrip(nowSec = Math.floor(Date.now() / 1000)) {
      if (state.activeTrip && nowSec >= state.activeTrip.endsAt) { state.activeTrip = null; save('activeTrip'); }
      return state.activeTrip ? { ...state.activeTrip, ride: state.activeTrip.ride ? { ...state.activeTrip.ride } : null } : null;
    },
    startActiveTrip(trip, nowSec = Math.floor(Date.now() / 1000)) {
      const safe = sanitizeActiveTrip({ ...trip, startedAt: nowSec });
      if (!safe || nowSec >= safe.endsAt) return false;
      state.activeTrip = safe; save('activeTrip');
      if (state.settings.liveTrip !== false) nativeTrip('start', safe);
      return true;
    },
    endActiveTrip() { if (state.activeTrip) { state.activeTrip = null; save('activeTrip'); } nativeTrip('end'); },
    clearDismissed() { if (Object.keys(state.dismissed).length) { state.dismissed = {}; save('dismissed'); } },
    prefs: () => ({ ...state.prefs }),
    setPrefs(values) { state.prefs = sanitizePrefs(values); save('prefs'); },
    suggestLocation: () => state.suggestLocation,
    setSuggestLocation(on) { state.suggestLocation = Boolean(on); save('suggest'); },
    isFavourite: name => state.favs.includes(name),
    addRecent(name) {
      if (!isName(name)) return;
      state.recents = [name, ...state.recents.filter(n => n !== name)].slice(0, maxRecents);
      save('recents');
    },
    clearRecents() { state.recents = []; save('recents'); },
    setLast(name) { if (!isName(name)) return; state.last = name; save('last'); },
    setThemePref(value) { if (!THEMES.includes(value)) return; state.theme = value; save('theme'); },
    toggleFavourite(name) {
      if (!isName(name)) return { on: false, reason: 'invalid' };
      if (state.favs.includes(name)) { state.favs = state.favs.filter(n => n !== name); save('favs'); return { on: false }; }
      if (state.favs.length >= maxFavourites) return { on: false, reason: 'full' };
      state.favs = [...state.favs, name]; save('favs'); return { on: true };
    },
    // Forget names that are not real stations any more (the list can change between releases).
    prune(valid) {
      const keep = new Set(valid);
      const recents = state.recents.filter(n => keep.has(n)), favs = state.favs.filter(n => keep.has(n));
      if (recents.length !== state.recents.length) { state.recents = recents; save('recents'); }
      if (favs.length !== state.favs.length) { state.favs = favs; save('favs'); }
      if (state.last && !keep.has(state.last)) { state.last = null; try { storage?.removeItem(KEYS.last); } catch { /* ignore */ } emit('last'); }
    },
    // ── saved places ──
    places: () => state.places.map(p => ({ ...p })),
    place: id => { const p = state.places.find(x => x.id === id); return p ? { ...p } : null; },
    savePlace(input) {
      const id = input?.id && state.places.some(p => p.id === input.id) ? input.id : newPlaceId();
      const safe = sanitizePlace({ ...input, id });
      if (!safe) return null;
      const i = state.places.findIndex(p => p.id === id);
      if (i < 0 && state.places.length >= MAX_PLACES) return null;
      if (i < 0) state.places = [...state.places, safe]; else state.places = state.places.map(p => (p.id === id ? safe : p));
      save('places'); return { ...safe };
    },
    removePlace(id) {
      if (!state.places.some(p => p.id === id)) return;
      state.places = state.places.filter(p => p.id !== id); save('places');
      if (state.activePlace === id) { state.activePlace = null; save('activePlace'); }
      const r = sanitizeRoutine(state.routine, new Set(state.places.map(p => p.id)));
      if (r.blocks.length !== state.routine.blocks.length) { state.routine = r; save('routine'); }
    },
    // «where I am» chosen in a header: a saved place id, 'gps' (read the phone's position), or null (not chosen)
    activePlace: () => state.activePlace,
    setActivePlace(id) { const v = id === 'gps' || state.places.some(p => p.id === id) ? id : null; if (v !== state.activePlace) { state.activePlace = v; save('activePlace'); } },
    // ── weekly routine ──
    assistantPrompts: () => read('besrah:assistant-prompts:v2') === 'yes',
    setAssistantPrompts(enabled) { write('besrah:assistant-prompts:v2', enabled === true ? 'yes' : 'no'); },
    routine: () => JSON.parse(JSON.stringify(state.routine)),
    setRoutine(r) { state.routine = sanitizeRoutine(r, new Set(state.places.map(p => p.id))); save('routine'); return JSON.parse(JSON.stringify(state.routine)); },
    routineAnswer: key => state.routineAnswers[key] ?? null,
    answerRoutine(key, answer) {
      if (!ANSWER_KEY.test(key) || !ANSWERS.includes(answer)) return false;
      const next = Object.fromEntries(Object.entries({ ...state.routineAnswers, [key]: answer }).slice(-30));
      state.routineAnswers = next; save('routineAnswers'); return true;
    },
    // ── Snapp Pay credit history (device only): one snapshot a day, the last one of that day wins ──
    creditHistory: () => state.creditHistory.map(x => ({ ...x })),
    recordCredit(snap) {
      if (!snap || !/^\d{4}-\d{2}-\d{2}$/.test(snap.d) || !Number.isFinite(snap.total)) return;
      const keep = { d: snap.d, total: snap.total, balance: Number.isFinite(snap.balance) ? snap.balance : null, debt: Number.isFinite(snap.debt) ? snap.debt : null,
        score: Number.isFinite(snap.score) ? snap.score : null, settlePassed: snap.settlePassed === true, contractEnd: typeof snap.contractEnd === 'string' ? snap.contractEnd.slice(0, 10) : null };
      state.creditHistory = [...state.creditHistory.filter(x => x.d !== keep.d), keep].sort((a, b) => a.d.localeCompare(b.d)).slice(-180);
      save('creditHistory');
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
