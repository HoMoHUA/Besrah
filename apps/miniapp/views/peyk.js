// Quotes only. Booking requires a separate, explicit action in the provider app.
import { h, icon, backButton } from '../ui/dom.js';
import { loading } from '../ui/loading.js';
import { openOutside } from '../ui/open-url.js';
import { BRANDS } from '../ui/ride-brand.js';
import { resolveUserCoords } from '../logic.js';

const links = { snapp: 'https://app.snapp.taxi/', tapsi: 'https://app.tapsi.cab/' };
const note = text => h('p', { class: 'fd-note', text });
const button = (label, onClick) => h('button', { type: 'button', class: 'cm-chip fd-chip', onClick }, label);
const point = ({ lat, lon }) => ({ lat, lon });

export function courierQuotes(provider, data, now = Date.now()) {
  const at = Date.parse(data?.retrievedAt);
  const until = at + Math.min(600, data?.ttlS) * 1000;
  if (!Number.isFinite(until) || until <= now || at > now + 60000) return [];
  return (data.services || []).flatMap(s => {
    // Mirrors the parcel services excluded from the passenger picker.
    if (!s.enabled || !(provider === 'snapp' ? s.id === 5 : provider === 'tapsi' && s.group === 'delivery')) return [];
    const price = s.stepPrices?.[s.defaultStep] ?? s.priceToman;
    if (!Number.isSafeInteger(price) || price <= 0) return [];
    return [{ provider, price, name: s.name, at, until, eta: s.etaMin, subtitle: s.subtitle }];
  });
}

export function createPeyk({ actions, api, store }) {
  let quote, expires, search, generation = 0;
  const results = h('div', { class: 'jr-stack', 'aria-live': 'polite' });
  const stops = [null, null];
  const submit = h('button', { type: 'button', class: 'cm-btn', onClick: compare }, 'مقایسهٔ کرایه‌ها');
  const options = h('div', { class: 'jr-stack' });
  const saved = h('div', { class: 'fd-scroll' });
  let active = 0;
  function cancel() {
    ++generation;
    search?.abort();
    quote?.abort();
    clearTimeout(expires);
    options.replaceChildren();
    results.replaceChildren();
    submit.disabled = false;
  }
  function pick(i, place) {
    cancel();
    stops[i] = place;
    inputs[i].value = place.name;
    active = 1 - i;
    savedPlaces();
    if (!stops[active]) inputs[active].focus();
    else submit.focus();
  }
  const inputs = ['مبدأ', 'مقصد'].map((label, i) => h('input', {
    class: 'fd-input', placeholder: label + ' را جست‌وجو کنید', 'aria-label': label, maxlength: 80,
    autocomplete: 'off', enterkeyhint: 'search', onFocus: () => { active = i; savedPlaces(); },
    onInput: () => { cancel(); stops[i] = null; },
    onKeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); find(i); } },
  }));
  function savedPlaces() {
    saved.replaceChildren(...(store.places?.() ?? []).map(p =>
      button(p.title, () => pick(active, { ...point(p), name: p.title }))),
      button('موقعیت فعلی برای ' + (active ? 'مقصد' : 'مبدأ'), () => locate(active)),
      button('آدرس‌ها', () => actions.go('places')));
  }
  async function locate(i) {
    cancel();
    const id = generation;
    options.replaceChildren(loading('در حال دریافت موقعیت…', true));
    try {
      const c = await resolveUserCoords(globalThis.window?.Telegram?.WebApp);
      if (id === generation) pick(i, { name: 'موقعیت فعلی', lat: c.latitude, lon: c.longitude });
    } catch { if (id === generation) options.replaceChildren(note('موقعیت در دسترس نیست. نام مکان را جست‌وجو کنید.')); }
  }
  async function find(i) {
    cancel();
    const q = inputs[i].value.trim();
    if (q.length < 2) { inputs[i].focus(); options.replaceChildren(note('حداقل دو حرف بنویسید.')); return; }
    const id = generation;
    search = new AbortController();
    options.replaceChildren(loading('جست‌وجوی نشانی…'));
    try {
      const { places } = await api.places(q, search.signal, stops[1-i] ? point(stops[1-i]) : undefined);
      if (id !== generation) return;
      options.replaceChildren(note(places.length ? (i ? 'مقصد' : 'مبدأ') + ' را انتخاب کنید' : 'مکانی پیدا نشد. نام محله یا شهر را هم بنویسید.'),
        ...places.map(p => button([p.name, p.area, p.city].filter(Boolean).join(' · '), () => pick(i, p))));
    } catch { if (id === generation) options.replaceChildren(note('جست‌وجوی مکان انجام نشد. دوباره تلاش کنید.')); }
  }
  async function compare() {
    cancel();
    const missing = stops.indexOf(null);
    if (missing >= 0) return find(missing);
    const [from, to] = stops.map(point);
    if (from.lat === to.lat && from.lon === to.lon) return results.replaceChildren(note('مبدأ و مقصد یکسان‌اند.'));
    const id = generation;
    quote = new AbortController();
    const { signal } = quote;
    submit.disabled = true;
    results.replaceChildren(loading('در حال بررسی کرایهٔ پیک…', true));
    const rows = [], unavailable = [];
    let pending = 2;
    function draw() {
      clearTimeout(expires);
      const live = rows.filter(r => r.until > Date.now()).sort((a,b) => a.price - b.price);
      const items = live.map(r => h('div', { class: 'jr-quote cm-card' },
        h('img', { src: BRANDS[r.provider].logo, width: 36, height: 36, alt: '' }),
        h('div', {}, h('b', {}, BRANDS[r.provider].name + ' · ' + r.name),
          note([new Date(r.at).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
            Number.isFinite(r.eta) ? 'رسیدن پیک حدود ' + r.eta.toLocaleString('fa-IR') + ' دقیقه' : r.subtitle].filter(Boolean).join(' · '))),
        h('strong', {}, r.price.toLocaleString('fa-IR') + ' تومان')));
      if (live.length) expires = setTimeout(draw, Math.max(1, Math.min(...live.map(r => r.until)) - Date.now() + 1));
      results.replaceChildren(...items, ...unavailable.map(note),
        ...(pending ? [note('در حال بررسی سرویس دیگر…')] : []),
        ...(rows.length > live.length ? [note('اعتبار یک یا چند نرخ تمام شد. دوباره استعلام بگیرید.')] : []));
    }
    await Promise.all(Object.keys(links).map(async provider => {
      // The shared quote endpoints never rotate or clear a linked account.
      try {
        const data = provider === 'snapp' ? await api.snappPrice(from, to, null, signal) : await api.tapsiPrice(from, to, signal);
        if (id !== generation) return;
        const offers = courierQuotes(provider, data);
        rows.push(...offers);
        if (!offers.length) unavailable.push(BRANDS[provider].name + ' برای این مسیر نرخ فعال پیک نداد.');
      } catch { unavailable.push('استعلام ' + BRANDS[provider].name + ' در دسترس نیست.'); }
      if (id === generation) { pending--; draw(); }
    }));
    if (id === generation) submit.disabled = false;
  }
  const field = i => h('div', { class: 'jr-inline' }, inputs[i], button('جست‌وجو', () => find(i)));
  const swap = h('button', { type:'button', class:'cm-icon-btn', 'aria-label':'جابه‌جایی مبدأ و مقصد', onClick: () => {
    cancel(); stops.reverse();
    [inputs[0].value, inputs[1].value] = [inputs[1].value, inputs[0].value];
  } }, icon('swap'));
  const el = h('div', { class:'view jr-task', dataset:{view:'peyk'} },
    h('header', {class:'metro-head'}, backButton('بازگشت', actions.back), h('h1', {}, 'جورین‌پیک')),
    h('div', {class:'cm-card jr-stack'}, h('div',{class:'jr-inline'},icon('truck_box_fill'),h('b',{},'ارسال بسته'),swap),
      field(0), field(1), saved, options,
      note('برای استعلام، مختصات دو نقطه به اسنپ و تپسی فرستاده می‌شود. نرخ‌ها عمومی و بدون تخفیف حساب شما هستند.'), submit),
    results, h('div',{class:'cm-card jr-stack'},h('b',{},'ادامه در اپ سرویس‌دهنده'),
      note('گزینهٔ ارسال بسته را انتخاب کنید و نشانی، نوع بسته و مبلغ نهایی را آنجا تأیید کنید. در جورین سفارشی ثبت نمی‌شود.'),
      h('div',{class:'jr-inline'},...Object.entries(links).map(([key,url]) =>
        button('باز کردن ' + BRANDS[key].name, () => openOutside(url))))));
  return { el, onShow: savedPlaces, onHide: cancel };
}
