import { otpField } from '../ui/otp.js';
// Profile: guest-first. Everything on this page works without an account except the account card itself.
// Device preferences live in this browser; an account (Telegram, verified by the server) can optionally sync them, and only
// after an explicit consent that can be revoked at any time (revoking deletes the synced copy).
import { h, icon } from '../ui/dom.js';
import { fa } from '../format.js';
import { sanitizePrefs } from '../store.js';
import { createReminders } from '../reminders.js';
import { createSnappLinkCard } from '../ui/snapp-link.js';
import { createTapsiLinkCard } from '../ui/tapsi-ride.js';
import { createSnappPayLinkCard } from '../ui/snapppay-link.js';
import { createProfileWizard, axisRow } from '../ui/profile-wizard.js';
import { createPhoneLogin, showPhone } from '../ui/phone-login.js';

// The type card opens a step-by-step wizard (ui/profile-wizard.js); the older page of chips is gone (owner 2026-12-08).
const setVar = (node, name, value) => { try { node?.style?.setProperty?.(name, String(value)); } catch { /* test DOM */ } };

export function createProfileView(ctx) {
  const { api, store, actions } = ctx;
  let reminders = null;
  try { reminders = createReminders(); } catch { /* storage unavailable */ }
  const S = { phase: 'loading', session: null, busy: false, message: '', exportText: '', confirmDelete: false, prefsVersion: 0, code: null, codeError: false, questions: null, wizard: null, wizardLoading: false, backPressed: false };
  const el = h('div', { class: 'view view--profile', dataset: { view: 'profile' } });
  // Snapp login lives in its own card so a redraw of the profile never loses a half-typed number or code.
  const snappCard = typeof api?.snappOtp === 'function' && typeof store?.snappLink === 'function' ? createSnappLinkCard({ api, store, insights: ctx.snappInsights }) : null;
  const tapsiCard = typeof api?.tapsiOtp === 'function' && typeof store?.tapsiLink === 'function' ? createTapsiLinkCard({ api, store }) : null;
  const snappPayCard = typeof api?.snappPayLogin === 'function' && typeof store?.snappPayLink === 'function' ? createSnappPayLinkCard({ api, store }) : null;
  // Mobile number + password: the card is built once (never rebuilt by draw, so a half-typed password survives redraws).
  async function phoneSignedIn() {
    S.message = '';
    try {
      // Confirm the session really stuck (some in-app browsers drop cookies) before saying «signed in».
      S.session = await api.accountSession();
      if (!S.session.authenticated) { S.message = 'ورود انجام شد ولی مرورگر کوکی را نگه نمی‌دارد؛ حساب در این دستگاه کار نمی‌کند.'; S.phase = 'guest'; draw(); return; }
      S.phase = 'user'; S.confirmDelete = false;
      if (synced()) await pullPrefs();
    } catch { S.message = 'ورود انجام شد ولی وضعیت حساب خوانده نشد؛ صفحه را دوباره باز کنید.'; }
    draw(); await refreshCode(); draw();
  }
  const phoneCard = typeof api?.accountPhoneCheck === 'function' ? createPhoneLogin({ api, onSignedIn: phoneSignedIn }) : null;
  const body = h('div', { class: 'pf-body' });
  const tgInitData = () => { try { return globalThis.window?.Telegram?.WebApp?.initData || ''; } catch { return ''; } };
  const synced = () => S.session?.authenticated && S.session.consents?.sync_preferences?.status === 'granted';
  const codeStored = () => S.session?.authenticated && S.session.consents?.profile_code?.status === 'granted';

  async function refresh() {
    try {
      S.session = await api.accountSession();
      S.phase = S.session.available === false ? 'unavailable' : S.session.authenticated ? 'user' : 'guest';
      if (synced()) await pullPrefs();
    } catch { S.phase = 'unavailable'; S.session = null; }
    draw();
    await refreshCode(); draw();
  }

  // The profile code is computed by the server from the preferences on THIS device (nothing stored by that call). With the
  // separate consent, only the 4-character code is saved on the account.
  async function refreshCode() {
    try { S.code = await api.profileDescribe(store.prefs()); S.codeError = false; }
    catch { S.codeError = true; }
    if (codeStored()) { try { await api.accountSaveProfile(store.prefs()); } catch { /* the device copy stays correct */ } }
  }
  async function toggleCodeStorage() {
    if (!S.session?.authenticated || S.busy) return;
    const grant = !codeStored(); S.busy = true; draw();
    try {
      await api.accountConsent('profile_code', grant);
      S.session = await api.accountSession();
      if (grant) await api.accountSaveProfile(store.prefs());
      S.message = grant ? 'تیپ شما روی حساب ذخیره شد؛ فقط همان کد شش‌حرفی.' : 'تیپ از حساب پاک شد.';
    } catch { S.message = 'تغییر ذخیرهٔ تیپ انجام نشد.'; }
    S.busy = false; draw();
  }

  async function pullPrefs() {
    try {
      const remote = await api.accountPreferences();
      S.prefsVersion = remote.version;
      if (remote.version > 0) store.setPrefs(sanitizePrefs(remote.values));
      else if (Object.keys(store.prefs()).length) await pushPrefs();
    } catch { /* offline: the device copy keeps working */ }
  }
  async function pushPrefs() {
    if (!synced()) return;
    try { const r = await api.accountSavePreferences(S.prefsVersion, store.prefs()); S.prefsVersion = r.version; }
    catch (error) { if (error?.kind === 'conflict') { S.prefsVersion = error.version ?? 0; await pullPrefs(); } else S.message = 'همگام سازی انجام نشد؛ تنظیمات روی این دستگاه ذخیره شد.'; }
  }
  // The wizard: questions come from the server (the scoring stays there); one layer above the whole app, so it is put on
  // <body> (in the test DOM, which has none, inside the page). Phone Back steps back through it.
  const wizardSlot = h('div', { class: 'pw-host' });
  let slotMounted = false;
  async function openWizard(startAt = 'intro') {
    if (S.wizard || S.wizardLoading) return;
    if (!S.questions) {
      S.wizardLoading = true; draw();
      try { S.questions = await api.profileQuestions(); }
      catch { S.message = 'پرسش‌های تیپ الان بار نشد؛ اتصال را بررسی کنید و دوباره امتحان کنید.'; }
      S.wizardLoading = false; draw();
      if (!S.questions) return;
    }
    S.wizard = createProfileWizard({
      questions: S.questions, prefs: store.prefs(), startAt,
      onSave: async prefs => {
        store.setPrefs(sanitizePrefs(prefs)); await pushPrefs(); await refreshCode(); draw();
        if (S.codeError) throw new Error('describe');
        return S.code;
      },
      onClose: () => {
        wizardSlot.replaceChildren(); S.wizard = null;
        globalThis.document?.documentElement?.classList?.remove?.('has-pw');
        // Closed from inside (× or «تمام»): take its Back entry off the history too. Closed by Back: already gone.
        if (!S.backPressed && actions?.viewToken?.() === 'wizard') { try { globalThis.history?.back?.(); } catch { /* fine */ } }
        S.backPressed = false; draw();
        try { top.querySelector?.('.pf-type__go')?.focus?.({ preventScroll: true }); } catch { /* fine */ }
      },
    });
    wizardSlot.replaceChildren(S.wizard.el);
    if (!slotMounted) { (globalThis.document?.body ?? el).append(wizardSlot); slotMounted = true; }
    globalThis.document?.documentElement?.classList?.add?.('has-pw');
    S.wizard.focus();
    actions?.pushView?.('profile', 'wizard');
  }
  function applyViewToken(token) {
    if (!S.wizard || token === 'wizard') return undefined;
    S.backPressed = true;
    if (S.wizard.back()) { S.backPressed = false; return 'consumed'; }
    return undefined;
  }

  async function login() {
    const initData = tgInitData(); if (!initData || S.busy) return;
    S.busy = true; S.message = ''; draw();
    try {
      await api.accountTelegram(initData);
      // Some in-app browsers silently drop cookies: confirm the session really stuck before saying "logged in".
      S.session = await api.accountSession();
      if (!S.session.authenticated) { S.message = 'ورود انجام شد ولی مرورگر داخلی کوکی را نگه نمی دارد؛ حساب در این دستگاه کار نمی کند.'; S.phase = 'guest'; }
      else { S.phase = 'user'; if (synced()) await pullPrefs(); }
    }
    catch (error) { S.message = error?.kind === 'rate_limited' ? 'تلاش های زیاد؛ چند لحظه بعد دوباره امتحان کنید.' : 'ورود انجام نشد. برنامه را از داخل تلگرام دوباره باز کنید.'; }
    S.busy = false; draw();
  }
  function disconnectProviders() {
    store.setSnappSession?.(null);
    store.setSnappPaySession?.(null);
    store.setTapsiSession?.(null);
  }
  async function logout() {
    S.busy = true; S.message = ''; draw();
    try { await api.accountLogout(); } catch {
      S.busy = false; S.exportText = ''; S.message = 'خروج از سرور تأیید نشد. اتصال را بررسی کنید و دوباره خروج را بزنید.';
      draw(); return;
    }
    disconnectProviders();
    S.session = null; S.phase = 'guest'; S.busy = false; S.exportText = '';
    phoneCard?.reset(); draw(); refresh();
  }
  async function toggleSync() {
    if (!S.session?.authenticated || S.busy) return;
    const grant = !synced(); S.busy = true; draw();
    try {
      await api.accountConsent('sync_preferences', grant);
      S.session = await api.accountSession();
      if (grant) await pullPrefs(); else S.prefsVersion = 0;
    } catch { S.message = 'تغییر همگام سازی انجام نشد.'; }
    S.busy = false; draw();
  }
  async function exportData() {
    S.busy = true; draw();
    try { S.exportText = JSON.stringify(await api.accountExport(), null, 1); } catch { S.message = 'دریافت داده انجام نشد.'; }
    S.busy = false; draw();
  }
  async function deleteAccount() {
    if (!S.confirmDelete) { S.confirmDelete = true; draw(); return; }
    S.busy = true; draw();
    try { await api.accountDelete(); disconnectProviders(); S.session = null; S.phase = 'guest'; S.confirmDelete = false; S.exportText = ''; S.message = 'حساب و داده های همگام شده حذف شد.'; }
    catch { S.message = 'حذف حساب انجام نشد.'; }
    S.busy = false; draw(); refresh();
  }

  const chip = (label, pressed, onClick) => h('button', { type: 'button', class: ['cm-chip', 'fd-chip'], 'aria-pressed': String(pressed), onClick }, label);
  const symbols = { 'pf-wallet': 'wallet', 'pf-sandbox': 'wallet', 'pf-access': 'star_rosette' };
  const card = (id, title, ...kids) => h('section', { class: 'cm-card about-card', 'aria-labelledby': id },
    h('h2', { class: 'about-card__title', id }, symbols[id] && icon(symbols[id]), title), ...kids);
  const note = text => h('p', { class: 'fd-note', text });

  let awaitingPhone = null;
  const codeField = otpField({ label: 'کد تأیید جورین' });
  async function accessAction(action) {
    if (S.busy || !S.session?.authenticated) return;
    const session = S.session;
    S.busy = true; S.message = ''; draw();
    try {
      if (action === 'send') {
        await api.accountSendCode();
        if (S.session !== session) return;
        awaitingPhone = session.person.phone;
        codeField.clear();
        S.message = 'درخواست ارسال ثبت شد. کد تا دو دقیقه معتبر است.';
      } else if (action === 'verify') {
        const updated = await api.accountVerifyCode(codeField.value());
        if (S.session !== session) return;
        S.session = updated; awaitingPhone = null; codeField.clear();
        S.message = 'شمارهٔ همراه تأیید شد.';
      } else {
        const { trial } = await api.accountStartTrial();
        if (S.session === session) S.session = { ...session, trial };
      }
    } catch (e) {
      if (S.session === session) S.message = e?.kind === 'rate_limited' || e?.status === 429
        ? 'درخواست‌های زیادی ثبت شده. کمی بعد دوباره امتحان کنید.'
        : action === 'verify' ? 'تأیید انجام نشد. کد و زمان اعتبار آن را بررسی کنید.' : 'درخواست انجام نشد. بعداً دوباره تلاش کنید.';
    } finally { S.busy = false; draw(); }
  }
  const accessButton = (text, action) => h('button', { type: 'button', class: 'cm-btn cm-btn--sm', disabled: S.busy, text, onClick: () => accessAction(action) });
  function verification(person) {
    if (!person?.phone || person.phoneVerified !== false) return null;
    const waiting = awaitingPhone === person.phone;
    return h('div', { class: 'pf-slot' }, note('این شماره هنوز با پیامک تأیید نشده است.'),
      S.session.smsAvailable ? [
        waiting ? codeField.el : null, waiting ? accessButton('تأیید کد جورین', 'verify') : null,
        accessButton(waiting ? 'ارسال دوبارهٔ کد' : 'ارسال کد تأیید جورین', 'send'),
        note('کد به شمارهٔ همین حساب ارسال می‌شود. برای ارسال دوباره یک دقیقه صبر کنید.'),
      ] : null);
  }
  const tehran = sec => new Date(sec * 1000).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short' });
  const money = n => n.toLocaleString('fa-IR') + ' تومان';
  const labels = { monthly: 'یک‌ماهه', quarterly: 'سه‌ماهه', annual: 'سالانه', deposit: 'شارژ کیف پول' };
  const button = (text, onClick) => h('button', { type: 'button', class: 'cm-btn cm-btn--ghost cm-btn--sm', disabled: S.busy, text, onClick });
  const details = (text, ...content) => h('details', { class: 'spay-acct__history' }, h('summary', { text }), ...content);
  const fields = (label, value, autocomplete) => h('input', { class: 'fd-input', 'aria-label': label, placeholder: label, value, autocomplete,
    type: autocomplete.includes('password') ? 'password' : 'text' });
  let sessions = null;
  async function manage(work, message, kind = 'profile') {
    if (S.busy || !S.session?.authenticated) return;
    const before = S.session;
    S.busy = true; S.message = '';
    try {
      const result = await work();
      if (before !== S.session) return;
      if (result.sessions) sessions = { account: before, rows: result.sessions };
      else if (result.authenticated) S.session = result;
      S.message = message;
    } catch (e) {
      if (before !== S.session) return;
      const reasons = { closed: 'این سفارش دیگر قابل تغییر نیست.', pending: 'ابتدا سفارش باز را تأیید یا لغو کنید.', insufficient: 'موجودی کافی نیست. سفارش را لغو کنید و کیف پول را شارژ کنید.',
        limit: 'مبلغ از سقف آزمایشی بیشتر است.', price_changed: 'قیمت تغییر کرده است. سفارش قبلی را لغو کنید.',
        weak_password: 'رمز جدید ضعیف است.', invalid_credentials: 'رمز فعلی درست نیست.' };
      S.message = reasons[e.reason] ?? (kind === 'order' ? 'نتیجه قطعی نیست. قبل از تلاش دوباره وضعیت سفارش را بررسی کنید.' : 'تغییر ثبت نشد. اطلاعات حساب و اتصال را بررسی کنید.');
      if (kind === 'order' || e.status === 401) {
        try {
          const latest = await api.accountSession();
          if (before === S.session) { S.session = latest; S.phase = latest.authenticated ? 'user' : 'guest'; }
        } catch { /* the pending order remains recoverable on reload */ }
      }
    } finally { S.busy = false; draw(); }
  }
  function management(person) {
    const first = fields('نام', person?.firstName ?? '', 'given-name');
    const last = fields('نام خانوادگی', person?.lastName ?? '', 'family-name');
    const old = fields('رمز فعلی', '', 'current-password');
    const next = fields('رمز جدید', '', 'new-password');
    const again = fields('تکرار رمز جدید', '', 'new-password');
    const rows = sessions?.account === S.session ? sessions.rows : null;
    return [
      api.accountSetName && details('ویرایش نام', first, last,
        button('ذخیرهٔ نام', () => manage(() => api.accountSetName(first.value.trim(), last.value.trim()), 'نام شما ذخیره شد.'))),
      person?.hasPassword && api.accountChangePassword && details('تغییر رمز عبور', note('پس از تغییر رمز، بقیهٔ نشست‌های جورین بسته می‌شوند.'),
        old, next, again, button('ثبت رمز جدید', () => {
          if (!next.value || next.value !== again.value) { again.setCustomValidity('تکرار رمز با رمز جدید یکسان نیست.'); again.reportValidity(); return; }
          return manage(() => api.accountChangePassword(old.value, next.value), 'رمز تغییر کرد و نشست‌های دیگر بسته شدند.');
        })),
      api.accountSessions && button('نشست‌های فعال جورین', () => manage(() => api.accountSessions(), '')),
      rows && h('div', { class: 'pf-slot' }, rows.map(r => [note((r.current ? 'همین نشست' : 'نشست دیگر') + ' · ورود ' + tehran(r.issued) + ' · انقضا ' + tehran(r.expires)),
          r.handle && button('بستن این نشست', () => {
            if (globalThis.confirm('نشست آغازشده در ' + tehran(r.issued) + ' بسته شود؟')) {
              return manage(() => api.accountRevokeDevice(r.handle), 'نشست انتخاب‌شده بسته شد.');
            }
          })]),
        rows.length > 1 && button('خروج از سایر نشست‌ها', () => manage(() => api.accountRevokeOthers(), 'نشست‌های دیگر بسته شدند.'))),
    ];
  }
  function sandbox() {
    const b = S.session?.billing;
    if (b?.mode !== 'sandbox') return null;
    const discount = (list, amount) => list > amount ? note('قیمت پایه ' + money(list) + ' · تخفیف ' + money(list - amount)) : null;
    const pending = b.rows.find(r => r.status === 'pending');
    const order = payload => manage(() => api.sandboxOrder(payload), payload.action === 'confirm' ? 'تراکنش آزمایشی ثبت شد.' : payload.action === 'refund' ? 'برگشت آزمایشی ثبت شد.' : '', 'order');
    const quote = (plan, amount, channel) => order({ action: 'quote', plan, amount, channel });
    const status = { paid: 'موفق', expired: 'منقضی', pending: 'در انتظار تأیید', cancelled: 'لغوشده' };
    const channelLabel = r => r.channel === 'wallet' ? 'کیف پول' : 'درگاه آزمایشی';
    const comparison = (plan, amount) => {
      const months = { monthly: 1, quarterly: 3, annual: 12 }[plan];
      if (months === 1) return null;
      const diff = months * b.prices.monthly - amount;
      return note('میانگین ماهانه حدود ' + money(Math.round(amount / months)) +
        (diff === 0 ? '' : ' · در مجموع ' + money(Math.abs(diff)) + (diff > 0 ? ' کمتر' : ' بیشتر') + ' از خرید ماه‌به‌ماه'));
    };
    return card('pf-sandbox', 'کیف پول و اشتراک آزمایشی',
      note('این بخش آزمایشی است. پولی جابه‌جا نمی‌شود و تمدید خودکار ندارد.'),
      h('p', { class: 'pf-state', text: 'موجودی آزمایشی · ' + money(b.balance) }),
      b.ends && note((b.active ? 'اشتراک فعال تا ' : b.nextStart ? 'شروع اشتراک از ' + tehran(b.nextStart) + ' تا ' : 'پایان اشتراک در ') + tehran(b.ends) + ' به وقت تهران'),
      pending ? h('div', { class: 'pf-slot' },
        h('strong', { text: labels[pending.plan] + ' · ' + money(pending.amount) }),
        discount(pending.listPrice, pending.amount),
        note(channelLabel(pending) + ' · اعتبار سفارش تا ' + tehran(pending.created + 600)),
        pending.previewStart && note('اگر الان تأیید کنید، دوره از ' + tehran(pending.previewStart) + ' تا ' + tehran(pending.previewEnd) + ' به وقت تهران خواهد بود.'),
        pending.channel === 'wallet' && note('مانده پس از پرداخت · ' + money(b.balance - pending.amount)),
        button('تأیید پرداخت آزمایشی', () => order({ action: 'confirm', id: pending.id, amount: pending.amount })),
        button('لغو سفارش', () => order({ action: 'cancel', id: pending.id })))
        : [details('شارژ آزمایشی', ...[...new Set(Object.values(b.prices))].map(n => button(money(n), () => quote('deposit', n, 'test')))),
          b.ends && b.ends > b.serverTime && note('تمدید دستی · دورهٔ بعد از ' + tehran(b.ends) + ' شروع می‌شود.'),
          note('اشتراک جورین‌پلاس · اعتبار باقی‌مانده حفظ می‌شود.'),
          Object.entries(b.prices).map(([plan, amount]) => details(labels[plan] + ' · ' + money(amount),
            discount(b.original?.[plan], amount),
            comparison(plan, amount),
            button('پرداخت مستقیم', () => quote(plan, amount, 'test')),
            b.balance >= amount ? button('پرداخت از کیف پول', () => quote(plan, amount, 'wallet')) : note('موجودی کیف پول کافی نیست.')))],
      details('گردش کیف پول', note('تغییرات کیف پول در ۲۵ سفارش اخیر، به وقت تهران'),
        b.rows.flatMap(r => r.status === 'paid' && r.delta ? [
          { at: r.paid, amount: r.delta, label: r.delta > 0 ? 'واریز' : 'خرید ' + labels[r.plan] },
          ...(r.refundId ? [{ at: r.refundedAt, amount: -r.delta, label: 'برگشت خرید' }] : [])
        ] : []).sort((a,b) => b.at - a.at).map(e => note(tehran(e.at) + ' · ' + e.label + ' · ' + (e.amount > 0 ? 'افزایش ' : 'کاهش ') + money(Math.abs(e.amount))))),
      details('سابقه و رسیدها', b.rows.length ? b.rows.map(r => details(labels[r.plan] + ' · ' + (r.refundId ? 'برگشت خورده' : status[r.status]) + ' · ' + money(r.amount),
        discount(r.listPrice, r.amount),
        note(channelLabel(r) + ' · ' + tehran(r.paid ?? r.created)), note('شناسهٔ سفارش'), h('code', { dir: 'ltr', text: r.id }),
        r.ends && note(tehran(r.starts) + ' تا ' + tehran(r.ends)),
        r.refundId && [note('رسید برگشت به روش پرداخت اولیه · ' + tehran(r.refundedAt)), h('code', { dir: 'ltr', text: r.refundId })],
        !pending && r.refundable && button('برگشت دورهٔ شروع‌نشده', () => {
          if (globalThis.confirm('دورهٔ آینده لغو و ' + money(r.amount) + ' به ' + channelLabel(r) + ' برگردانده شود؟')) {
            return order({ action: 'refund', id: r.id, amount: r.amount });
          }
        }))) : note('تراکنشی ثبت نشده است.')),
      button('به‌روزرسانی وضعیت', () => manage(() => api.accountSession(), '')));
  }
  function accessCard() {
    if (S.session?.billing?.ends && S.session.trial?.status !== "trialing") return null;
    const trial = S.session?.trial;
    const deadline = trial?.endsAt ? new Date(trial.endsAt * 1000).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short' }) : '';
    return card('pf-access', 'اشتراک جورین‌پلاس',
      note(trial?.status === 'trialing' ? 'دورهٔ آزمایشی تا ' + deadline + ' به وقت تهران فعال است.'
        : trial?.status === 'expired' ? 'دورهٔ آزمایشی شما به پایان رسیده است.'
        : trial?.status === 'eligible' ? 'با انتخاب شروع، دورهٔ هفت‌روزهٔ شما همان لحظه آغاز می‌شود. این فرصت فقط یک بار در اختیار شماست.'
        : trial?.status === 'unverified' ? 'برای شروع دورهٔ آزمایشی هفت‌روزه، شمارهٔ همراه حساب جورین را تأیید کنید.'
        : 'دورهٔ آزمایشی هفت‌روزه هنوز فعال نیست. ورود به حساب دوره را شروع نمی‌کند.'),
      trial?.status === 'eligible' && S.session.serverTime ? note('با شروع در زمان نمایش این صفحه، پایان دوره ' + tehran(S.session.serverTime + 604800) + ' به وقت تهران است. مبلغی خودکار برداشت نمی‌شود.') : null,
      trial?.status === 'eligible' ? accessButton('شروع دورهٔ آزمایشی ۷ روزه', 'trial') : null);
  }

  // Reopen the previous origin only on request. Do not copy launch parameters or credentials.
  function previousSessionLink() {
    if (globalThis.location?.origin !== 'https://jorin.arklyn.ir' || globalThis.window?.BesrahNative) return null;
    return h('a', { class: 'cm-btn cm-btn--ghost', href: 'https://besrah.arklyn.ir/', rel: 'noreferrer',
      text: 'ادامه با ورود قبلی' });
  }

  function accountCard() {
    if (S.phase === 'loading') return card('pf-acc', 'حساب', h('div', { class: 'cm-skel fd-skeleton__card' }));
    if (S.phase === 'user') {
      const person = S.session?.person, methods = S.session?.methods ?? [];
      const how = methods.includes('phone') ? 'شمارهٔ موبایل' : methods.includes('telegram') ? 'تلگرام' : '';
      return card('pf-acc', 'حساب جورین',
        h('p', { class: 'pf-state', text: person?.firstName ? `وارد شده اید: ${person.firstName} ${person.lastName}` : `وارد شده اید${how ? ` (${how})` : ''}.` }),
        person?.phone ? h('p', { class: 'pf-phone__who' }, icon('person_crop_circle_fill'), h('span', { dir: 'ltr', text: showPhone(person.phone) })) : null,
        verification(person),
        management(person),
        h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], disabled: S.busy ? 'true' : null, onClick: logout }, 'خروج')));
    }
    if (S.phase === 'unavailable') return card('pf-acc', 'حساب', h('p', { class: 'pf-state', text: 'ورود فعلاً در دسترس نیست.' }), previousSessionLink());
    // A guest: the sign-in / sign-up card (phoneCard) sits right under this one; inside Telegram its button is here too.
    const inTelegram = Boolean(tgInitData());
    return card('pf-acc', 'حساب', h('p', { class: 'pf-state', text: 'مهمان هستید.' }),
      previousSessionLink(),
      inTelegram ? h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: 'cm-btn', disabled: S.busy ? 'true' : null, onClick: login }, S.busy ? 'در حال ورود…' : 'ورود با تلگرام')) : null);
  }

  // The type card. Nothing answered yet: an invitation that opens the wizard. Otherwise the two-word name, the six-letter
  // code, where each axis sits, and the way back into the wizard.
  function codeCard() {
    const busy = S.wizardLoading ? 'true' : null;
    const startBtn = (label, at, ghost) => h('button', { type: 'button', class: ['cm-btn', ghost && 'cm-btn--ghost', 'pf-type__go'], disabled: busy, onClick: () => openWizard(at) },
      S.wizardLoading ? 'در حال آماده‌سازی…' : label);
    if (S.codeError && !S.code) return card('pf-code', 'تیپ جورین', note('تیپ شما الان محاسبه نشد؛ ترجیحات روی دستگاه سالم است.'), startBtn('ساختن تیپ من', 'intro'));
    if (!S.code) return card('pf-code', 'تیپ جورین', h('div', { class: 'cm-skel fd-skeleton__card' }));
    const t = S.code;
    if (!Array.isArray(t.axes) || t.code === 'XXXXXX') {
      return h('section', { class: ['cm-card', 'pf-type', 'pf-type--empty'], 'aria-labelledby': 'pf-code' },
        h('div', { class: 'pf-type__floats', 'aria-hidden': 'true' }, ['tram_fill', 'fork_knife', 'bag_fill', 'alarm_fill', 'cup', 'star_fill'].map((n, k) => {
          const f = h('span', { class: 'pf-type__float' }, icon(n)); setVar(f, '--k', k); return f;
        })),
        h('p', { class: 'pf-type__eyebrow', text: 'تیپ جورین' }),
        h('h2', { class: 'pf-type__hero', id: 'pf-code', text: 'شما چه تیپی هستید؟' }),
        h('p', { class: 'pf-type__lead', text: `${fa(S.questions?.questions?.length ?? 14)} پرسش کوتاه دربارهٔ سفر، روزمره، غذا و خرید، یکی‌یکی. آخرش یک تیپ دوکلمه‌ای مثل «چابک و وقت‌شناس» و یک کد شش‌حرفی می‌گیرید.` }),
        startBtn('ساختن تیپ من', 'intro'),
        note('فقط از جواب‌های خودتان ساخته می‌شود؛ از مرور، سفارش یا موقعیت چیزی حدس زده نمی‌شود.'));
    }
    const axes = t.axes.map((a, k) => axisRow(a, k, 'pf-axis'));
    const missing = (t.total ?? 0) - (t.answered ?? 0);
    return card('pf-code', 'تیپ جورین',
      h('p', { class: 'pf-type__name', text: t.name }),
      h('p', { class: 'pf-code', dir: 'ltr', 'aria-label': `کد تیپ: ${t.code.split('').join(' ')}` }, t.code),
      t.summary?.length ? h('ul', { class: 'fd-notes pf-type__summary' }, t.summary.map(line => h('li', { text: line }))) : null,
      h('ul', { class: 'pf-axes', 'aria-label': 'شش محور تیپ' }, axes),
      note(missing > 0 ? `${fa(t.answered)} از ${fa(t.total)} پرسش جواب داده شده؛ با بقیه، تیپ دقیق‌تر می‌شود.` : 'همهٔ پرسش‌ها جواب داده شده است.'),
      store.prefs().transitPriority === 'cost' ? note('با «هزینهٔ کمتر» در سفر، اگر هزینهٔ همهٔ گزینه‌ها معلوم باشد بر اساس کرایه مقایسه می‌شود (مترو ۳٬۰۰۰ تومان)؛ هزینهٔ خودرو و تاکسی را نداریم.') : null,
      h('div', { class: 'fd-actions' },
        missing > 0 ? startBtn('کامل کردن تیپ', 'first') : null,
        startBtn('ویرایش پاسخ‌ها', 'first', missing > 0)),
      note('این کد فقط از جواب‌های خود شما ساخته می‌شود؛ از مرور، سفارش یا موقعیت چیزی حدس زده نمی‌شود.'),
      S.phase === 'user' ? h('div', { role: 'group', 'aria-label': 'ذخیرهٔ تیپ در حساب' }, h('p', { class: 'pf-label', text: 'ذخیرهٔ تیپ در حساب' }),
        h('div', { class: 'fd-row' }, chip('روشن', codeStored(), () => { if (!codeStored()) toggleCodeStorage(); }), chip('خاموش', !codeStored(), () => { if (codeStored()) toggleCodeStorage(); })),
        note('روشن: فقط همین کد شش‌حرفی روی سرور می‌ماند، نه خود جواب‌ها. خاموش: از سرور پاک می‌شود.')) : null);
  }

  function savedCard() {
    const items = store?.savedChoices?.() ?? [];
    return card('pf-saved', 'ذخیره‌های من',
      note('فقط مواردی که خودتان با دکمهٔ ذخیره انتخاب کرده‌اید، روی همین دستگاه نگه داشته می‌شوند. ذخیرهٔ خودکار تاریخچه وجود ندارد.'),
      items.length ? h('div', { class: 'fd-results' }, items.map(item => h('div', { class: 'cm-card about-card' },
        h('p', { class: 'pf-label', text: item.title }),
        h('p', { class: 'fd-note', text: item.kind === 'food' ? 'فروشگاه در جورین‌فود' : 'کالا در «جورین‌کالا»' }),
        h('div', { class: 'fd-actions' },
          h('button', { type:'button', class:['cm-btn','cm-btn--ghost','cm-btn--sm'],
            onClick:()=>actions.go(item.kind === 'food' ? 'food' : 'shop', { q:item.title, ...(item.vertical ? {vertical:item.vertical} : {}) }) }, 'پیدا کردن'),
          h('button', { type:'button', class:['cm-btn','cm-btn--ghost','cm-btn--sm'],
            onClick:()=>{store.removeSavedChoice?.(item.kind,item.id);draw();} }, 'حذف'))))) :
        note('هنوز فروشگاه یا کالایی ذخیره نکرده‌اید. در جورین‌فود و «جورین‌کالا» می‌توانید یک مورد را ذخیره کنید.'),
      items.length ? h('button', {type:'button',class:['cm-btn','cm-btn--ghost','cm-btn--sm'],
        onClick:()=>{store.clearSavedChoices?.();draw();}}, 'پاک کردن تمام ذخیره‌ها') : null);
  }

  function privacyCard() {
    const on = store.suggestLocation();
    return card('pf-priv', 'حریم خصوصی و داده',
      h('div', { role: 'group', 'aria-label': 'پیشنهاد بر اساس موقعیت' }, h('p', { class: 'pf-label', text: 'پیشنهاد صفحهٔ اول بر اساس موقعیت من' }),
        h('div', { class: 'fd-row' }, chip('روشن', on, () => { store.setSuggestLocation(true); draw(); }), chip('خاموش', !on, () => { store.setSuggestLocation(false); draw(); })),
        note('خاموش است مگر خودتان روشن کنید. وقتی روشن باشد موقعیت فقط برای ساختن پیشنهاد همان لحظه به سرور می رود و ذخیره نمی شود.')),
      S.phase === 'user' ? h('div', { role: 'group', 'aria-label': 'همگام سازی' }, h('p', { class: 'pf-label', text: 'همگام سازی ترجیحات با حساب' }),
        h('div', { class: 'fd-row' }, chip('روشن', synced(), () => { if (!synced()) toggleSync(); }), chip('خاموش', !synced(), () => { if (synced()) toggleSync(); })),
        note('با خاموش کردن، نسخهٔ همگام شده از سرور پاک می شود و نسخهٔ این دستگاه می ماند.')) : null,
      h('div', { class: 'fd-actions' },
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { store.clearRecents(); store.setPrefs({}); store.clearSavedChoices?.(); store.clearMealPlan?.(); store.clearDismissed?.(); S.message = 'ایستگاه های اخیر و ترجیحات این دستگاه پاک شد.'; draw(); refreshCode().then(draw); } }, 'پاک کردن اخیرها، ترجیحات، انتخاب‌ها و برنامهٔ غذا'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: async () => {
          if (!globalThis.confirm('نشانی‌ها، برنامه‌ها، تاریخچهٔ اعتبار، اتصال سرویس‌ها، تنظیمات و ذخیره‌های محلی پاک و صفحه بازخوانی می‌شود. حساب جورین، اطلاعات همگام‌شده و یادآورها باقی می‌مانند. سفر جاری لغو نمی‌شود. ادامه می‌دهید؟')) return;
          if (!store.clearLocalProfile()) globalThis.alert('پاک‌سازی کامل نشد. داده‌های سایت را از تنظیمات مرورگر بررسی کنید.');
          await store.flushSessions?.();
          globalThis.location.reload();
        } }, 'پاک کردن پروفایل محلی و قطع اتصال سرویس‌ها'),
        S.phase === 'user' ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], disabled: S.busy ? 'true' : null, onClick: exportData }, 'دریافت داده های حساب') : null,
        S.phase === 'user' ? h('button', { type: 'button', class: ['cm-btn', S.confirmDelete ? 'pf-danger' : 'cm-btn--ghost'], disabled: S.busy ? 'true' : null, onClick: deleteAccount }, S.confirmDelete ? 'برای حذف دوباره لمس کنید' : 'حذف حساب') : null),
      S.exportText ? h('pre', { class: 'pf-export', tabindex: '0', 'aria-label': 'داده های حساب' }, S.exportText) : null,
      h('button', { type: 'button', class: 'discovery-note', onClick: () => actions.go('about') },
        h('span', { class: 'discovery-note__icon' }, icon('checkmark_shield')),
        h('span', {}, h('strong', { text: 'درباره، منبع داده و حریم خصوصی' }), h('span', { text: 'هر عدد با منشأش؛ چه چیزی کجا می رود.' })), icon('chevron_left')));
  }

  // Saved addresses and the weekly routine have their own page; here a summary and the door to it.
  function placesCard() {
    if (typeof store?.places !== 'function') return null;
    const places = store.places(), r = store.routine();
    const summary = places.length ? `${fa(places.length)} آدرس: ${places.map(p => p.title).join('، ')}` : 'هنوز آدرسی ذخیره نشده است (مثل خانه یا محل کار).';
    return card('pf-places', 'آدرس‌ها و برنامهٔ هفتگی',
      note(summary),
      note(r.blocks.length ? `برنامهٔ هفتگی: ${fa(r.blocks.length)} ردیف${r.ask ? '؛ پرسش روزانهٔ غذا روشن است.' : '.'}` : 'با برنامهٔ هفتگی، جورین سر وقت می‌پرسد غذا همراه دارید یا نه.'),
      h('button', { type: 'button', class: 'cm-btn', onClick: () => actions.go('places') }, places.length ? 'مدیریت آدرس‌ها و برنامه' : 'افزودن آدرس'));
  }

  function reminderCard() {
    if (!reminders?.hasReminder()) return null;
    const status = reminders.status();
    return card('pf-reminder', 'یادآوری مترو', note(status === 'pending' ? 'ثبت یادآوری هنوز تأیید نشده است؛ می‌توانید آن را لغو کنید.' : status === 'cancelling' ? 'لغو هنوز تأیید نشده است؛ دوباره تلاش کنید.' : 'لغو یادآوری این دستگاه.'),
      h('button', {type:'button', class:'cm-btn', disabled:S.busy ? 'true' : null, onClick: async () => {
        if (S.busy) return; S.busy = true; draw();
        try { await reminders.remove(); S.message = 'یادآوری لغو شد.'; }
        catch { S.message = 'لغو انجام نشد؛ اتصال را بررسی و دوباره تلاش کنید.'; }
        S.busy = false; draw();
      }}, 'لغو یادآوری'));
  }

  // The Snapp and Snapp Pay cards are never taken out of the page: removing a card, even to put it straight back, takes the
  // focus from its code field and closes the phone keyboard. Only the parts around them are rebuilt.
  const top = h('div', { class: 'pf-slot' }), typeSlot = h('div', { class: 'pf-slot' }), rest = h('div', { class: 'pf-slot' });
  const financial = h('div', { class: 'pf-slot' });
  body.append(...[top, phoneCard?.el, financial, typeSlot, snappCard?.el, tapsiCard?.el, snappPayCard?.el, rest].filter(Boolean));
  function shortcuts() {
    const jump = (label, id) => button(label, () => {
      const target = el.querySelector('#' + id);
      target?.setAttribute('tabindex', '-1');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    });
    return h('nav', { class: 'fd-actions pf-shortcuts', 'aria-label': 'دسترسی سریع پروفایل' },
      jump('حساب و امنیت', 'pf-acc'), jump('کیف پول', S.session?.billing ? 'pf-sandbox' : 'pf-wallet'),
      jump('اشتراک', S.session?.billing?.ends && S.session.trial?.status !== 'trialing' ? 'pf-sandbox' : 'pf-access'),
      typeof store?.places === 'function' && jump('آدرس‌ها', 'pf-places'), jump('حریم خصوصی', 'pf-priv'));
  }
  function draw() {
    if (awaitingPhone && awaitingPhone !== S.session?.person?.phone) { awaitingPhone = null; codeField.clear(); }
    top.replaceChildren(...[shortcuts(), S.message ? h('p', { class: 'tp-status', role: 'status', text: S.message }) : null, accountCard()].filter(Boolean));
    financial.replaceChildren(...[accessCard(), sandbox(),
      card('pf-wallet', 'اعتبار و کیف پول',
        note('اعتبار اسنپ‌پی را از حساب خودتان ببینید. شارژ و برداشت کیف پول جورین هنوز فعال نیست.'),
        h('button', { type: 'button', class: 'cm-btn cm-btn--ghost', text: 'مشاهدهٔ اعتبار اسنپ‌پی', onClick: () => actions.go('shop', { credit: true }) }))].filter(Boolean));
    // The sign-in card shows only to a guest; the type card follows it and is the door to the wizard.
    if (phoneCard) { if (S.phase === 'guest') phoneCard.el.removeAttribute('hidden'); else phoneCard.el.setAttribute('hidden', ''); }
    typeSlot.replaceChildren(...[codeCard()].filter(Boolean));
    rest.replaceChildren(...[placesCard(), reminderCard(), savedCard(), privacyCard()].filter(Boolean));
  }
  el.append(h('header', { class: 'view__head' }, h('p', { class: 'eyebrow', text: 'PROFILE' }), h('h1', { class: 'view__title', text: 'پروفایل' }), h('p', { class: 'view__sub', text: 'ترجیحات و حساب شما؛ همه چیز اختیاری است.' })), body);
  draw();
  return { el, applyViewToken, viewToken: () => (S.wizard ? 'wizard' : null), onHide() { sessions = null; if (phoneCard?.stage === 'reset') phoneCard.reset(); codeField.clear(); }, onShow() { S.message = ''; S.confirmDelete = false; draw(); refresh(); } };
}
