// Sign in or sign up with a mobile number and a password (owner 2026-12-08), all in one card:
//   1. the number            → the server says whether it has an account
//   2a. it has one           → the password field, then «ورود»
//   2b. it has none          → the sign-up form right here (first name, last name, password twice), then the account is made
//                              and the person is signed in at once.
// The card is built once and kept in the page (the profile page never rebuilds it), so a half-typed number or password is never
// lost when something around it redraws. Nothing here is stored on the device: the session is the server's HttpOnly cookie.
import { h, icon } from './dom.js';
import { fa } from '../format.js';

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
/** Persian and Arabic-Indic digits to 0-9; the server does the same, this only makes the shown number steady. */
export const latinDigits = s => String(s ?? '').replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x06F0)).replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x0660));
/** The same rules as the server's normalizeIranMobile: any usual way of writing a mobile number becomes 09xxxxxxxxx. */
export function normalizePhone(input) {
  let s = latinDigits(input).replace(/[\s\-.()‌‎‏]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('0098')) s = s.slice(4); else if (s.startsWith('98') && s.length === 12) s = s.slice(2);
  if (s.length === 10 && s.startsWith('9')) s = `0${s}`;
  return /^09\d{9}$/.test(s) ? s : null;
}
/** 09121234567 → «۰۹۱۲ ۱۲۳ ۴۵۶۷» */
export const showPhone = p => (/^09\d{9}$/.test(p ?? '') ? fa(`${p.slice(0, 4)} ${p.slice(4, 7)} ${p.slice(7)}`) : fa(p ?? ''));

const WEAK = {
  short: 'رمز عبور باید دست‌کم ۸ نویسه باشد.', long: 'رمز عبور خیلی بلند است (حداکثر ۱۲۸ نویسه).',
  digits_only: 'رمز عبور نباید فقط عدد باشد؛ چند حرف هم بگذارید.', repeated: 'رمز عبور نباید یک نویسهٔ تکراری باشد.',
  common: 'این رمز خیلی رایج است؛ رمز دیگری انتخاب کنید.', phone: 'رمز عبور نباید شامل شمارهٔ موبایل شما باشد.',
};
const NAME_OK = /^[\p{L}\p{M}‌][\p{L}\p{M}‌ .'-]*$/u;
const nameOk = v => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t.length >= 1 && t.length <= 40 && NAME_OK.test(t); };

/** The one sentence for a failed call (never the server's text, never a stack). */
export function messageFor(error, stage) {
  const reason = error?.reason, kind = error?.kind;
  if (error?.field === 'phone') return 'شمارهٔ موبایل درست نیست؛ مثل ۰۹۱۲۱۲۳۴۵۶۷ بنویسید.';
  if (error?.field === 'firstName') return 'نام را فقط با حروف بنویسید.';
  if (error?.field === 'lastName') return 'نام خانوادگی را فقط با حروف بنویسید.';
  if (reason === 'weak_password') return WEAK[error.detail] ?? 'این رمز عبور پذیرفته نمی‌شود؛ رمز قوی‌تری انتخاب کنید.';
  if (reason === 'invalid_credentials') return 'شماره یا رمز عبور درست نیست.';
  if (reason === 'phone_taken') return 'برای این شماره همین حالا حساب ساخته شده است؛ با رمز آن وارد شوید.';
  if (reason === 'locked') { const m = Math.max(1, Math.ceil((error.retryAfterS ?? 900) / 60)); return `به‌خاطر چند تلاش ناموفق، ورود با این شماره تا حدود ${fa(m)} دقیقهٔ دیگر بسته است.`; }
  if (kind === 'rate_limited') return 'تلاش‌های زیاد؛ چند لحظه بعد دوباره امتحان کنید.';
  if (kind === 'network' || kind === 'timeout') return 'ارتباط با سرور برقرار نشد؛ اتصال را بررسی و دوباره امتحان کنید.';
  if (error?.status === 503) return 'ورود فعلاً در دسترس نیست.';
  return stage === 'register' ? 'ساخت حساب انجام نشد؛ کمی بعد دوباره امتحان کنید.' : 'ورود انجام نشد؛ کمی بعد دوباره امتحان کنید.';
}

/**
 * @param {{ api: any, onSignedIn: (session: any) => (void|Promise<void>) }} o
 */
export function createPhoneLogin({ api, onSignedIn }) {
  const S = { stage: 'phone', phone: '', first: '', last: '', password: '', repeat: '', show: false, busy: false, error: '' };
  const el = h('section', { class: ['cm-card', 'about-card', 'pf-phone'], 'aria-labelledby': 'pl-title' });
  let seq = 0;

  const field = (id, label, attrs, key, { onEnter } = {}) => {
    const input = h('input', { class: 'fd-input', id, dir: attrs.dir ?? 'rtl', value: S[key], 'aria-invalid': null, ...attrs });
    input.value = S[key];
    input.addEventListener('input', () => { S[key] = input.value; });
    return h('div', { class: 'pf-phone__field' }, h('label', { for: id, class: 'pf-label', text: label }), input);
  };
  const passwordField = (id, label, key, autocomplete) => {
    const input = h('input', { class: 'fd-input pf-phone__pw', id, type: S.show ? 'text' : 'password', dir: 'ltr', autocomplete, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: key === 'password' && S.stage === 'login' ? 'go' : 'next' });
    input.value = S[key];
    input.addEventListener('input', () => { S[key] = input.value; });
    const toggle = h('button', { type: 'button', class: ['cm-icon-btn', 'pf-phone__eye'], 'aria-label': S.show ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور', 'aria-pressed': String(S.show),
      onClick: () => { S.show = !S.show; draw(); } }, icon(S.show ? 'eye_slash' : 'eye'));
    return h('div', { class: 'pf-phone__field' }, h('label', { for: id, class: 'pf-label', text: label }), h('div', { class: 'pf-phone__pwrow' }, input, toggle));
  };
  const submit = (stage, run) => h('button', { type: 'submit', class: 'cm-btn pf-phone__go', disabled: S.busy ? 'true' : null }, S.busy ? 'لطفاً صبر کنید…' : run);
  const changeNumber = () => h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], disabled: S.busy ? 'true' : null, onClick: () => { S.stage = 'phone'; S.error = ''; S.password = ''; S.repeat = ''; draw(); } }, 'تغییر شماره');
  const errorLine = () => (S.error ? h('p', { class: 'tp-status pf-phone__err', role: 'alert', text: S.error }) : null);
  const form = (stage, ...kids) => h('form', { class: 'pf-phone__form', novalidate: '', 'aria-busy': S.busy ? 'true' : null, onSubmit: event => { event?.preventDefault?.(); run(stage); } }, ...kids);

  async function run(stage) {
    if (S.busy) return;
    S.error = '';
    if (stage === 'phone') {
      const phone = normalizePhone(S.phone);
      if (!phone) { S.error = 'شمارهٔ موبایل درست نیست؛ مثل ۰۹۱۲۱۲۳۴۵۶۷ بنویسید.'; draw('pl-phone'); return; }
      S.phone = phone; S.busy = true; draw();
      const mine = ++seq;
      try { const r = await api.accountPhoneCheck(phone); if (mine !== seq) return; S.stage = r.exists ? 'login' : 'register'; S.busy = false; draw(r.exists ? 'pl-password' : 'pl-first'); }
      catch (error) { S.busy = false; S.error = messageFor(error, stage); draw('pl-phone'); }
      return;
    }
    if (stage === 'login') {
      if (!S.password) { S.error = 'رمز عبور را بنویسید.'; draw('pl-password'); return; }
      S.busy = true; draw();
      try { const session = await api.accountPhoneLogin(S.phone, S.password); done(session); }
      catch (error) {
        S.busy = false; S.password = '';
        if (error?.field === 'phone') S.stage = 'phone';
        S.error = messageFor(error, stage); draw(S.stage === 'phone' ? 'pl-phone' : 'pl-password');
      }
      return;
    }
    // register
    if (!nameOk(S.first)) { S.error = 'نام را بنویسید (فقط حروف).'; draw('pl-first'); return; }
    if (!nameOk(S.last)) { S.error = 'نام خانوادگی را بنویسید (فقط حروف).'; draw('pl-last'); return; }
    if ([...S.password].length < 8) { S.error = WEAK.short; draw('pl-newpw'); return; }
    if (S.password !== S.repeat) { S.error = 'تکرار رمز عبور با رمز عبور یکی نیست.'; draw('pl-repeat'); return; }
    S.busy = true; draw();
    try { const session = await api.accountPhoneRegister({ phone: S.phone, password: S.password, firstName: S.first.replace(/\s+/g, ' ').trim(), lastName: S.last.replace(/\s+/g, ' ').trim() }); done(session); }
    catch (error) {
      S.busy = false;
      if (error?.reason === 'phone_taken') { S.stage = 'login'; S.password = ''; S.repeat = ''; S.error = messageFor(error, stage); draw('pl-password'); return; }
      if (error?.field === 'phone') { S.stage = 'phone'; S.error = messageFor(error, stage); draw('pl-phone'); return; }
      S.error = messageFor(error, stage); draw(error?.field === 'firstName' ? 'pl-first' : error?.field === 'lastName' ? 'pl-last' : 'pl-newpw');
    }
  }
  function done(session) {
    // Passwords never outlive the request: wipe every secret from memory before anything else happens.
    S.password = ''; S.repeat = ''; S.busy = false; S.error = ''; S.stage = 'phone'; S.first = ''; S.last = ''; S.show = false;
    draw();
    return onSignedIn?.(session);
  }

  function draw(focusId) {
    let body;
    if (S.stage === 'phone') {
      body = form('phone',
        h('h2', { class: 'about-card__title', id: 'pl-title', text: 'ورود یا ثبت‌نام' }),
        h('p', { class: 'fd-note', text: 'شمارهٔ موبایل خود را بنویسید. اگر حساب دارید رمز را می‌پرسیم و اگر ندارید همین‌جا حساب می‌سازید.' }),
        field('pl-phone', 'شمارهٔ موبایل', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', dir: 'ltr', placeholder: '۰۹۱۲۱۲۳۴۵۶۷', enterkeyhint: 'go' }, 'phone'),
        errorLine(), submit('phone', 'ادامه'));
    } else if (S.stage === 'login') {
      body = form('login',
        h('h2', { class: 'about-card__title', id: 'pl-title', text: 'ورود به حساب' }),
        h('p', { class: 'pf-phone__who' }, icon('person_crop_circle_fill'), h('span', { dir: 'ltr', text: showPhone(S.phone) })),
        passwordField('pl-password', 'رمز عبور', 'password', 'current-password'),
        errorLine(),
        h('div', { class: 'fd-actions' }, submit('login', 'ورود'), changeNumber()),
        h('p', { class: 'fd-note', text: 'اگر رمز را فراموش کرده‌اید، بازیابی با پیامک بعد از راه‌اندازی درگاه پیامک اضافه می‌شود.' }));
    } else {
      body = form('register',
        h('h2', { class: 'about-card__title', id: 'pl-title', text: 'ساخت حساب جدید' }),
        h('p', { class: 'pf-phone__who' }, icon('person_crop_circle_fill'), h('span', { dir: 'ltr', text: showPhone(S.phone) })),
        h('p', { class: 'fd-note', text: 'برای این شماره هنوز حسابی نیست. اطلاعات زیر را بنویسید؛ حساب ساخته می‌شود و همان لحظه وارد می‌شوید.' }),
        h('div', { class: 'pf-phone__names' },
          field('pl-first', 'نام', { type: 'text', autocomplete: 'given-name', enterkeyhint: 'next', maxlength: '40' }, 'first'),
          field('pl-last', 'نام خانوادگی', { type: 'text', autocomplete: 'family-name', enterkeyhint: 'next', maxlength: '40' }, 'last')),
        passwordField('pl-newpw', 'رمز عبور (دست‌کم ۸ نویسه)', 'password', 'new-password'),
        passwordField('pl-repeat', 'تکرار رمز عبور', 'repeat', 'new-password'),
        errorLine(),
        h('div', { class: 'fd-actions' }, submit('register', 'ساخت حساب و ورود'), changeNumber()),
        h('p', { class: 'fd-note', text: 'شمارهٔ شما فقط برای شناختن حساب شما نگه داشته می‌شود و با پیامک تأیید نمی‌شود تا درگاه پیامک راه بیفتد. هر زمان می‌توانید حساب و دادهٔ آن را از همین صفحه حذف کنید.' }));
    }
    el.replaceChildren(body);
    if (focusId) { try { el.querySelector?.(`#${focusId}`)?.focus?.({ preventScroll: false }); } catch { /* not focusable here */ } }
  }

  draw();
  return { el, get stage() { return S.stage; }, reset() { Object.assign(S, { stage: 'phone', phone: '', first: '', last: '', password: '', repeat: '', show: false, busy: false, error: '' }); seq++; draw(); } };
}
