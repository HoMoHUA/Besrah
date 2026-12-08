import { h, icon } from '../ui/dom.js';
import { createDeviceCare, nativeBridge } from '../ui/device-care.js';
import { hapticsOn, hm7, init, setHaptics, setSound, soundOn } from '../ui/hm7.js';
function switchRow({ title, hint, on, iconOn, iconOff, onChange }) {
  const row = h('div', { class: ['sw-wrap', on && 'on'] },
    h('div', { class: 'sw-track' }, h('div', { class: 'sw-knob' }, h('div', { class: 'sw-ico' }, icon(iconOff, 'off-s'), icon(iconOn, 'on-s')))),
    h('div', { class: 'sw-text' }, h('div', { class: 'sw-label', text: title }), h('div', { class: 'sw-note', text: hint })));
  row.setAttribute('aria-label', title);
  row.addEventListener('change', event => onChange(Boolean(event.detail?.on)));
  return row;
}

// Shown only inside the Besrah Android app (window.BesrahNative). Lets the user post one test live notification so the
// phone lists Besrah under its notification / Live view settings, then open those settings to allow it.
export function liveNotificationCard(bridge = globalThis.window?.BesrahNative) {
  if (!bridge || typeof bridge.testLiveNotification !== 'function') return null;
  const status = h('p', { class: 'fd-note', role: 'status' });
  const live = () => { try { return bridge.liveNotifications?.() === true; } catch { return false; } };
  const draw = msg => { status.textContent = msg ?? (live() ? 'اعلان زنده (کپسول) برای بِسراه روشن است.' : 'هنوز معلوم نیست گوشی کپسول را برای بِسراه نشان می‌دهد؛ یک اعلان آزمایشی بفرستید.'); };
  draw();
  return h('section', { class: 'cm-card about-card', 'aria-labelledby': 'live-title' },
    h('h2', { id: 'live-title', class: 'about-card__title', text: 'اعلان زنده (سفر در جریان)' }),
    h('p', { class: 'fd-note', text: 'یک اعلان آزمایشی دودقیقه‌ای با زمان‌شمار می‌فرستد تا بِسراه در تنظیمات اعلان و «Live view» گوشی دیده شود و بتوانید آن را روشن کنید.' }),
    h('div', { class: 'fd-actions' },
      h('button', { type: 'button', class: 'cm-btn', onClick: () => { let ok = false; try { ok = bridge.testLiveNotification() === true; } catch { ok = false; } draw(ok ? 'اعلان آزمایشی فرستاده شد؛ نوار وضعیت و پنل اعلان را نگاه کنید.' : 'اعلان فرستاده نشد؛ اجازهٔ اعلان را بدهید و دوباره امتحان کنید.'); } }, 'ارسال اعلان آزمایشی'),
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost'], onClick: () => { try { bridge.openNotificationSettings?.(); } catch { /* not available */ } } }, 'تنظیمات اعلان')),
    status);
}

const fa = n => Number(n).toLocaleString('fa-IR');
const sinceText = ms => { const d = Number.isFinite(ms) ? new Date(ms) : null; return d ? d.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran', day: 'numeric', month: 'long' }) : ''; };

export function createSettingsView({ store, actions }) {
  const root = h('div', { class: 'view view--settings' });
  const card = (id, title, ...kids) => h('section', { class: 'cm-card about-card set-card', 'aria-labelledby': id }, h('h2', { id, class: 'about-card__title', text: title }), ...kids);
  const label = (text, hint) => h('div', { class: 'set-label' }, h('b', { text }), hint ? h('small', { text: hint }) : null);
  // A row of choices for one setting; redrawn in place when one is tapped.
  function choices(key, title, hint, options, after) {
    const row = h('div', { class: 'fd-scroll set-choices', role: 'radiogroup', 'aria-label': title });
    const draw = () => row.replaceChildren(...options.map(([value, text]) => h('button', { type: 'button', role: 'radio', class: ['cm-chip', 'fd-chip'], 'aria-checked': String(store.setting(key) === value), 'aria-pressed': String(store.setting(key) === value),
      onClick: () => { store.setSetting(key, value); draw(); after?.(value); } }, text)));
    draw();
    return h('div', { class: 'set-group' }, label(title, hint), row);
  }
  const toggle = (key, title, hint, after) => switchRow({ title, hint, on: store.setting(key), iconOn: 'checkmark', iconOff: 'xmark', onChange: on => { store.setSetting(key, on); after?.(on); } });

  const themeItems = [['auto', 'خودکار'], ['light', 'روشن'], ['dark', 'تیره']].map(([id, text]) =>
    h('button', { class: ['tb-it', store.themePref() === id && 'on'], type: 'button', role: 'tab', 'aria-selected': String(store.themePref() === id), dataset: { pref: id }, onClick: () => actions.setTheme(id) }, h('span', { text })));
  const themeTabs = h('div', { class: 'cm-tabs tb-wrap about__theme', role: 'tablist', 'aria-label': 'پوسته' }, h('div', { class: 'tb-ind' }), themeItems);

  const sound = switchRow({ title: 'صدای رابط', hint: 'صدای کوتاه برای لمس ها؛ پیش فرض خاموش است.', on: soundOn(), iconOn: 'speaker_wave_2_fill', iconOff: 'speaker_slash_fill',
    onChange: on => { setSound(on); if (on) hm7()?.cue('toast'); } });
  const haptic = switchRow({ title: 'لرزش', hint: 'بازخورد لرزشی برای لمس ها؛ پیش فرض خاموش و روی همهٔ دستگاه ها پشتیبانی نمی شود.', on: hapticsOn(), iconOn: 'a_4d_vibration', iconOff: 'a_4d_vibration',
    onChange: on => { setHaptics(on); if (on) hm7()?.cue('success'); } });

  const care = createDeviceCare({ store });
  const bridge = nativeBridge();

  // Linked accounts: what is linked on this phone, since when, and «جدا کردن» (two taps; only this phone forgets it).
  const accounts = h('div', { class: 'set-accounts' });
  let confirming = null;
  function drawAccounts() {
    const rows = [
      ['snapp', 'اسنپ', store.snappLink?.(), () => store.setSnappSession(null), 'قیمت لحظه‌ای و درخواست سفر اسنپ'],
      ['tapsi', 'تپسی', store.tapsiLink?.(), () => store.setTapsiSession(null), 'قیمت و درخواست سفر تپسی'],
      ['snapppay', 'اسنپ‌پی', store.snappPayLink?.(), () => store.setSnappPaySession(null), 'اعتبار، جست‌وجوی خرید و فروشگاه‌های حضوری'],
    ];
    accounts.replaceChildren(...rows.map(([id, name, link, forget, what]) => h('div', { class: ['set-acc', link && 'is-on'] },
      h('span', { class: 'set-acc__dot', 'aria-hidden': 'true' }),
      h('div', { class: 'set-acc__text' }, h('b', { text: name }),
        h('small', { text: link ? `وصل با شمارهٔ …${String(link.phoneHint).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d])}${link.since ? ` از ${sinceText(link.since)}` : ''}` : `وصل نیست — ${what}` })),
      link ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--sm', confirming === id ? 'pf-danger' : 'cm-btn--ghost'], onClick: () => {
        if (confirming !== id) { confirming = id; drawAccounts(); return; }
        confirming = null; forget(); drawAccounts();
      } }, confirming === id ? 'بله، جدا کن' : 'جدا کردن')
        : h('button', { type: 'button', class: ['cm-btn', 'cm-btn--sm'], onClick: () => actions.go?.(id === 'snapppay' ? 'shop' : 'profile') }, 'وصل کردن'))));
  }
  drawAccounts();
  store.subscribe?.(key => { if (['snapp', 'tapsi', 'snappPay'].includes(key)) drawAccounts(); });

  // Data: what is kept on this phone, and two ways to make it lighter.
  const dataNote = h('p', { class: 'fd-note', role: 'status' });
  async function clearCaches() {
    let n = 0;
    try { const keys = await globalThis.caches?.keys?.() ?? []; for (const k of keys) if (await caches.delete(k)) n++; } catch { /* nothing to clear */ }
    dataNote.textContent = n ? `حافظهٔ موقت پاک شد (${fa(n)} بخش). صفحه دوباره بارگیری می‌شود…` : 'حافظهٔ موقتی برای پاک کردن نبود.';
    if (n) setTimeout(() => globalThis.location?.reload?.(), 900);
  }

  const motionApply = () => actions.applyMotion?.();
  root.append(...[
    h('header', { class: 'view__head' }, h('h1', { class: 'view__title', text: 'تنظیمات' }), h('p', { class: 'view__sub', text: 'بِسراه، به سلیقه شما.' })),
    care.el,
    card('theme-title', 'ظاهر', themeTabs,
      choices('motion', 'حرکت و انیمیشن', 'رادار جست‌وجوی راننده، باز شدن کارت‌ها و جابه‌جایی نقشه', [['auto', 'مثل تنظیم گوشی'], ['reduce', 'همیشه آرام']], motionApply)),
    card('map-title', 'نقشه',
      toggle('mapLocate', 'شروع از موقعیت من', 'نقشهٔ مسیر با باز شدن روی موقعیت فعلی شما می‌رود؛ خاموش: موقعیت فقط با زدن دکمهٔ «موقعیت من» خوانده می‌شود.'),
      toggle('mapCars', 'ماشین‌های اطراف', 'ماشین‌های آزاد اسنپ و تپسی کنار مبدأ روی نقشه.'),
      toggle('mapTransit', 'مترو و اتوبوس روی نقشه', 'ایستگاه‌های مترو و ایستگاه‌های اتوبوس، وقتی نقشه نزدیک است.')),
    card('ride-title', 'سفر با تاکسی اینترنتی',
      choices('rideFirst', 'انتخاب اول در فهرست', 'فهرست همیشه ارزان‌ترین را اول نشان می‌دهد؛ این فقط سرویس انتخاب‌شده را تعیین می‌کند.', [['cheapest', 'ارزان‌ترین'], ['snapp', 'اسنپ'], ['tapsi', 'تپسی']]),
      choices('rideBoost', 'پیشنهاد قیمت', 'اسلایدر «پیشنهاد قیمت» از کجا شروع شود.', [[0, 'قیمت پایه'], [1, 'یک پله بالاتر (راننده زودتر)']]),
      toggle('keepAwake', 'روشن ماندن صفحه در مسیریابی', 'وقتی «شروع مسیر» را می‌زنید، صفحه خاموش نمی‌شود؛ با پایان مسیر به حالت عادی برمی‌گردد.')),
    card('notify-title', 'اعلان‌ها',
      bridge ? toggle('liveTrip', 'اعلان «سفر در جریان»', 'زمان‌شمار رفتن و رسیدن در نوار اعلان و کپسول نوار وضعیت (HarmonyOS 4).') : h('p', { class: 'fd-note', text: 'اعلان «سفر در جریان» و کپسول نوار وضعیت فقط در اپ اندروید بسراه است.' }),
      h('div', { class: 'fd-actions' }, h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => actions.go?.('profile') }, 'یادآوری مترو در پروفایل'))),
    liveNotificationCard() ?? null,
    card('acc-title', 'حساب‌های متصل', h('p', { class: 'fd-note', text: 'نشست هر حساب فقط روی همین گوشی نگه داشته می‌شود؛ «جدا کردن» آن را از این گوشی پاک می‌کند.' }), accounts),
    card('feedback-title', 'بازخورد لمس', sound, haptic,
      bridge ? null : h('p', { class: 'fd-note', text: 'لرزش در مرورگر آیفون پشتیبانی نمی‌شود؛ در اپ اندروید و Chrome کار می‌کند.' })),
    card('data-title', 'داده و حافظه',
      toggle('dataSaver', 'کم‌مصرف', 'ماشین‌های اطراف هر ۳۰ ثانیه به‌روز می‌شوند، نه هر ۱۰ ثانیه.'),
      h('div', { class: 'fd-actions' },
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: clearCaches }, 'پاک کردن حافظهٔ موقت'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => { store.clearRecents?.(); dataNote.textContent = 'جست‌وجوهای اخیر پاک شد.'; } }, 'پاک کردن جست‌وجوهای اخیر'),
        h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => { store.resetSettings(); motionApply(); dataNote.textContent = 'تنظیمات به حالت اول برگشت؛ صفحه را دوباره باز کنید.'; } }, 'بازگرداندن تنظیمات')),
      dataNote,
      h('p', { class: 'fd-note set-version', text: `بسراه${bridge ? ` · اپ اندروید (پل ${fa(bridge.version())})` : ''}` }))].filter(Boolean));
  return { el: root, mount() { init(root); care.refresh(); }, onShow() { care.refresh(); drawAccounts(); }, syncTheme(pref) { themeItems.forEach(t => { const on = t.dataset.pref === pref; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); }); } };
}
