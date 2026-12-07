// The person's own Tapsi inside Besrah: «حساب تپسی» in Profile (number -> SMS code), a request sheet with Tapsi's price
// offer («پیشنهاد قیمت») steps, and the ride after it: searching, the driver with car, plate and phone, and cancelling.
// While Tapsi is still looking for a driver the request is withdrawn for free; after a driver took it Tapsi's own reasons
// are asked first and its warning (a fee may apply) is shown before the second tap. Sessions stay on this device only.
import { h } from './dom.js';
import { brandMark, openRideApp } from './ride-brand.js';
import { fa } from '../format.js';
import { keepFocus, otpDigits, otpField, phoneDigits } from './otp.js';

const toman = n => `${Number(n).toLocaleString('fa-IR')} تومان`;
const faDigits = s => String(s).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

const ERRORS = {
  bad_phone: 'شمارهٔ همراه درست نیست؛ مثلاً ۰۹۱۲۱۲۳۴۵۶۷.',
  bad_code: 'کد پیامک را کامل بنویسید.',
  wrong_code: 'کد درست نبود؛ دوباره بنویسید یا کد تازه بگیرید.',
  login_expired: 'زمان ورود تمام شد؛ دوباره کد بگیرید.',
  not_registered: 'این شماره در تپسی ثبت‌نام نکرده است؛ یک بار در خود تپسی ثبت‌نام کنید.',
  blocked: 'تپسی ورود با این شماره را فعلاً نپذیرفت.',
  rate_limited: 'درخواست‌ها زیاد شد؛ چند دقیقه بعد دوباره امتحان کنید.',
  not_configured: 'اتصال تپسی روی سرور بسراه فعال نیست.',
  unavailable: 'تپسی الان پاسخ نداد؛ کمی بعد دوباره امتحان کنید.',
};
const errorText = e => ERRORS[e?.reason] ?? ERRORS[e?.kind === 'rate_limited' ? 'rate_limited' : 'unavailable'];

/** «حساب تپسی» in Profile. */
export function createTapsiLinkCard({ api, store, onLinked = () => {} }) {
  const S = { step: 'phone', phone: '', loginId: null, captcha: null, code: '', busy: false, message: '', resendAt: 0 };
  const el = h('section', { class: ['cm-card', 'about-card', 'tapsi-link'], 'aria-labelledby': 'pf-tapsi' });
  const codeField = otpField({ label: 'کد پیامک تپسی', length: 5, onComplete: c => { if (!S.busy && S.step === 'code') verify(c); } });
  const phoneInput = h('input', { class: 'fd-input', dir: 'ltr', type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '۰۹۱۲۱۲۳۴۵۶۷', 'aria-label': 'شمارهٔ همراه تپسی' });
  phoneInput.addEventListener('input', () => { S.phone = phoneInput.value; });
  const captchaInput = h('input', { class: 'fd-input', dir: 'ltr', type: 'text', inputmode: 'numeric', maxlength: '12', autocomplete: 'off', 'aria-label': 'پاسخ تصویر امنیتی تپسی' });

  async function sendCode(again = false) {
    if (S.busy) return;
    S.phone = phoneDigits(S.phone);
    if (!/^09\d{9}$/.test(S.phone)) { S.message = ERRORS.bad_phone; draw(); return; }
    S.busy = true; S.message = ''; draw();
    try {
      const r = await api.tapsiOtp(S.phone, again ? S.loginId : null);
      S.loginId = r.loginId; S.captcha = r.captcha ?? null; S.step = 'code'; S.code = ''; codeField.clear();
      S.resendAt = Date.now() + (r.resendAfterS ?? 120) * 1000;
      S.message = 'کد پیامک تپسی برای شما فرستاده شد.';
    } catch (e) { S.message = errorText(e); }
    S.busy = false; draw();
    if (S.step === 'code') codeField.focus();
  }
  async function verify(raw) {
    if (S.busy) return;
    const code = otpDigits(raw, 5);
    if (!/^\d{4,6}$/.test(code)) { S.message = ERRORS.bad_code; draw(); codeField.focus(); return; }
    const captcha = S.captcha ? phoneDigits(captchaInput.value).trim() : '';
    S.busy = true; S.message = ''; S.code = code; draw();
    try {
      const r = await api.tapsiVerify(S.loginId, code, captcha || undefined);
      if (r.status === 'captcha') { S.captcha = r.captcha ?? null; captchaInput.value = ''; S.message = 'تپسی برای تأیید کد، تصویر امنیتی خواسته است؛ عدد تصویر را بنویسید و دوباره «ورود» را بزنید.'; }
      else {
        store.setTapsiSession(r.session, S.phone.slice(-4));
        Object.assign(S, { step: 'phone', phone: '', loginId: null, captcha: null, code: '' }); phoneInput.value = ''; codeField.clear();
        S.message = 'حساب تپسی شما وصل شد.'; onLinked();
      }
    } catch (e) {
      S.message = errorText(e);
      if (e?.reason === 'login_expired') { S.step = 'phone'; S.loginId = null; }
    }
    S.busy = false; draw();
  }

  function draw() {
    const link = store.tapsiLink?.();
    const kids = [h('header', { class: 'ride-head' }, brandMark('tapsi'), h('h2', { class: 'about-card__title', id: 'pf-tapsi', text: 'حساب تپسی' }))];
    if (link) {
      kids.push(h('p', { class: 'pf-state', text: `وصل است (شمارهٔ …${faDigits(link.phoneHint)}).` }),
        h('p', { class: 'fd-note', text: 'قیمت تپسی با حساب خود شما پرسیده می‌شود و می‌توانید از صفحهٔ سفر، تپسی بگیرید، وضعیت راننده را ببینید و سفر را لغو کنید. هر درخواست جداگانه تأیید می‌شود.' }),
        h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { store.setTapsiSession(null); S.message = 'اتصال تپسی از این دستگاه برداشته شد.'; draw(); } }, 'قطع اتصال')));
    } else {
      kids.push(h('p', { class: 'fd-note', text: 'با ورود به تپسی خودتان، قیمت تپسی با حساب شما نمایش داده می‌شود و می‌توانید از همین‌جا تپسی بگیرید یا اسنپ و تپسی را با هم درخواست کنید. نشست تپسی فقط روی همین دستگاه می‌ماند و در سرور ذخیره نمی‌شود.' }));
      if (S.step === 'phone') {
        if (phoneInput.value !== S.phone) phoneInput.value = S.phone;
        kids.push(phoneInput, h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: 'cm-btn', disabled: S.busy ? 'true' : null, onClick: () => { S.phone = phoneInput.value.trim(); sendCode(); } }, 'دریافت کد پیامک')));
      } else {
        kids.push(codeField.el);
        if (S.captcha) kids.push(h('img', { class: 'snapp-link__captcha', src: S.captcha, alt: 'تصویر امنیتی تپسی', width: 150, height: 50 }), captchaInput);
        const wait = Math.max(0, Math.ceil((S.resendAt - Date.now()) / 1000));
        kids.push(h('div', { class: 'fd-actions' },
          h('button', { type: 'button', class: 'cm-btn', disabled: S.busy ? 'true' : null, onClick: () => verify(codeField.el.value) }, 'ورود به تپسی'),
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], disabled: S.busy || wait > 0 ? 'true' : null, onClick: () => sendCode(true) }, wait > 0 ? `کد تازه (${fa(wait)} ثانیه)` : 'کد تازه'),
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { S.step = 'phone'; S.loginId = null; S.message = ''; draw(); } }, 'تغییر شماره')));
      }
    }
    if (S.message) kids.push(h('p', { class: 'tp-status', role: 'status', text: S.message }));
    keepFocus(el, () => el.replaceChildren(...kids.filter(Boolean)));
  }
  draw();
  return { el, draw };
}

export const TAPSI_LABEL = {
  searching: 'تپسی در حال پیدا کردن راننده است…', accepted: 'راننده پیدا شد و در راه است.', arrived: 'راننده به مبدأ رسیده است.',
  boarded: 'در سفر هستید.', finished: 'سفر تمام شد.', cancelled: 'سفر لغو شد.', no_driver: 'تپسی راننده‌ای پیدا نکرد.',
  none: 'این درخواست دیگر در تپسی فعال نیست.', unknown: 'وضعیت سفر از تپسی خوانده نشد.',
};
const DONE = new Set(['finished', 'cancelled', 'no_driver', 'none']);
export const TAPSI_POLL_MS = 4000;
const POLL_MAX_MS = 20 * 60 * 1000;

/**
 * After a request: Tapsi's state every few seconds (searching, the driver with car, plate and phone, arrival), with a cancel
 * button while it is possible. `onPhase(phase)` lets the «both at once» sheet react when this side finds a driver.
 */
export function tapsiTracker({ api, store, ride, pollMs = TAPSI_POLL_MS, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, onPhase = null, onDriverLocation = null }) {
  const title = h('p', { class: 'snapp-ride__state', role: 'status', 'aria-live': 'polite' }, TAPSI_LABEL.searching);
  const elapsed = h('small', { class: 'snapp-ride__time' });
  const info = h('p', { class: 'fd-note' });
  const driver = h('div', { class: 'tapsi-ride__driver', hidden: true });
  const warn = h('p', { class: 'snapp-ride__warn', role: 'alert', hidden: true });
  const reasons = h('div', { class: 'tapsi-ride__reasons', hidden: true });
  const keep = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], hidden: true }, 'سفر بماند');
  const cancel = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'] }, 'لغو درخواست');
  const el = h('section', { class: ['snapp-ride', 'tapsi-ride', 'cm-card'], 'aria-label': 'وضعیت سفر تپسی' }, title, elapsed, info, driver, warn, reasons, h('div', { class: 'fd-actions' }, cancel, keep));
  const started = now();
  let last = { rideId: ride.rideId, batchId: ride.batchId ?? null, phase: ride.phase ?? 'searching', statusText: ride.statusText ?? null, priceToman: ride.priceToman ?? null, driver: null };
  let timer = null, stopped = false, busy = false, confirming = false, chosen = null;
  const mmss = ms => { const t = Math.max(0, Math.round(ms / 1000)); return fa(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`); };
  const session = () => store?.tapsiSession?.();
  const keepSession = r => { if (r?.session) store.setTapsiSession(r.session); };

  function draw() {
    const p = last.phase;
    title.textContent = TAPSI_LABEL[p] ?? TAPSI_LABEL.unknown;
    elapsed.textContent = p === 'searching' ? `زمان جست‌وجو: ${mmss(now() - started)}` : '';
    info.textContent = [last.statusText && p !== 'searching' ? last.statusText : null, Number.isInteger(last.priceToman) ? `مبلغ سفر: ${toman(last.priceToman)} (نقدی)` : null].filter(Boolean).join(' · ');
    const d = last.driver;
    driver.hidden = !d;
    if (d) {
      driver.replaceChildren(
        h('b', { text: d.name ? `راننده: ${d.name}` : 'راننده' }),
        d.vehicle ? h('span', { text: `خودرو: ${d.vehicle}` }) : null,
        d.plate ? h('bdi', { class: 'tapsi-ride__plate', text: `پلاک: ${d.plate}` }) : null,
        Number.isInteger(last.driverEtaMin) && p === 'accepted' ? h('span', { text: `رسیدن راننده حدود ${fa(last.driverEtaMin)} دقیقهٔ دیگر` }) : null,
        d.phone ? h('a', { class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], href: `tel:${d.phone}` }, 'تماس با راننده') : null);
    }
    const canCancel = p === 'searching' || p === 'accepted' || p === 'arrived';
    cancel.hidden = !canCancel;
    if (!canCancel) endConfirm(false);
    if (!confirming) cancel.textContent = p === 'searching' ? 'لغو درخواست' : 'لغو سفر (پس از پذیرش راننده ممکن است هزینه داشته باشد)';
    onPhase?.(p);
  }
  function endConfirm(redraw = true) { confirming = false; chosen = null; warn.hidden = true; reasons.hidden = true; keep.hidden = true; if (redraw) draw(); }
  keep.addEventListener('click', () => endConfirm());

  async function tick() {
    timer = null;
    if (stopped) return;
    const s = session();
    if (!s) { title.textContent = 'حساب تپسی از این دستگاه جدا شده است؛ وضعیت سفر را در تپسی ببینید.'; return; }
    try {
      const r = await api.tapsiRideStatus(s, last.rideId);
      keepSession(r);
      if (stopped) return;
      if (r.ride) last = { ...last, ...r.ride };
      else if (!busy) last = { ...last, phase: last.phase === 'searching' && now() - started > 5 * 60_000 ? 'no_driver' : 'none', driver: null };
      draw();
      if (last.driver && Number.isFinite(last.driver.lat) && Number.isFinite(last.driver.lon)) onDriverLocation?.({ lat: last.driver.lat, lon: last.driver.lon, bearing: last.driver.bearing, phase: last.phase });
      if (DONE.has(last.phase)) { stop(); return; }
    } catch (e) {
      if (stopped) return;
      if (e?.status === 401) { title.textContent = 'اتصال حساب تپسی منقضی شده است؛ وضعیت سفر را در تپسی ببینید.'; store.setTapsiSession(null); stop(); return; }
      title.textContent = 'وضعیت سفر الان از تپسی نرسید؛ دوباره تلاش می‌شود.';
    }
    if (now() - started > POLL_MAX_MS) { stop(); return; }
    timer = setTimer(tick, pollMs);
  }

  async function doCancel(reason = null) {
    const s = session();
    if (!s) return false;
    busy = true; cancel.setAttribute('disabled', '');
    title.textContent = last.phase === 'searching' ? 'در حال لغو درخواست…' : 'در حال لغو سفر…';
    try {
      keepSession(await api.tapsiRideCancel(s, last.rideId, last.batchId, last.phase === 'searching' ? 'searching' : last.phase, reason));
      last = { ...last, phase: 'cancelled', driver: null };
      endConfirm(false); draw(); stop();
      return true;
    } catch (e) {
      title.textContent = e?.providerMessage ? `لغو تأیید نشد: ${e.providerMessage}` : 'لغو تأیید نشد؛ وضعیت را در تپسی بررسی کنید.';
      return false;
    } finally { busy = false; cancel.removeAttribute('disabled'); }
  }
  cancel.addEventListener('click', async () => {
    if (busy) return;
    if (last.phase === 'searching') { await doCancel(); return; }
    if (!confirming) {
      // A driver took the ride: Tapsi's own reasons and warning first, the cancel itself on the second tap.
      confirming = true; keep.hidden = false; cancel.setAttribute('disabled', '');
      let r = { reasons: [], warning: null };
      try { const s = session(); if (s) { r = await api.tapsiCancelReasons(s, last.rideId); keepSession(r); } } catch { /* cancelled without a reason */ }
      warn.textContent = r.warning || 'راننده سفر را پذیرفته است؛ لغو در این مرحله ممکن است هزینه داشته باشد.';
      warn.hidden = false;
      chosen = r.reasons[0]?.key ?? null;
      reasons.replaceChildren(...r.reasons.map(x => h('label', { class: 'tapsi-ride__reason' },
        h('input', { type: 'radio', name: `tapsi-reason-${last.rideId}`, value: x.key, ...(x.key === chosen ? { checked: '' } : {}), onChange: () => { chosen = x.key; } }), h('span', { text: x.text }))));
      reasons.hidden = !r.reasons.length;
      cancel.textContent = 'بله، سفر لغو شود'; cancel.removeAttribute('disabled');
      return;
    }
    await doCancel(chosen);
  });
  function stop() { stopped = true; if (timer !== null) clearTimer(timer); timer = null; onDriverLocation?.(null); }
  draw();
  return {
    el, start() { stopped = false; if (timer === null) tick(); }, stop,
    get last() { return last; },
    /** for «both at once»: withdraw this request if it is still looking for a driver (free); true when withdrawn */
    async cancelIfSearching() { if (stopped || last.phase !== 'searching') return false; return doCancel(); },
  };
}

/**
 * «درخواست تپسی» for one service: a fresh price from the person's own Tapsi, Tapsi's price-offer steps (higher price,
 * driver found sooner), then the request after an explicit confirm, and the tracker. `embedded` drops the sheet header and
 * the own confirm button (the «both at once» sheet sends both with one button).
 */
export function createTapsiRequest({ api, store, service, from, to, fromName, toName, onClose = () => {}, onPhase = null, onDriverLocation = null, embedded = false }) {
  const message = h('p', { class: 'tp-status', role: 'status' });
  const stepBox = h('div', { class: 'snapp-flexi', hidden: true });
  const trackerSlot = h('div', { class: 'snapp-ride-slot' });
  let step = 0, quoted = null, quoteExpires = 0, closed = false, tracker = null, sending = false;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const confirm = h('button', { type: 'button', class: ['cm-btn', 'ride-btn--tapsi'], disabled: true, onClick: () => send() }, 'تأیید و ارسال درخواست تپسی');

  async function quote() {
    confirm.disabled = true;
    const session = store?.tapsiSession?.();
    if (!session) { message.textContent = 'برای درخواست از همین‌جا، حساب تپسی را در پروفایل وصل کنید یا در تپسی ادامه دهید.'; return false; }
    message.textContent = 'در حال دریافت قیمت از تپسی…';
    try {
      const data = await api.tapsiPrice(from, to, controller?.signal, session);
      if (data.session) store.setTapsiSession(data.session);
      if (closed) return false;
      const s = data.services.find(x => x.key === service.key && x.enabled && Number.isInteger(x.priceToman));
      if (!s) { message.textContent = 'این سرویس تپسی الان برای این مسیر در دسترس نیست.'; return false; }
      quoted = s;
      const at = Date.parse(data.retrievedAt);
      quoteExpires = (Number.isFinite(at) ? at : Date.now()) + Math.min(60, data.ttlS || 60) * 1000;
      drawSteps();
      confirm.disabled = false;
      return true;
    } catch (e) {
      if (closed) return false;
      if (e?.status === 401) { store.setTapsiSession(null); message.textContent = 'اتصال تپسی منقضی شد؛ در پروفایل دوباره وارد شوید.'; return false; }
      message.textContent = 'قیمت این مسیر از تپسی دریافت نشد؛ می‌توانید در تپسی ادامه دهید.';
      return false;
    }
  }
  function drawSteps() {
    const prices = quoted?.stepPrices?.length ? quoted.stepPrices : [quoted.priceToman];
    if (prices.length < 2) {
      step = 0; stepBox.hidden = true; stepBox.replaceChildren();
      message.textContent = `قیمت تپسی: ${toman(prices[0])}. «پیشنهاد قیمت» این سرویس در خود تپسی و هنگام جست‌وجوی راننده می‌آید.`;
      return;
    }
    if (step >= prices.length) step = quoted.defaultStep ?? 0;
    const price = h('b', { class: 'snapp-flexi__price' });
    const hint = h('small', { class: 'snapp-flexi__hint' });
    const range = h('input', { type: 'range', min: '0', max: String(prices.length - 1), step: '1', value: String(step), class: 'snapp-flexi__range', 'aria-label': 'پیشنهاد قیمت تپسی' });
    const minus = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], 'aria-label': 'قیمت کمتر', onClick: () => move(step - 1) }, '−');
    const plus = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], 'aria-label': 'قیمت بیشتر', onClick: () => move(step + 1) }, '+');
    const show = () => {
      range.value = String(step);
      price.textContent = toman(prices[step]);
      range.setAttribute('aria-valuetext', toman(prices[step]));
      const d = prices[step] - prices[0];
      hint.textContent = d > 0 ? `${toman(d)} بیشتر از قیمت پایه؛ تپسی زودتر راننده پیدا می‌کند.` : 'قیمت پایهٔ تپسی';
      minus.disabled = step === 0; plus.disabled = step === prices.length - 1;
    };
    const move = n => { step = Math.min(prices.length - 1, Math.max(0, n)); show(); };
    range.addEventListener('input', () => move(Number(range.value)));
    stepBox.replaceChildren(h('div', { class: 'snapp-flexi__row' }, plus, price, minus), range, hint);
    stepBox.hidden = false;
    message.textContent = 'پیشنهاد قیمت تپسی: با نوار، مبلغ را بالا ببرید تا راننده زودتر پیدا شود؛ تپسی همین مبلغ را ثبت می‌کند.';
    show();
  }
  /** Sends the request (after a fresh quote when the old one expired). Resolves true when Tapsi accepted the request. */
  async function send() {
    if (sending || closed || tracker) return false;
    if (!quoted || Date.now() >= quoteExpires) { if (!(await quote())) return false; }
    const session = store?.tapsiSession?.();
    if (!session) return false;
    sending = true; confirm.disabled = true;
    message.textContent = 'در حال ارسال درخواست به تپسی…';
    try {
      const r = await api.tapsiRequest(session, from, to, service.key, step);
      if (r.session) store.setTapsiSession(r.session);
      message.textContent = `درخواست در تپسی ثبت شد${r.code ? ` (کد سفر ${r.code})` : ''}.`;
      stepBox.hidden = true; confirm.hidden = true;
      tracker = tapsiTracker({ api, store, ride: r, onPhase, onDriverLocation });
      trackerSlot.replaceChildren(tracker.el);
      tracker.start();
      return true;
    } catch (e) {
      message.textContent = e?.reason === 'service_unavailable' ? 'این سرویس تپسی همین الان در دسترس نیست.'
        : e?.providerMessage ? `تپسی درخواست را نپذیرفت: ${e.providerMessage}`
        : 'ثبت درخواست تأیید نشد. پیش از درخواست دوباره، وضعیت سفر را در تپسی بررسی کنید.';
      confirm.disabled = false;
      return false;
    } finally { sending = false; }
  }
  const pointLabel = ({ lat, lon }) => fa(`${lat.toFixed(5)}، ${lon.toFixed(5)}`);
  const el = h('div', { class: embedded ? 'tapsi-request tapsi-request--embedded' : 'tp-map tapsi-request' },
    embedded ? h('header', { class: 'ride-head' }, brandMark('tapsi'), h('h3', { class: 'snapp-price__title', text: service.name }))
      : h('header', { class: 'tp-map__head' },
        h('h2', { id: 'tapsi-request-title', text: `درخواست ${service.name}` }),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: onClose }, 'بستن')),
    embedded ? null : h('p', { text: `مبدأ: ${fromName || 'نقطهٔ انتخابی'} (${pointLabel(from)})` }),
    embedded ? null : h('p', { text: `مقصد: ${toName || 'نقطهٔ انتخابی'} (${pointLabel(to)})` }),
    stepBox, message, trackerSlot,
    embedded ? null : h('div', { class: 'fd-actions' }, confirm,
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => openRideApp('tapsi', { from, to }) }, 'ادامه در تپسی')));
  return {
    el, quote, send,
    get tracker() { return tracker; },
    cancelIfSearching: async () => (tracker ? tracker.cancelIfSearching() : false),
    close() { closed = true; controller?.abort?.(); tracker?.stop(); },
  };
}
