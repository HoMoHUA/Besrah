// «حساب اسنپ» in Profile: the person logs in to their own Snapp inside Jorin (number -> optional captcha -> SMS code).
// In the Android app the number and the code go straight from the phone to Snapp (snapp-device.js); in a browser or
// Telegram they pass through this app's server to Snapp and are not stored or logged there. The session comes back and
// stays on this device (store.setSnappSession) and is used only to ask Snapp for ride prices. «قطع اتصال» removes it.
import { h } from './dom.js';
import { brandMark, openRideApp, routeLine } from './ride-brand.js';
import { priceSteps } from './price-steps.js';
import { searchingView, driverCard, pickupMinutes } from './ride-status.js';
import { fa } from '../format.js';
import { keepFocus, otpDigits, otpField, phoneDigits } from './otp.js';
import { RIDE_DONE, cancelStep } from '../snapp-device.js';
import { spending } from '../snapp-insights.js';

const ERRORS = {
  bad_phone: 'شمارهٔ همراه درست نیست؛ مثلاً ۰۹۱۲۱۲۳۴۵۶۷.',
  bad_code: 'کد پیامک را کامل بنویسید.',
  wrong_code: 'کد درست نبود؛ دوباره بنویسید یا کد تازه بگیرید.',
  rate_limited: 'درخواست‌ها زیاد شد؛ چند دقیقه بعد دوباره امتحان کنید.',
  not_configured: 'اتصال اسنپ هنوز روی سرور جورین فعال نشده است.',
  unavailable: 'اسنپ الان پاسخ نداد؛ کمی بعد دوباره امتحان کنید.',
};
const faDigits = s => String(s).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

export function createSnappLinkCard({ api, store, insights = null, onLinked = () => {} }) {
  // captchaFor: which step the captcha answers. A captcha asked at the code check is sent back with the same code; it must
  // never request a new SMS code (that loops: new code -> captcha -> new code ...).
  const S = { step: 'phone', phone: '', code: '', captcha: null, captchaFor: 'otp', wrongCaptcha: false, busy: false, message: '' };
  const el = h('section', { class: 'cm-card about-card snapp-link', 'aria-labelledby': 'pf-snapp' });
  const field = (attrs) => h('input', { class: 'fd-input', dir: 'ltr', autocomplete: 'off', ...attrs });
  const errorText = e => ERRORS[e?.reason] ?? ERRORS[e?.kind === 'rate_limited' ? 'rate_limited' : 'unavailable'];
  // Made once: a redraw must not replace the field being typed in (the keyboard would close and a pasted code vanish).
  const codeField = otpField({ label: 'کد پیامک اسنپ', length: 6, onComplete: c => { if (!S.busy && S.step === 'code') verify(c); } });
  const phoneInput = field({ type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '۰۹۱۲۱۲۳۴۵۶۷', 'aria-label': 'شمارهٔ همراه اسنپ' });
  phoneInput.addEventListener('input', () => { S.phone = phoneInput.value; });

  async function sendCode(captcha) {
    if (S.busy) return;
    S.phone = phoneDigits(S.phone);
    if (!/^09\d{9}$/.test(S.phone)) { S.message = ERRORS.bad_phone; draw(); return; }
    S.busy = true; S.message = ''; draw();
    try {
      const r = await api.snappOtp(S.phone, captcha);
      if (r.status === 'captcha') { S.step = 'captcha'; S.captchaFor = 'otp'; S.captcha = r.captcha; S.wrongCaptcha = Boolean(r.wrong); }
      else { S.step = 'code'; S.code = ''; codeField.clear(); S.captcha = null; S.message = 'کد پیامک اسنپ برای شما فرستاده شد.'; }
    } catch (e) { S.message = errorText(e); }
    S.busy = false; draw();
    if (S.step === 'code') codeField.focus();
  }
  async function verify(raw, captcha) {
    if (S.busy) return;
    const code = otpDigits(raw, 6);
    if (!/^\d{4,6}$/.test(code)) { S.message = ERRORS.bad_code; draw(); codeField.focus(); return; }
    S.busy = true; S.message = ''; S.code = code; draw();
    try {
      const r = await api.snappVerify(S.phone, code, captcha);
      if (r.status === 'captcha') { S.step = 'captcha'; S.captchaFor = 'verify'; S.captcha = r.captcha; S.wrongCaptcha = Boolean(r.wrong); }
      else { store.setSnappSession(r.session, r.phoneHint); S.step = 'phone'; S.phone = ''; phoneInput.value = ''; S.code = ''; codeField.clear(); S.captcha = null; S.message = 'حساب اسنپ شما وصل شد.'; onLinked(); }
    } catch (e) {
      S.message = errorText(e);
      if (S.step === 'captcha') S.step = 'code';               // a wrong code is typed again on the code screen
    }
    S.busy = false; draw();
  }

  // Rating, debt, discount codes, points and the last month's rides, asked once the account is linked (snapp-insights.js).
  const acctBox = h('div', { class: 'snapp-acct-box' });
  let acct = null;
  function drawAcct() { acctBox.replaceChildren(snappAccountBlock(acct, { spend: acct?.rides ? spending(acct.rides, Date.now()) : null })); }
  function loadAcct(force = false) {
    if (!insights || !store.snappSession?.()) return;
    const have = insights.peek();
    if (have && !force) { acct = { status: 'ok', ...have }; drawAcct(); }
    else { acct = acct?.summary ? acct : { status: 'loading' }; drawAcct(); }
    insights.load(force).then(c => { if (c) { acct = { status: 'ok', ...c }; drawAcct(); } })
      .catch(e => { if (e?.kind === 'unauthenticated') { store.setSnappSession(null); S.message = 'اتصال اسنپ منقضی شد؛ دوباره وارد شوید.'; draw(); return; } if (!acct?.summary) { acct = { status: 'error' }; drawAcct(); } });
  }

  function draw() {
    const link = store.snappLink?.();
    const kids = [h('h2', { class: 'about-card__title', id: 'pf-snapp', text: 'حساب اسنپ' })];
    if (link) {
      if (insights && !acct) loadAcct();
      kids.push(h('p', { class: 'pf-state', text: `وصل است (شمارهٔ …${faDigits(link.phoneHint)}).` }), insights ? acctBox : null,
        h('p', { class: 'fd-note', text: 'قیمت سفر با حساب خود شما از اسنپ پرسیده می‌شود. جورین سفر ثبت نمی‌کند و پرداختی انجام نمی‌دهد.' }),
        h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { store.setSnappSession(null); acct = null; S.message = 'اتصال اسنپ از این دستگاه برداشته شد.'; draw(); } }, 'قطع اتصال')));
    } else {
      kids.push(h('p', { class: 'fd-note', text: 'با ورود به اسنپ خودتان، قیمت لحظه‌ای سفر با تخفیف‌های حساب شما زیر گزینه‌های سفر نمایش داده می‌شود و می‌توانید کمترین قیمت ممکن را برای همان مبدأ و مقصد پیدا کنید. برای ارسال درخواست سفر باید آن را جداگانه تأیید کنید. وضعیت سفر و پرداخت در اسنپ است. نشست اسنپ فقط روی همین دستگاه می‌ماند و برای ورود بعدی به‌صورت رمزگذاری‌شده نگهداری می‌شود. در دستگاه مشترک، پیش از ترک برنامه اتصال را قطع کنید.' }));
      if (api.deviceSnapp) kids.push(h('p', { class: 'fd-note', text: 'در برنامهٔ جورین، شماره و کد مستقیم از گوشی شما به اسنپ می‌رود و از سرور جورین نمی‌گذرد.' }));
      if (S.step === 'phone') {
        const phone = phoneInput;
        if (phone.value !== S.phone) phone.value = S.phone;
        kids.push(phone, h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: 'cm-btn', disabled: S.busy ? 'true' : null, onClick: () => { S.phone = phone.value.trim(); sendCode(); } }, 'دریافت کد پیامک')));
      } else if (S.step === 'captcha') {
        const answer = field({ type: 'text', inputmode: S.captcha?.type === 'numeric' ? 'numeric' : 'text', maxlength: '8', 'aria-label': 'پاسخ تصویر امنیتی اسنپ' });
        const forCode = S.captchaFor === 'verify';
        kids.push(h('p', { class: 'fd-note', text: S.wrongCaptcha ? 'پاسخ تصویر درست نبود؛ تصویر تازه را بنویسید.' : forCode ? 'اسنپ برای تأیید کد، یک تصویر امنیتی خواسته است:' : 'اسنپ پیش از فرستادن کد، یک تصویر امنیتی خواسته است:' }),
          h('img', { class: 'snapp-link__captcha', src: S.captcha?.image ?? '', alt: 'تصویر امنیتی اسنپ', width: 150, height: 50 }),
          answer, h('div', { class: 'fd-actions' },
            h('button', { type: 'button', class: 'cm-btn', disabled: S.busy ? 'true' : null, onClick: () => {
              const c = { type: S.captcha.type, refId: S.captcha.refId, solution: answer.value.trim() };
              return forCode ? verify(S.code, c) : sendCode(c);
            } }, forCode ? 'ورود به اسنپ' : 'ادامه'),
            h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { S.step = forCode ? 'code' : 'phone'; S.captcha = null; draw(); } }, 'انصراف')));
      } else {
        // Snapp codes are 4-6 digits; the field only completes on its own at 6, shorter codes use the button.
        kids.push(codeField.el, h('div', { class: 'fd-actions' },
          h('button', { type: 'button', class: 'cm-btn', disabled: S.busy ? 'true' : null, onClick: () => verify(codeField.el.value) }, 'ورود به اسنپ'),
          h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], disabled: S.busy ? 'true' : null, onClick: () => sendCode() }, 'کد تازه')));
      }
    }
    if (S.message) kids.push(h('p', { class: 'tp-status', role: 'status', text: S.message }));
    keepFocus(el, () => el.replaceChildren(...kids.filter(Boolean)));
  }
  draw();
  return { el, draw };
}

/** «قیمت لحظه‌ای اسنپ» block for a trip: at most four bookable services, with where the price came from and when. */
export function snappPriceBlock(data, { faTime, onFind, search, onRequest, onShow, onMore, mini = null } = {}) {
  const items = (data?.services ?? []).filter(s => s.enabled && Number.isInteger(s.priceToman)).slice(0, 4);
  if (!items.length) return null;
  const when = faTime ? faTime(data.retrievedAt) : '';
  return h('section', { class: ['cm-card', 'snapp-price', 'ride-card', 'ride-card--snapp'], 'aria-label': 'قیمت لحظه‌ای اسنپ' },
    h('header', { class: 'ride-head' }, brandMark('snapp'), h('h3', { class: 'snapp-price__title', text: 'قیمت لحظه‌ای اسنپ' })),
    h('ul', { class: 'snapp-price__list' }, items.map(s => h('li', null,
      h('span', { class: 'snapp-price__name', text: s.name }),
      h('b', { class: 'snapp-price__toman', text: `${s.priceToman.toLocaleString('fa-IR')} تومان` }),
      Number.isInteger(s.etaMin) ? h('small', { text: `رسیدن راننده حدود ${fa(s.etaMin)} دقیقه${s.arriveAt ? ` (ساعت ${faDigits(s.arriveAt)})` : ''}` }) : null,
      s.surged ? h('small', { class: 'snapp-price__surge', text: 'اسنپ الان این سرویس را گران‌تر از معمول حساب می‌کند (افزایش قیمت).' }) : null,
      Number.isInteger(s.priceLowerToman) ? h('small', { text: `اگر هم‌سفر پیدا شود تا ${s.priceLowerToman.toLocaleString('fa-IR')} تومان` }) : null,
      onRequest && s.id !== 31 ? h('button', { type: 'button', class: 'cm-btn cm-btn--ghost cm-btn--sm',
        onClick: () => onRequest(s) }, `درخواست ${s.name}`) : null))),
    h('p', { class: 'fd-note', text: `${data.viaDevice ? 'با حساب اسنپ شما، مستقیم از گوشی' : data.sessionKind === 'user' ? 'با حساب اسنپ شما' : 'استعلام عمومی (برای قیمت با تخفیف‌های خودتان، در پروفایل وارد اسنپ شوید)'}${when ? `، دریافت ${when}` : ''}. قیمت قطعی هنگام درخواست سفر در اسنپ تعیین می‌شود.` }),
    onFind ? h('div', { class: 'snapp-search' }, ...(mini && search && search.status !== 'idle' ? [mini] : []), snappSearchPart(search, { onFind, onRequest, onShow, onMore })) : null);
}

// Snapp names its boarding gates in English; the ones Mashhad people know get their Persian name, the rest a Persian frame.
const GATE_FA = { 'shirazi gateway': 'ورودی شیرازی', 'holy shrine underpass gateway': 'زیرگذر حرم' };
export const gateName = name => GATE_FA[String(name).trim().toLowerCase()]
  ?? (/^[\x20-\x7e]+$/.test(name) ? `ورودی ${String(name).replace(/\s*gate(way)?\s*$/i, '').trim()}` : name);
/** «ماشین‌های اطراف»: what Snapp's pickup pin knows (counts and the nearest car per service; Snapp draws the cars only when zoomed in and never counts them). */
export function snappNearbyBlock(nearby, { onGate } = {}) {
  if (!nearby || (!nearby.services?.length && !nearby.area)) return null;
  const dist = m => (m < 1000 ? `${fa(Math.max(10, Math.round(m / 10) * 10))} متر` : `${fa((m / 1000).toFixed(1))} کیلومتر`);
  return h('section', { class: 'cm-card snapp-near', 'aria-label': 'ماشین‌های اسنپ اطراف' },
    h('h3', { class: 'snapp-price__title', text: 'ماشین‌های اسنپ اطراف مبدأ' }),
    nearby.services.length ? h('ul', { class: 'snapp-near__list' }, nearby.services.map(v => h('li', null,
      h('span', { text: v.label }), h('b', { text: `${fa(v.count)} ${v.type === 7 || v.type === 18 ? 'موتور' : 'ماشین'}` }), h('small', { text: `نزدیک‌ترین ${dist(v.nearestM)}` })))) : h('p', { class: 'fd-note', text: 'الان ماشین آزادی دور و بر این نقطه نیست.' }),
    nearby.area ? h('div', { class: 'snapp-near__gates' },
      h('p', { class: 'fd-note', text: `«${nearby.area.name}» محدودهٔ ویژه است و اسنپ فقط از درهای مشخصی مسافر سوار می‌کند:` }),
      nearby.area.gates.map(g => h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'tp-gate'], onClick: () => onGate?.({ ...g, name: gateName(g.name) }) }, `سوار شدن از ${gateName(g.name)}`))) : null,
    h('p', { class: 'fd-note', text: 'تعداد و فاصله را اسنپ همین لحظه می‌دهد؛ تضمین نمی‌کند راننده درخواست شما را بپذیرد.' }));
}

/** The same card for Tapsi: how many free cars are around the pickup and how near the nearest is (Tapsi's own pin service). */
export function tapsiNearbyBlock(nearby) {
  if (!nearby || !Number.isFinite(nearby.count)) return null;
  const dist = m => (m < 1000 ? `${fa(Math.max(10, Math.round(m / 10) * 10))} متر` : `${fa((m / 1000).toFixed(1))} کیلومتر`);
  return h('section', { class: 'cm-card snapp-near snapp-near--tapsi', 'aria-label': 'ماشین‌های تپسی اطراف' },
    h('h3', { class: 'snapp-price__title', text: 'ماشین‌های تپسی اطراف مبدأ' }),
    nearby.count > 0
      ? h('ul', { class: 'snapp-near__list' }, h('li', null, h('span', { text: 'تپسی' }), h('b', { text: `${fa(nearby.count)} ماشین` }),
        Number.isFinite(nearby.nearestM) ? h('small', { text: `نزدیک‌ترین ${dist(nearby.nearestM)}` }) : null))
      : h('p', { class: 'fd-note', text: 'الان ماشین تپسی آزادی کنار مبدأ دیده نمی‌شود.' }),
    h('p', { class: 'fd-note', text: 'تعداد و فاصله را تپسی همین لحظه می‌دهد؛ تضمین نمی‌کند راننده درخواست شما را بپذیرد.' }));
}

const walk = m => `حدود ${fa(Math.max(10, Math.round(m / 10) * 10))} متر`;
/** «کمترین قیمت ممکن»: the button, the progress while points are priced, and what was found. Exported so the trip view can
 * update only this part while the search runs (the rest of the results stays still). */
// How far the next, wider search goes (levels as in the server: 200 m, 320 m, 450 m).
const MORE_LABEL = { 1: 'نقطه‌های بیشتر و دورتر را هم بپرس (تا ۳۲۰ متر)', 2: 'باز هم دورتر بپرس (تا ۴۵۰ متر)' };
export function snappSearchPart(search, { onFind, onRequest, onShow, onMore } = {}) {
  const moreBtn = (r, cls = ['cm-btn', 'cm-btn--ghost']) => (onMore && (search.level ?? 1) < 3 ? h('button', { type: 'button', class: cls, onClick: () => onMore((search.level ?? 1) + 1) }, MORE_LABEL[search.level ?? 1]) : null);
  if (!search || search.status === 'idle') return h('div', { class: 'snapp-find-wrap' }, h('button', { type: 'button', class: ['cm-btn', 'snapp-find'], onClick: onFind },
    h('span', { class: 'snapp-find__t', text: 'ارزان‌ترین سفر اسنپ را پیدا کن' }),
    h('span', { class: 'snapp-find__s', text: 'چند قدم جابه‌جایی مبدأ یا مقصد، چند هزار تومان کمتر' })));
  if (search.status === 'running') {
    const pct = search.total ? Math.round((search.step / search.total) * 100) : 4;
    const fill = h('span');
    if (fill.style) fill.style.inlineSize = `${Math.max(4, pct)}%`;   // CSSOM, not a style attribute (the CSP blocks those)
    return h('div', { class: 'snapp-scan', role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'snapp-scan__bar', 'aria-hidden': 'true' }, fill),
      h('p', { class: 'snapp-scan__text', text: search.total ? `قیمت نقطه‌های نزدیک را می‌پرسیم… ${fa(search.step)} از ${fa(search.total)}` : 'نقطه‌های نزدیک روی خیابان‌ها را پیدا می‌کنیم…' }),
      Number.isInteger(search.low) ? h('p', { class: 'snapp-scan__low', text: `ارزان‌ترین تا الان: ${search.low.toLocaleString('fa-IR')} تومان` }) : null);
  }
  if (search.status === 'error') return h('p', { class: 'fd-note', role: 'status', text: search.message || 'جست‌وجوی قیمت کمتر الان انجام نشد.' });
  const r = search.result, best = r?.best;
  if (!best || !(best.saving >= 1000) || !(best.pickup || best.dropoff)) return h('div', { class: 'snapp-scan__none-wrap' }, h('p', { class: 'snapp-scan__none', role: 'status', text: `${fa(r?.tried?.length ?? 0)} نقطهٔ نزدیک را پرسیدیم؛ همین مبدأ و مقصد ارزان‌ترین است.` }), moreBtn(r));
  const service = best.data?.services?.find(s => s.id === 1 && s.enabled);
  const row = (label, p, tail) => h('li', { class: 'snapp-best__leg' },
    h('span', { class: 'snapp-best__dot', 'aria-hidden': 'true' }),
    h('span', null, h('b', { text: label }), ` ${p.street ? `«${p.street}»` : 'خیابان کناری'}`),
    h('small', { text: `${walk(p.walkM)} ${tail}` }));
  return h('div', { class: 'snapp-best', role: 'status' },
    h('div', { class: 'snapp-best__top' },
      h('span', { class: 'snapp-best__price', text: `${best.price.toLocaleString('fa-IR')} تومان` }),
      h('span', { class: 'snapp-best__save', text: `${best.saving.toLocaleString('fa-IR')} تومان ارزان‌تر` })),
    r.base?.price ? h('p', { class: 'snapp-best__base', text: `قیمت همین مبدأ و مقصد: ${r.base.price.toLocaleString('fa-IR')} تومان` }) : null,
    h('ul', { class: 'snapp-best__legs' },
      best.pickup ? row('سوار شوید از', best.pickup, 'پیاده از مبدأ') : null,
      best.dropoff ? row('پیاده شوید در', best.dropoff, 'تا مقصد') : null),
    h('p', { class: 'fd-note', text: `از ${fa(r.tried.length)} قیمت لحظه‌ای اسنپ؛ چند دقیقه معتبر است.` }),
    h('div', { class: 'snapp-best__actions' },
      onShow ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => onShow(best) }, 'نمایش روی نقشه') : null,
      onRequest && service ? h('button', { type: 'button', class: 'cm-btn', onClick: () => onRequest(service, best) }, 'درخواست با این نقاط') : null),
    moreBtn(r, ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm', 'snapp-best__more']));
}


/** What the ride's state means to the person, in Snapp's order. */
export const RIDE_LABEL = {
  none: 'سفر فعالی در اسنپ دیده نشد.', unknown: 'وضعیت سفر از اسنپ خوانده نشد.',
  searching: 'در جست‌وجوی راننده…', accepted: 'راننده پیدا شد و در راه است.', arrived: 'راننده به مبدأ رسیده است.',
  boarded: 'در سفر هستید.', finished: 'سفر تمام شد.', cancelled: 'سفر لغو شد.', cancelled_by_driver: 'راننده سفر را لغو کرد.',
  no_driver: 'راننده‌ای سفر را نپذیرفت.', failed: 'اسنپ سفر را ثبت نکرد.',
};
export const RIDE_POLL_MS = 4000;
const RIDE_POLL_MAX_MS = 20 * 60 * 1000;
/**
 * After a request: the ride's state as Snapp's app shows it (searching, the driver, arrival…), with Snapp's own texts
 * (from its event stream: how many drivers the request went to) and a cancel button while that is possible. Polls the person's own
 * Snapp session every few seconds and stops at the end of the ride, after 20 minutes, or when the sheet closes.
 */
const DRIVER_ON_MAP = new Set(['accepted', 'arrived', 'boarded']);
// «۵ دقیقه» / «کمتر از یک دقیقه» (Snapp's formatted arrival) -> minutes.
export function textMinutes(t) {
  if (typeof t !== 'string') return null;
  if (/کمتر از (یک|۱)/.test(t)) return 0;
  const m = /([0-9۰-۹]+)\s*دقیقه/.exec(t);
  return m ? Number(m[1].replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))) : null;
}
export function rideTracker({ api, store, pickup = null, pollMs = RIDE_POLL_MS, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, onDriverLocation = null, onPhase = null }) {
  const title = h('p', { class: 'snapp-ride__state', role: 'status', 'aria-live': 'polite' }, 'در حال ثبت درخواست در اسنپ…');
  const visual = h('div', { class: 'rst-slot' });
  let searching = null, more = '';
  const eta = h('p', { class: 'snapp-ride__eta', hidden: true });
  // Before cancelling after a driver accepted: Snapp's own heads-up (how far the driver has come), then a second tap.
  const warn = h('p', { class: 'snapp-ride__warn', role: 'alert', hidden: true });
  const keep = h('button', { type: 'button', class: 'cm-btn cm-btn--ghost', hidden: true }, 'سفر بماند');
  const cancel = h('button', { type: 'button', class: 'cm-btn cm-btn--ghost', hidden: true }, 'لغو سفر');
  const el = h('section', { class: ['snapp-ride'], 'aria-label': 'وضعیت سفر اسنپ' }, title, visual, eta, warn, h('div', { class: ['fd-actions', 'rst-actions'] }, cancel, keep));
  const started = now();
  let timer = null, stopped = false, last = null, misses = 0, asking = false, confirming = false, driverFor = null, pickupEta = null;
  function draw(r) {
    last = r;
    title.textContent = RIDE_LABEL[r.phase] ?? RIDE_LABEL.unknown;
    const d = r.driver;
    title.classList.toggle('rst-sr', r.phase === 'searching' || (Boolean(d) && (r.phase === 'accepted' || r.phase === 'arrived')));
    if (r.phase === 'searching') {
      if (!searching) { searching = searchingView({ brand: 'snapp', started, now }); visual.replaceChildren(searching.el); }
      searching.update({ messages: r.messages ?? [] });
    } else {
      searching?.stop(); searching = null;
      visual.replaceChildren(...(d ? [driverCard({ brand: 'snapp', driver: { ...d, more: more || null }, etaMin: r.phase === 'accepted' ? pickupEta?.min ?? null : null, etaAt: pickupEta?.at ?? null, arrived: r.phase === 'arrived' })]
        : (r.messages ?? []).length ? [h('ul', { class: 'snapp-ride__notes' }, r.messages.map(t => h('li', { text: t })))] : []));
    }
    cancel.hidden = !(r.rideId && cancelStep(r.state));
    if (cancel.hidden) { confirming = false; warn.hidden = true; keep.hidden = true; }
    // After a driver accepts, Snapp may charge for cancelling (state 19, «لغو با هزینه»); say so on the button.
    if (!confirming) cancel.textContent = r.state === 2 || r.state === 3 ? 'لغو سفر (پس از پذیرش راننده ممکن است هزینه داشته باشد)' : 'لغو سفر';
    if (d && r.rideId && driverFor !== r.rideId) loadDriver(r.rideId);
    onPhase?.(r.phase);
  }
  // The accepted driver's rating and time with Snapp, read once per ride.
  async function loadDriver(rideId) {
    driverFor = rideId;
    const session = store?.snappSession?.();
    if (!session || typeof api.snappRideDriver !== 'function') return;
    try {
      const info = (await api.snappRideDriver(session, rideId))?.driver;
      if (stopped || !info) return;
      const parts = [Number.isFinite(info.rating) ? `امتیاز ${fa(info.rating)} از ۵` : null, info.tenure ? `${info.tenure} در اسنپ` : null, info.rides, ...(info.badges ?? [])].filter(Boolean);
      more = parts.join(' · ');
      if (last) draw(last);
    } catch { /* the ride status stands without it */ }
  }
  function endConfirm() { confirming = false; warn.hidden = true; keep.hidden = true; if (last) draw(last); }
  keep.addEventListener('click', endConfirm);
  async function tick() {
    timer = null;
    if (stopped) return;
    const session = store?.snappSession?.();
    if (!session) { title.textContent = 'حساب اسنپ از این دستگاه جدا شده است؛ وضعیت سفر را در اسنپ ببینید.'; return; }
    try {
      const r = await api.snappRideStatus(session);
      if (stopped) return;
      // Right after the request Snapp may not list the ride yet: a few empty answers are waited out.
      if (r.phase === 'none' && !last && ++misses < 4) title.textContent = 'در حال ثبت درخواست در اسنپ…';
      else draw(r);
      if (RIDE_DONE.has(r.phase) || (r.phase === 'none' && last)) { stop(); return; }
      if (r.rideId && DRIVER_ON_MAP.has(r.phase)) await followDriver(session, r);
    } catch (e) {
      if (stopped) return;
      title.textContent = e?.status === 401 ? 'اتصال حساب اسنپ منقضی شده است؛ وضعیت سفر را در اسنپ ببینید.' : 'وضعیت سفر الان از اسنپ نرسید؛ دوباره تلاش می‌شود.';
      if (e?.status === 401) { stop(); return; }
    }
    if (now() - started > RIDE_POLL_MAX_MS) { stop(); return; }
    timer = setTimer(tick, pollMs);
  }
  cancel.addEventListener('click', async () => {
    if (asking || !last?.rideId) return;
    const session = store?.snappSession?.();
    if (!session) return;
    asking = true; cancel.setAttribute('disabled', '');
    // A driver is on the way: first show what Snapp says about cancelling now, and cancel on the second tap.
    if (!confirming && (last.state === 2 || last.state === 3) && typeof api.snappRideHeadsup === 'function') {
      let hu = null;
      try { hu = (await api.snappRideHeadsup(session, last.rideId))?.headsup ?? null; } catch { hu = null; }
      confirming = true;
      warn.textContent = hu ? [hu.title, hu.content].filter(Boolean).join(' — ') : 'راننده سفر را پذیرفته است؛ لغو در این مرحله ممکن است هزینه داشته باشد.';
      warn.hidden = false; keep.hidden = false;
      cancel.textContent = 'بله، سفر لغو شود';
      cancel.removeAttribute('disabled'); asking = false;
      return;
    }
    warn.hidden = true; keep.hidden = true; confirming = false;
    title.textContent = 'در حال لغو سفر…';
    try { await api.snappRideCancel(session, last.rideId, last.state); draw({ ...last, phase: 'cancelled', driver: null, messages: [] }); cancel.hidden = true; stop(); }
    catch { title.textContent = 'لغو سفر تأیید نشد؛ وضعیت را در اسنپ بررسی کنید.'; cancel.removeAttribute('disabled'); }
    finally { asking = false; }
  });
  // The driver's live position (on Jorin's map, through onDriverLocation) and Snapp's arrival time, while a driver has the ride.
  async function followDriver(session, r) {
    if (typeof api.snappDriverLocation !== 'function') return;
    try {
      const loc = (await api.snappDriverLocation(session, r.rideId))?.location ?? null;
      if (stopped) return;
      // Snapp's own arrival (eta.value: seconds), in the driver card with its clock time, never below what the distance allows.
      pickupEta = r.phase === 'accepted' && loc ? pickupMinutes({ providerMin: Number.isFinite(loc.etaS) ? Math.ceil(loc.etaS / 60) : textMinutes(loc.eta), driver: loc, pickup, now: now() }) : null;
      eta.hidden = true;
      if (last && r.phase === 'accepted') draw(last);
      onDriverLocation?.(loc ? { ...loc, phase: r.phase, etaMin: pickupEta?.min ?? null } : null);
    } catch { /* the state stands without the position */ }
  }
  function stop() { stopped = true; searching?.stop(); searching = null; if (timer !== null) clearTimer(timer); timer = null; eta.hidden = true; onDriverLocation?.(null); }
  // For «both at once»: withdraw this request while Snapp is still looking for a driver (free); true when withdrawn.
  async function cancelIfSearching() {
    if (stopped || asking || last?.phase !== 'searching' || !last.rideId) return false;
    const session = store?.snappSession?.();
    if (!session) return false;
    asking = true;
    try { await api.snappRideCancel(session, last.rideId, last.state); draw({ ...last, phase: 'cancelled', driver: null, messages: [] }); cancel.hidden = true; stop(); return true; }
    catch { return false; }
    finally { asking = false; }
  }
  return { el, start() { stopped = false; if (timer === null) tick(); }, stop, cancelIfSearching, get last() { return last; } };
}

/** What a refused ride request says: Snapp's own reason when it gave one, otherwise what is known about the failure. */
export function requestFailText(e) {
  if (e?.providerMessage) return `اسنپ: ${e.providerMessage}`;
  if (e?.reason === 'in_flight' || e?.reason === 'rate_limited' || e?.kind === 'rate_limited') return 'درخواستی همین الان فرستاده شد؛ چند ثانیه صبر کنید و وضعیت سفر را در اسنپ ببینید.';
  if (e?.kind === 'unauthenticated' || e?.status === 401) return 'اتصال حساب اسنپ تمام شده است؛ در پروفایل دوباره وارد اسنپ شوید.';
  if (e?.reason === 'no_answer' || e?.kind === 'network' || e?.kind === 'timeout') return 'پاسخی از اسنپ نرسید. پیش از درخواست دوباره، وضعیت سفر را در اسنپ بررسی کنید.';
  return 'اسنپ این درخواست را نپذیرفت. پیش از درخواست دوباره، وضعیت سفر را در اسنپ بررسی کنید.';
}

export function createSnappRequest({ api, store, service, from, to, fromName, toName, onClose, onDriverLocation = null, together = false, onPhase = null, embedded = false, step: firstStep = undefined, autoSend = false }) {
  const message = h('p', { class: 'tp-status', role: 'status' });
  // Snapp's price slider: fewer or more toman than the suggested price; the chosen step goes with the request.
  const flexiBox = h('div', { class: 'snapp-flexi', hidden: true });
  let flexiStep = firstStep;
  const controller = new AbortController();
  let quoteExpires = 0, closed = false, tracker = null;
  const trackerSlot = h('div', { class: 'snapp-ride-slot' });
  // Sends the request (a fresh quote first when the old one expired); resolves true when Snapp took it.
  async function send() {
    if (closed || tracker || sending) return false;
    if (Date.now() >= quoteExpires) { await quote(); if (confirm.disabled) return false; }
    const session = store?.snappSession?.();
    if (!session) { message.textContent = 'برای ارسال درخواست، حساب اسنپ را در پروفایل وصل کنید.'; return false; }
    sending = true; confirm.disabled = true;
    message.textContent = 'در حال ارسال درخواست به اسنپ…';
    let ok = false;
    try {
      const res = await api.snappRequest(from, to, service.id, session, flexiStep);
      if (res?.session) store.setSnappSession(res.session);
      ok = true;
      message.textContent = 'درخواست در اسنپ ثبت شد.';
      if (typeof api.snappRideStatus === 'function') {
        tracker = rideTracker({ api, store, pickup: from, onDriverLocation, onPhase });
        trackerSlot.replaceChildren(tracker.el);
        flexiBox.hidden = true; later.hidden = true;
        tracker.start();
      }
    } catch (e) {
      if (e?.session) store.setSnappSession(e.session);
      message.textContent = requestFailText(e);
      if (e?.kind === 'unauthenticated') store.setSnappSession(null);
    } finally { sending = false; }
    confirm.hidden = true;
    return ok;
  }
  let sending = false;
  const confirm = h('button', { type: 'button', class: ['rpk__cta', 'rpk__cta--snapp'], disabled: true, onClick: () => { if (!confirm.disabled) send(); } }, `درخواست ${service.name}`);
  async function quote() {
    confirm.disabled = true;
    if (api.snappRequestAvailable === false) {
      message.textContent = 'برای ثبت سفر با این نسخهٔ جورین، در اسنپ ادامه دهید.';
      return;
    }
    const session = store?.snappSession?.();
    if (!session) { message.textContent = 'برای ارسال درخواست، حساب اسنپ را در پروفایل وصل کنید یا در اسنپ ادامه دهید.'; return; }
    message.textContent = 'در حال دریافت قیمت از اسنپ…';
    try {
      const data = await api.snappPrice(from, to, session, controller.signal);
      if (data.session) store.setSnappSession(data.session);
      if (closed) return;
      const selected = data.services.find(s => s.id === service.id && s.enabled && Number.isInteger(s.priceToman));
      if (!selected) { message.textContent = 'این نوع سفر در حال حاضر برای این مسیر در دسترس نیست.'; return; }
      const quotedAt = Date.parse(data.retrievedAt);
      quoteExpires = (Number.isFinite(quotedAt) ? quotedAt : Date.now()) + Math.min(60, data.ttlS || 60) * 1000;
      drawFlexi(selected);
      if (!selected.flexi || (selected.flexi.steps?.length ?? 0) < 2) message.textContent = `قیمت: ${selected.priceToman.toLocaleString('fa-IR')} تومان`;
      confirm.disabled = false;
      return true;
    } catch {
      if (!closed) message.textContent = 'قیمت این مسیر از اسنپ دریافت نشد. می‌توانید در اسنپ ادامه دهید.';
    }
    return false;
  }
  function drawFlexi(selected) {
    const steps = selected.flexi?.steps ?? [];
    if (steps.length < 2) { flexiStep = undefined; flexiBox.hidden = true; flexiBox.replaceChildren(); return; }
    const keep = steps.findIndex(p => p.step === flexiStep);
    const base = Math.max(0, steps.findIndex(p => p.step === selected.flexi.defaultStep));
    const i = keep >= 0 ? keep : base;
    flexiStep = steps[i].step;
    const show = k => { flexiStep = steps[k].step; message.textContent = `قیمت: ${steps[k].priceToman.toLocaleString('fa-IR')} تومان`; };
    const sl = priceSteps({ prices: steps.map(p => p.priceToman), index: i, base, onChange: show });
    flexiBox.replaceChildren(sl.el);
    flexiBox.hidden = false;
    show(i);
  }
  const later = h('button', { type: 'button', class: 'tp-link rpk__later', onClick: () => openRideApp('snapp', { from, to, label: toName || '' }) }, 'ادامه در اپ اسنپ');
  const el = embedded
    ? h('div', { class: 'snapp-request snapp-request--embedded' },
      h('header', { class: 'ride-head' }, brandMark('snapp'), h('h3', { class: 'snapp-price__title', text: service.name })), flexiBox, message, trackerSlot)
    : h('div', { class: 'tp-map' },
      h('header', { class: 'tp-map__head' },
        h('h2', { id: 'snapp-request-title', text: `درخواست ${service.name}` }),
        h('button', { type: 'button', class: 'cm-btn cm-btn--ghost cm-btn--sm', onClick: onClose }, 'بستن')),
      together ? h('p', { class: 'ride-together', role: 'note', text: 'تپسی هم با همین مبدأ و مقصد باز شد؛ آنجا هم «درخواست» را بزنید. هر کدام زودتر راننده پیدا کرد، دیگری را لغو کنید: تپسی را در خود تپسی، اسنپ را همین‌جا با «لغو سفر».' }) : null,
      routeLine(fromName, toName),
      flexiBox, message, trackerSlot, h('div', { class: 'rpk__bar rpk__bar--sheet' }, confirm), later);
  if (autoSend) queueMicrotask(async () => { if (await quote()) send(); });
  return { el, quote, send, get ready() { return !confirm.disabled; }, get tracker() { return tracker; }, get live() { const p = tracker?.last?.phase; return Boolean(tracker) && !(p && (RIDE_DONE.has(p) || p === 'none')); }, cancelIfSearching: async () => (tracker ? tracker.cancelIfSearching() : false), close() { closed = true; controller.abort(); tracker?.stop(); } };
}

// ── The person's own Snapp account (Profile) and «usual price» (trip), from snapp-insights.js ──
const faNum = v => Number(v).toLocaleString('fa-IR');
const tomanFa = v => `${faNum(Math.round(v))} تومان`;
/** Profile, under «حساب اسنپ»: rating and badges, debt, unseen discount codes, club points and the last 30 days of rides. */
export function snappAccountBlock(state, { spend } = {}) {
  if (!state || state.status === 'loading') return h('p', { class: 'fd-note snapp-acct__wait', role: 'status', text: 'وضعیت حساب اسنپ را می‌پرسیم…' });
  if (state.status === 'error') return h('p', { class: 'fd-note', role: 'status', text: 'وضعیت حساب اسنپ الان دریافت نشد.' });
  const s = state.summary ?? {}, rows = [];
  const row = (label, value, note = null, cls = null) => rows.push(h('li', { class: ['snapp-acct__row', cls].filter(Boolean) }, h('span', { class: 'snapp-acct__label', text: label }), h('b', { text: value }), note && h('small', { text: note })));
  if (s.rating?.score != null) row('امتیاز شما در اسنپ', `${faNum(s.rating.score)} از ۵`, s.rating.badges?.length ? s.rating.badges.map(b => `«${b}»`).join('، ') : null);
  if (s.debt) row('بدهی', s.debt.toman > 0 ? tomanFa(s.debt.toman) : 'ندارید', s.debt.banned ? 'تا پرداخت آن، اسنپ سفر تازه ثبت نمی‌کند.' : null, s.debt.toman > 0 ? 'snapp-acct__row--warn' : null);
  if (s.vouchers) row('کد تخفیف دیده‌نشده', s.vouchers.count > 0 ? `${fa(s.vouchers.count)} کد` : 'ندارید', s.vouchers.count > 0 ? 'در بخش «کدهای تخفیف» اپ اسنپ' : null);
  if (s.points != null) row('امتیاز باشگاه اسنپ', faNum(s.points));
  if (spend) row('سفرهای ۳۰ روز گذشته', spend.count ? `${fa(spend.count)} سفر، ${tomanFa(spend.toman)}` : 'سفری نبوده', spend.cancelled ? `${fa(spend.cancelled)} درخواست لغوشده یا بی‌راننده` : null);
  if (!rows.length) return h('p', { class: 'fd-note', role: 'status', text: 'اسنپ برای این حساب چیزی برنگرداند.' });
  return h('ul', { class: 'snapp-acct', 'aria-label': 'وضعیت حساب اسنپ' }, rows);
}
/** Trip: what the person paid before for about the same pickup and drop-off, next to today's price. */
export function snappUsualBlock(usual, nowToman = null) {
  if (!usual) return null;
  const diff = Number.isFinite(nowToman) && usual.medianToman > 0 ? Math.round(((nowToman - usual.medianToman) / usual.medianToman) * 100) : null;
  const cmp = diff === null ? null : Math.abs(diff) < 5 ? 'قیمت الان همان حدود همیشه است.' : diff > 0 ? `قیمت الان حدود ${fa(diff)}٪ گران‌تر از همیشه است.` : `قیمت الان حدود ${fa(-diff)}٪ ارزان‌تر از همیشه است.`;
  const range = usual.lowToman !== usual.highToman ? `قبلاً از ${tomanFa(usual.lowToman)} تا ${tomanFa(usual.highToman)} بوده است.` : null;
  return h('div', { class: ['snapp-usual', diff !== null && diff >= 15 ? 'snapp-usual--high' : null].filter(Boolean), role: 'note' },
    h('p', { class: 'snapp-usual__main' }, h('span', { text: 'معمولاً برای همین مسیر ' }), h('b', { text: tomanFa(usual.medianToman) }), h('span', { text: ` پرداخته‌اید (${fa(usual.count)} سفر قبلی).` })),
    (cmp || range) && h('p', { class: 'snapp-usual__sub', text: [cmp, range].filter(Boolean).join(' ') }));
}

// ── One search across Snapp's services (Snappfood, SnappMarket, SnappShop, Snapp Pay), in خرید با جورین ──
const VENTURE_ORDER = ['FOOD', 'EXPRESS', 'SHOP', 'PAY'];
/** Results grouped by service, cheapest first in each; ads are marked, never hidden. */
export function snappSuperResults(data, { onOpen, query = '' } = {}) {
  const items = Array.isArray(data?.items) ? data.items : [];
  if (!items.length) return h('div', { class: 'empty-state' }, h('p', { text: query ? `در سرویس‌های اسنپ برای «${query}» چیزی پیدا نشد.` : 'در سرویس‌های اسنپ چیزی پیدا نشد.' }));
  const groups = new Map();
  for (const i of items) { if (!groups.has(i.venture)) groups.set(i.venture, { name: i.ventureName, items: [] }); groups.get(i.venture).items.push(i); }
  const order = [...groups.keys()].sort((a, b) => (VENTURE_ORDER.indexOf(a) + 99) % 99 - (VENTURE_ORDER.indexOf(b) + 99) % 99);
  const cheapest = items.reduce((m, i) => (i.priceToman < m.priceToman ? i : m), items[0]);
  return h('div', { class: 'snapp-super' },
    h('p', { class: 'fd-count', role: 'status', text: `${fa(items.length)} نتیجه از ${fa(groups.size)} سرویس اسنپ؛ ارزان‌ترین: ${tomanFa(cheapest.priceToman)} در ${cheapest.ventureName}` }),
    ...order.map(k => { const g = groups.get(k); return h('section', { class: 'snapp-super__group', 'aria-label': g.name },
      h('h3', { class: 'snapp-super__title' }, h('span', { text: g.name }), h('small', { text: `${fa(g.items.length)} مورد` })),
      h('ul', { class: 'snapp-super__list' }, [...g.items].sort((a, b) => a.priceToman - b.priceToman).map(i => h('li', null,
        h('button', { type: 'button', class: 'snapp-super__item', disabled: i.url ? null : 'true', onClick: () => i.url && onOpen?.(i.url) },
          h('span', { class: 'snapp-super__name' }, h('b', { text: i.title }), (i.vendor || i.delivery) && h('small', { text: [i.vendor, i.delivery && `ارسال ${/\d/.test(i.delivery) && !/تومان/.test(i.delivery) ? tomanFa(Number(i.delivery.replace(/\D/g, ''))) : i.delivery}`].filter(Boolean).join(' · ') })),
          h('span', { class: 'snapp-super__price' },
            i.oldPriceToman && h('s', { text: tomanFa(i.oldPriceToman) }),
            h('b', { text: tomanFa(i.priceToman) }),
            i.discountPct ? h('span', { class: 'cm-badge', text: `${fa(i.discountPct)}٪` }) : null,
            i.badge ? h('span', { class: 'cm-badge', text: i.badge }) : null,
            i.ad ? h('span', { class: 'cm-badge', text: 'تبلیغ' }) : null)))))); }),
    h('p', { class: 'fd-note', text: 'قیمت‌ها همان چیزی است که اسنپ همین الان برای موقعیت شما نشان داد؛ با زدن هر مورد، صفحهٔ همان سرویس باز می‌شود.' }));
}
