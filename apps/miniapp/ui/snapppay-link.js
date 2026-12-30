// «حساب اسنپ‌پی»: the person logs in to their own Snapp Pay inside Jorin (number -> 6-digit SMS code) and sees their own
// credit: what is left for four instalments, for end-of-month payment and for Snapp's own services, the score and the dates
// to settle. The number and the code pass through Jorin's server to Snapp Pay's login only (not stored or logged); the
// session comes back to this device (store.setSnappPaySession) and the device reads the account from Snapp Pay itself.
import { openOutside } from './open-url.js';
import { h } from './dom.js';
import { fa } from '../format.js';
import { keepFocus, otpDigits, otpField, phoneDigits } from './otp.js';
import { creditChanges, installmentSplit } from '../snapppay.js';
import { EVENTS, ERRORS as PAY_ERRORS, listenInStore, parseOptions } from '../snapppay-instore.js';

const ERRORS = {
  bad_phone: 'شمارهٔ همراه درست نیست؛ مثلاً ۰۹۱۲۱۲۳۴۵۶۷.',
  bad_code: 'کد شش‌رقمی پیامک را کامل بنویسید.',
  wrong_code: 'کد درست نبود؛ دوباره بنویسید.',
  expired: 'کد منقضی شده است؛ «کد تازه» را بزنید.',
  locked: 'به‌دلیل تلاش‌های ناموفق، ورود موقتاً بسته شده است؛ کمی بعد دوباره امتحان کنید.',
  restart: 'مهلت این ورود تمام شد؛ شماره را دوباره بفرستید.',
  rate_limited: 'درخواست‌ها زیاد شد؛ کمی بعد دوباره امتحان کنید.',
  not_configured: 'اتصال اسنپ‌پی هنوز روی سرور جورین فعال نشده است.',
  unavailable: 'اسنپ‌پی الان پاسخ نداد؛ کمی بعد دوباره امتحان کنید.',
};
const faDigits = s => String(s).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const toman = v => (Number.isFinite(v) ? `${v.toLocaleString('fa-IR')} تومان` : 'نامشخص');
const day = iso => { const ms = Date.parse(`${iso}T12:00:00+03:30`); return Number.isFinite(ms) ? new Date(ms).toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long', year: 'numeric' }) : null; };

/** Snapp Pay's own Persian wording first (it says how many tries are left or how long to wait), then ours. */
export function snappPayErrorText(e) {
  if (typeof e?.providerMessage === 'string' && e.providerMessage.trim()) return e.providerMessage.trim();
  if (e?.reason === 'rate_limited' && Number.isFinite(e.retryAfterS)) return `درخواست‌ها زیاد شد؛ ${fa(Math.ceil(e.retryAfterS))} ثانیهٔ دیگر دوباره امتحان کنید.`;
  return ERRORS[e?.reason] ?? ERRORS[e?.kind === 'rate_limited' ? 'rate_limited' : 'unavailable'];
}

export function createSnappPayLinkCard({ api, store, onLinked = () => {}, compact = false }) {
  const S = { step: 'phone', phone: '', loginId: null, masked: null, resendAt: 0, busy: false, message: '', shown: null };
  let tick = 0;
  // The fields and buttons are made once and only their state changes: a redraw (the resend countdown, a page refresh)
  // must never replace the field the person is typing in, or the keyboard closes and a pasted code disappears.
  const el = h('section', { class: ['cm-card', 'about-card', 'spay-link', compact && 'spay-link--compact'], 'aria-labelledby': 'pf-spay' });
  const body = h('div', { class: 'spay-link__body' }), status = h('p', { class: 'tp-status', role: 'status', hidden: true });
  el.append(h('h2', { class: 'about-card__title', id: 'pf-spay', text: 'حساب اسنپ‌پی' }), body, status);
  const phone = h('input', { class: 'fd-input', dir: 'ltr', type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '۰۹۱۲۱۲۳۴۵۶۷', 'aria-label': 'شمارهٔ همراه اسنپ‌پی' });
  phone.addEventListener('input', () => { S.phone = phone.value; });
  phone.addEventListener('keydown', e => { if (e?.key === 'Enter') { S.phone = phone.value; sendCode(); } });
  const code = otpField({ label: 'کد پیامک اسنپ‌پی', onComplete: c => { if (!S.busy && S.step === 'code') verify(c); } });
  const sendBtn = h('button', { type: 'button', class: 'cm-btn', onClick: () => { S.phone = phone.value; sendCode(); } }, 'دریافت کد اسنپ‌پی');
  const verifyBtn = h('button', { type: 'button', class: 'cm-btn', onClick: () => verify(code.value()) }, 'ورود به اسنپ‌پی');
  const resendBtn = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => resend() }, 'کد تازه');
  const otherBtn = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { S.step = 'phone'; S.loginId = null; clearInterval(tick); S.message = ''; draw(); phone.focus?.(); } }, 'شمارهٔ دیگر');
  const sentNote = h('p', { class: 'fd-note' });
  const unlinkBtn = h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { store.setSnappPaySession(null); S.message = 'اتصال اسنپ‌پی از این دستگاه برداشته شد.'; draw(); } }, 'قطع اتصال');
  const toggle = (b, off) => { b.disabled = off; if (off) b.setAttribute('disabled', 'true'); else b.removeAttribute?.('disabled'); };
  function paint() {
    const wait = Math.max(0, Math.ceil((S.resendAt - Date.now()) / 1000));
    toggle(sendBtn, S.busy); toggle(verifyBtn, S.busy); toggle(resendBtn, S.busy || wait > 0);
    sendBtn.textContent = S.busy && S.step === 'phone' ? 'در حال فرستادن کد…' : 'دریافت کد اسنپ‌پی';
    verifyBtn.textContent = S.busy && S.step === 'code' ? 'در حال ورود…' : 'ورود به اسنپ‌پی';
    resendBtn.textContent = wait > 0 ? `کد تازه (${fa(wait)})` : 'کد تازه';
    status.textContent = S.message; status.hidden = !S.message;
  }
  const startTimer = s => {
    S.resendAt = Date.now() + (Number.isFinite(s) ? s : 60) * 1000; clearInterval(tick);
    tick = setInterval(() => { if (Date.now() >= S.resendAt) clearInterval(tick); paint(); }, 1000); tick.unref?.();
  };

  async function sendCode() {
    if (S.busy) return;
    S.phone = phoneDigits(S.phone); phone.value = S.phone;
    if (!/^09\d{9}$/.test(S.phone)) { S.message = ERRORS.bad_phone; paint(); return; }
    S.busy = true; S.message = ''; paint();
    try {
      const r = await api.snappPayLogin(S.phone);
      S.step = 'code'; S.loginId = r.loginId; S.masked = r.masked; code.clear(); startTimer(r.resendAfterS);
      S.message = '';
      sentNote.textContent = r.masked ? `کد اسنپ‌پی به ${faDigits(r.masked)} فرستاده شد.` : 'کد اسنپ‌پی برای شما فرستاده شد.';
    } catch (e) { S.message = snappPayErrorText(e); }
    S.busy = false; draw();
    if (S.step === 'code') code.focus();
  }
  async function resend() {
    if (S.busy) return;
    S.busy = true; S.message = ''; paint();
    try { const r = await api.snappPayResend(S.loginId); startTimer(r.resendAfterS); code.clear(); S.message = 'کد تازه فرستاده شد.'; }
    catch (e) { S.message = snappPayErrorText(e); if (e?.reason === 'restart') { S.step = 'phone'; S.loginId = null; } }
    S.busy = false; draw();
  }
  async function verify(raw) {
    if (S.busy) return;
    const c = otpDigits(raw);
    if (c.length !== 6) { S.message = ERRORS.bad_code; paint(); code.focus(); return; }
    S.busy = true; S.message = ''; paint();
    try {
      const r = await api.snappPayVerify(S.loginId, c);
      store.setSnappPaySession(r.session, r.phoneHint);
      S.step = 'phone'; S.phone = ''; phone.value = ''; S.loginId = null; clearInterval(tick); code.clear(); S.message = 'حساب اسنپ‌پی شما وصل شد.'; S.busy = false; draw(); onLinked();
      return;
    } catch (e) {
      S.message = snappPayErrorText(e);
      if (e?.reason === 'restart' || e?.reason === 'locked') { S.step = 'phone'; S.loginId = null; clearInterval(tick); }
      else code.clear();
    }
    S.busy = false; draw();
    if (S.step === 'code') code.focus();
  }

  // Rebuilds only when what is shown changes (linked / number / code); otherwise only the buttons and the message change.
  function draw() {
    const link = store.snappPayLink?.();
    const shown = link ? `linked:${link.phoneHint}` : S.step;
    if (shown !== S.shown) {
      S.shown = shown;
      keepFocus(el, () => {
        if (link) {
          body.replaceChildren(h('p', { class: 'pf-state', text: `وصل است (شمارهٔ …${faDigits(link.phoneHint)}).` }),
            h('p', { class: 'fd-note', text: 'اعتبار، مانده‌ها و فروشگاه‌ها را گوشی شما مستقیم از اسنپ‌پی می‌گیرد. جورین خریدی انجام نمی‌دهد و پرداختی نمی‌کند.' }),
            h('div', { class: 'fd-actions' }, unlinkBtn));
        } else {
          const intro = h('p', { class: 'fd-note', text: compact ? 'با ورود به اسنپ‌پی خودتان، اعتبار و مانده‌ها و فروشگاه‌های حضوری نزدیک را همین‌جا ببینید. نشست به‌صورت رمزگذاری‌شده روی این دستگاه نگهداری می‌شود.'
            : 'با ورود به اسنپ‌پی خودتان، اعتبار باقی‌مانده (چهار قسط، آخر ماه و خدمات اسنپ)، امتیاز و مهلت تسویه را در جورین می‌بینید و در «خرید با جورین» کالا و فروشگاه‌های حضوری نزدیک را جست‌وجو می‌کنید. نشست اسنپ‌پی فقط روی همین دستگاه می‌ماند و برای ورود بعدی به‌صورت رمزگذاری‌شده نگهداری می‌شود. در دستگاه مشترک، پیش از ترک برنامه اتصال را قطع کنید.' });
          const direct = api.deviceSnappPay ? h('p', { class: 'fd-note', text: 'در برنامهٔ جورین، شماره و کد مستقیم از گوشی شما به اسنپ‌پی می‌رود و از سرور جورین نمی‌گذرد.' }) : null;
          body.replaceChildren(...(S.step === 'phone'
            ? [intro, direct, phone, h('div', { class: 'fd-actions' }, sendBtn)].filter(Boolean)
            : [sentNote, code.el, h('p', { class: 'fd-note otp-hint', text: 'کد شش‌رقمی را بنویسید یا بچسبانید؛ با کامل شدن کد، ورود خودکار انجام می‌شود.' }), h('div', { class: 'fd-actions' }, verifyBtn, resendBtn, otherBtn)]));
        }
      });
    }
    paint();
  }
  draw();
  return { el, draw };
}

/** The person's own Snapp Pay credit, as Snapp Pay states it now. */
const million = v => (v >= 1e6 ? `${fa((Math.round(v / 1e5) / 10).toLocaleString('en-US'))} میلیون` : toman(v));
/**
 * The credit as Snapp Pay works (owner, 2026-12-06): one pool, used either in four installments or at month-end; a purchase
 * takes its whole price from the pool either way. «Snapp services only» is a month-end sub-limit inside the same pool.
 * In-store purchase is open to everyone. `history` is the device's own daily snapshots (store.creditHistory()).
 */
export function snappPayAccountBlock(a, { onRetry, status = 'ok', history = [] } = {}) {
  if (status === 'loading') return h('section', { class: 'cm-card spay-acct', 'aria-busy': 'true', 'aria-label': 'اعتبار اسنپ‌پی' }, h('div', { class: 'cm-skel fd-skeleton__card' }));
  if (status !== 'ok' || !a) return h('section', { class: 'cm-card spay-acct', role: 'status' }, h('p', { class: 'fd-note', text: status === 'unauthenticated' ? 'اتصال اسنپ‌پی منقضی شد؛ دوباره وارد شوید.' : 'اعتبار اسنپ‌پی الان خوانده نشد.' }),
    onRetry && status !== 'unauthenticated' ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: onRetry }, 'تلاش دوباره') : null);
  const row = (label, value, hint) => h('li', null, h('span', { class: 'spay-acct__label', text: label }), h('b', { class: 'spay-acct__value', text: toman(value) }), hint ? h('small', { text: hint }) : null);
  const settle = a.settleDeadline ? day(a.settleDeadline) : null, contract = a.contractEnd ? day(a.contractEnd) : null;
  const used = Number.isFinite(a.totalCreditToman) && Number.isFinite(a.balanceToman) && a.totalCreditToman > 0 ? Math.min(1, Math.max(0, 1 - a.balanceToman / a.totalCreditToman)) : null;
  const changes = creditChanges(history).slice(0, 3);
  const changeText = c => `${day(c.d) ?? c.d}: ${c.kind === 'limit' ? `سقف از ${million(c.from)} به ${million(c.to)}` : `امتیاز از ${fa(c.from)} به ${fa(c.to)}`}`;
  return h('section', { class: 'cm-card spay-acct', 'aria-label': 'اعتبار اسنپ‌پی' },
    h('header', { class: 'spay-acct__head' }, h('h3', { text: 'اعتبار اسنپ‌پی' }), Number.isFinite(a.score) && a.score > 0 ? h('span', { class: 'cm-badge', text: `امتیاز ${fa(a.score)}` }) : null),
    h('p', { class: 'spay-acct__total' }, h('span', { text: 'اعتبار قابل استفاده' }), h('b', { text: toman(a.balanceToman) }), Number.isFinite(a.totalCreditToman) ? h('small', { text: `از ${toman(a.totalCreditToman)}` }) : null),
    used !== null ? h('meter', { class: 'spay-acct__bar', min: '0', max: '100', value: String(Math.round(used * 100)), 'aria-label': `${fa(Math.round(used * 100))} درصد اعتبار استفاده شده است` }) : null,
    h('p', { class: 'fd-note', text: 'یک اعتبار مشترک: هر خرید را می‌شود چهار قسطه یا یکجا در آخر ماه پرداخت کرد. در هر دو حالت کل مبلغ خرید از همین اعتبار کم می‌شود؛ پس خریدی جا می‌شود که از اعتبار قابل استفاده بیشتر نباشد.' }),
    h('ul', { class: 'spay-acct__list' },
      row('چهار قسط', a.balanceToman, 'قسط اول هنگام خرید، سه قسط بعدی ماه‌های بعد. خرید حضوری پیش‌پرداخت ندارد.'),
      row('پرداخت آخر ماه (یکجا)', a.balanceToman, 'از همان اعتبار.'),
      Number.isFinite(a.snappOnlyToman) ? row('خدمات اسنپ (فقط آخر ماه)', a.snappOnlyToman, Number.isFinite(a.snappOnlyUsedToman) && a.snappOnlyUsedToman > 0 ? `${toman(a.snappOnlyUsedToman)} از آن استفاده شده.` : 'سقف جداگانه در دل همین اعتبار؛ قسطی نمی‌شود.') : null,
      Number.isFinite(a.debtToman) && a.debtToman > 0 ? row('بدهی فعلی', a.debtToman, 'با پرداخت بدهی، اعتبار دوباره آزاد می‌شود.') : null),
    h('p', { class: 'fd-note', text: 'خرید حضوری برای همه فعال است: بارکد را به صندوقدار نشان دهید و پس از اسکن، پرداخت را در جورین تأیید کنید.' }),
    settle || contract ? h('p', { class: ['fd-note', (a.settlePassed || a.badDebt) && 'spay-acct__warn'], text: [settle ? `مهلت تسویه: ${settle}${a.settlePassed ? ' (گذشته است)' : ''}` : null, contract ? `پایان قرارداد: ${contract}${a.contractPassed ? ' (گذشته است)' : ''}` : null].filter(Boolean).join(' · ') }) : null,
    onRetry ? h('button', { type: 'button', class: 'cm-btn cm-btn--ghost', onClick: onRetry }, 'به‌روزرسانی اعتبار') : null,
    h('details', { class: 'spay-acct__history' },
      h('summary', { text: 'تغییرات سقف و امتیاز' }),
      changes.length ? h('ul', null, changes.map(c => h('li', { text: changeText(c) })))
        : h('p', { class: 'fd-note', text: history.length > 1 ? `در ${fa(history.length)} روز ثبت‌شده، سقف و امتیاز تغییری نکرده است.` : 'از امروز، هر روزی که اعتبار را ببینید سقف، بدهی و امتیاز روی همین گوشی ثبت می‌شود تا معلوم شود افزایش اعتبار با کدام پرداخت‌ها هم‌زمان بوده است.' })),
    h('p', { class: 'fd-note', text: 'از اسنپ‌پی، همین لحظه. مبلغ‌ها به تومان‌اند.' }));
}

export function createSnappPayBarcode({ snappPay }) {
  const el = h('section', { class: 'spay-barcode', 'aria-label': 'بارکد خرید حضوری' });
  let pending = null, ticker = null;

  let channel = null, purchase = null;
  function clear() {
    pending?.abort();
    pending = null;
    clearInterval(ticker);
    ticker = null;
    channel?.close(); channel = null; purchase = null;
  }

  // ── After the scan: Snapp Pay's own confirm step, on this phone ──
  async function listen() {
    if (typeof snappPay.eventChannel !== 'function' || channel) return;
    let ch = null;
    try { ch = await snappPay.eventChannel(); } catch { ch = null; }
    if (!ch || channel || !ticker) return;
    channel = listenInStore({ ...ch, onEvent, onState: st => { listening.textContent = st === 'listening' ? 'جورین منتظر اسکن صندوقدار است؛ پس از اسکن، پرداخت را همین‌جا تأیید می‌کنید.' : st === 'refused' || st === 'unavailable' ? 'تأیید پس از اسکن در جورین در دسترس نیست؛ اگر صندوقدار تأیید خواست، آن را در اپ اسنپ‌پی انجام دهید.' : ''; } });
  }
  const listening = h('p', { class: 'fd-note spay-barcode__listen', role: 'status' });
  function onEvent(ev) {
    if (ev.type === EVENTS.OPTIONS) {
      const o = parseOptions(ev.data);
      if (!o) return;
      clearInterval(ticker); ticker = null;
      const fits = w => !Number.isFinite(w.balanceToman) || !Number.isFinite(o.totalToman) || o.totalToman <= w.balanceToman;
      purchase = { ...o, way: (o.ways.find(w => w.type === 'INSTALLMENT' && fits(w)) ?? o.ways.find(fits) ?? o.ways[0])?.type ?? null, busy: false, message: '' };
      drawConfirm();
    } else if (EVENTS.DONE.includes(ev.type)) {
      const total = purchase?.totalToman;
      channel?.close(); channel = null; purchase = null;
      el.replaceChildren(h('div', { class: 'spay-confirm spay-confirm--done', role: 'status' },
        h('h3', { text: 'خرید انجام شد' }),
        h('p', { text: Number.isFinite(total) ? `${toman(total)} از اعتبار اسنپ‌پی شما کم شد.` : 'پرداخت با اسنپ‌پی ثبت شد.' }),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { clear(); draw(); } }, 'بستن')));
    } else if (EVENTS.FAILED.includes(ev.type)) {
      const code = ev.data?.errorData?.errorCode ?? ev.data?.errorCode;
      if (purchase) { purchase.busy = false; purchase.message = PAY_ERRORS[code] ?? 'پرداخت انجام نشد. از صندوقدار بخواهید دوباره اسکن کند.'; drawConfirm(); }
    }
  }
  function drawConfirm() {
    const o = purchase; if (!o) return;
    const way = o.ways.find(w => w.type === o.way);
    const split = o.way === 'INSTALLMENT' ? installmentSplit(o.totalToman) : null;
    el.replaceChildren(h('div', { class: 'spay-confirm', role: 'dialog', 'aria-label': 'تأیید پرداخت حضوری' },
      h('p', { class: 'spay-confirm__shop', text: o.shop }),
      h('p', { class: 'spay-confirm__amount' }, h('span', { text: 'مبلغ خرید' }), h('b', { text: toman(o.totalToman) })),
      o.ways.length ? h('div', { class: 'fd-row', role: 'radiogroup', 'aria-label': 'روش پرداخت' }, o.ways.map(w => h('button', { type: 'button', role: 'radio', class: ['cm-chip', 'fd-chip'], 'aria-checked': String(w.type === o.way), 'aria-pressed': String(w.type === o.way), disabled: o.busy ? 'true' : null,
        onClick: () => { o.way = w.type; o.message = ''; drawConfirm(); } }, Number.isFinite(w.balanceToman) ? `${w.label} · تا ${toman(w.balanceToman)}` : w.label))) : h('p', { class: 'spay-acct__warn', text: 'اسنپ‌پی روشی برای این خرید پیشنهاد نکرد.' }),
      split ? h('p', { class: 'fd-note', text: `قسط اول ${toman(split.first)}، سپس ۳ قسط ${toman(split.rest)}؛ کل ${toman(o.totalToman)} از اعتبار کم می‌شود.` }) : o.way === 'POSTPAID' ? h('p', { class: 'fd-note', text: 'کل مبلغ یکجا در سررسید آخر ماه پرداخت می‌شود.' }) : null,
      way && Number.isFinite(way.balanceToman) && Number.isFinite(o.totalToman) && o.totalToman > way.balanceToman ? h('p', { class: 'fd-note spay-acct__warn', text: 'مبلغ از اعتبار این روش بیشتر است.' }) : null,
      o.message ? h('p', { class: 'fd-note spay-acct__warn', role: 'alert', text: o.message }) : null,
      h('div', { class: 'fd-actions' },
        h('button', { type: 'button', class: 'cm-btn', disabled: o.busy || !o.way ? 'true' : null, onClick: confirmPurchase }, o.busy ? 'در حال تأیید…' : 'تأیید پرداخت'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], disabled: o.busy ? 'true' : null, onClick: () => { clear(); draw('پرداخت تأیید نشد؛ صندوقدار می‌تواند دوباره اسکن کند.'); } }, 'انصراف'))));
  }
  async function confirmPurchase() {
    const o = purchase; if (!o || o.busy || !o.way) return;
    o.busy = true; o.message = ''; drawConfirm();
    try {
      const r = await snappPay.confirmInStore(o.paymentToken, o.way);
      if (purchase !== o) return;
      if (r.ipgUrl) { o.message = 'پرداخت قسط اول در درگاه بانک انجام می‌شود…'; drawConfirm(); if (!openOutside(r.ipgUrl)) { const tg = globalThis.window?.Telegram?.WebApp; if (tg?.openLink) tg.openLink(r.ipgUrl); else globalThis.window?.open?.(r.ipgUrl, '_blank', 'noopener'); } return; }
      o.message = 'تأیید شد؛ منتظر نتیجه از اسنپ‌پی…'; drawConfirm();
    } catch (e) {
      if (purchase !== o) return;
      o.busy = false; o.message = PAY_ERRORS[e?.code] ?? (e?.kind === 'unauthenticated' ? 'اتصال اسنپ‌پی منقضی شد؛ دوباره وارد شوید.' : 'تأیید انجام نشد؛ دوباره بزنید.'); drawConfirm();
    }
  }

  function draw(message = '', { busy = false, expired = false } = {}) {
    el.hidden = !snappPay.linked();
    el.replaceChildren();
    if (el.hidden) return;
    el.append(h('button', { type: 'button', class: 'cm-btn', disabled: busy, onClick: issue },
      busy ? 'در حال دریافت بارکد…' : expired ? 'دریافت بارکد تازه' : 'دریافت بارکد پرداخت'));
    if (message) el.append(h('p', { class: 'fd-note', role: 'status', text: message }));
  }

  async function issue() {
    if (pending || !snappPay.linked()) return;
    const request = new AbortController();
    pending = request;
    draw('', { busy: true });
    let barcode;
    try { barcode = await snappPay.barcode(request.signal); }
    catch (e) {
      if (pending !== request) return;
      pending = null;
      draw(e?.kind === 'aborted' ? '' : e?.kind === 'rate_limited' ? snappPayErrorText(e) : 'بارکد دریافت نشد. دوباره تلاش کنید.');
      return;
    }
    if (pending !== request) return;
    pending = null;

    const expiresAt = Date.now() + barcode.expiresInMs;
    const remaining = h('p', { class: 'spay-barcode__time' });
    el.replaceChildren(
      h('img', { src: barcode.image, alt: 'بارکد پرداخت اسنپ‌پی', class: 'spay-barcode__image' }),
      h('bdi', { dir: 'ltr', class: 'spay-barcode__number', text: barcode.number }),
      remaining, listening);

    function tick() {
      const left = Math.ceil((expiresAt - Date.now()) / 1000);
      if (left <= 0) {
        clear();
        draw('اعتبار بارکد تمام شد.', { expired: true });
        return;
      }
      const time = fa(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
      const text = `زمان باقی‌مانده ${time}`;
      if (remaining.textContent !== text) remaining.textContent = text;
    }
    ticker = setInterval(tick, 250);
    ticker.unref?.();
    tick();
    listen();
  }

  draw();
  return {
    el,
    sync() { if (el.hidden || !snappPay.linked()) { clear(); draw(); } },
    reset() { clear(); draw(); },
  };
}
