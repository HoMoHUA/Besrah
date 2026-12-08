// «گوشی شما» on the settings page: where Besrah runs (the Android app, Telegram or a browser), which phone it is, and the
// state of everything a trip relies on (notifications, battery limits, running in the background, location, back
// gesture), each with the one tap that fixes it. Huawei / Honor phones (EMUI, HarmonyOS 2-4) close background apps
// hard, so they get their own step-by-step paths. The Android app (bridge 9) reads the real state; Telegram and a
// browser can read only some of it, and the rest is said plainly as a guide.
import { h } from './dom.js';

const HUAWEI = /huawei|honor|hihonor/i;
export function nativeBridge(w = globalThis.window) {
  const b = w?.BesrahNative;
  try { return b && typeof b.version === 'function' && b.version() >= 9 ? b : null; } catch { return null; }
}

/** Where the page runs and which phone, from the app's own answer when there is one, else from the browser's user agent. */
export function environment({ w = globalThis.window, nav = globalThis.navigator } = {}) {
  const bridge = nativeBridge(w);
  let info = null;
  if (bridge) { try { info = JSON.parse(bridge.deviceInfo()); } catch { info = null; } }
  const ua = String(nav?.userAgent ?? '');
  const where = bridge ? 'app' : w?.Telegram?.WebApp?.initData ? 'telegram' : w?.matchMedia?.('(display-mode: standalone)')?.matches ? 'pwa' : 'browser';
  const huawei = info ? HUAWEI.test(`${info.maker} ${info.brand}`) : /HarmonyOS|HUAWEI|HONOR|HMSCore|HuaweiBrowser/i.test(ua);
  const harmony = info ? Boolean(info.harmony) : /HarmonyOS/i.test(ua);
  const xiaomi = info ? /xiaomi|redmi|poco/i.test(`${info.maker} ${info.brand}`) : /Xiaomi|Redmi|POCO|MIUI/i.test(ua);
  const samsung = info ? /samsung/i.test(info.maker) : /SM-[A-Z0-9]+|Samsung/i.test(ua);
  const android = Boolean(info) || /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const model = info?.model || (/;\s*([^;)]+?)\s+Build\//.exec(ua)?.[1] ?? '');
  const system = harmony ? `HarmonyOS${info?.harmonyVersion ? ` ${info.harmonyVersion}` : ''}` : info?.emui ? `EMUI ${String(info.emui).replace(/^EmotionUI_/i, '')}` : android ? `Android${info?.android ? ` ${info.android}` : ''}` : ios ? 'iOS' : '';
  return { where, info, bridge, huawei, harmony, xiaomi, samsung, android, ios, model, system };
}

const WHERE = { app: 'اپ اندروید بسراه', telegram: 'مینی‌اپ تلگرام', pwa: 'برنامهٔ نصب‌شده از مرورگر', browser: 'مرورگر' };
const BRAND = env => (env.huawei ? (/honor/i.test(`${env.info?.maker ?? ''} ${env.info?.brand ?? ''}`) ? 'آنر' : 'هوآوی') : env.xiaomi ? 'شیائومی' : env.samsung ? 'سامسونگ' : env.ios ? 'آیفون' : env.android ? 'اندروید' : 'رایانه');

/** The paths on the phone itself, by maker. Names differ a little between versions; the order of the steps does not. */
export function guides(env) {
  const host = env.where === 'telegram' ? 'تلگرام' : env.where === 'app' ? 'بسراه' : 'مرورگر (Chrome یا Huawei Browser)';
  if (env.huawei) return {
    notifications: [`تنظیمات ← اعلان‌ها و نوار وضعیت ← ${host}`, '«اجازهٔ اعلان‌ها» روشن، و در همان صفحه «بنرها» و «صفحهٔ قفل» هم روشن', env.harmony ? 'در HarmonyOS 4: «اعلان زنده (Live view)» را هم روشن کنید تا کپسول سفر در نوار وضعیت بیاید.' : null],
    launch: [`تنظیمات ← باتری ← راه‌اندازی برنامه (App launch) ← ${host}`, '«مدیریت خودکار» را خاموش کنید؛ در پنجره‌ای که باز می‌شود هر سه را روشن بگذارید: «راه‌اندازی خودکار»، «راه‌اندازی ثانویه» و «اجرا در پس‌زمینه»', 'نسخه‌های قدیمی‌تر: «مدیر گوشی» ← «راه‌اندازی برنامه» یا «برنامه‌های محافظت‌شده»'],
    battery: [`تنظیمات ← برنامه‌ها ← برنامه‌ها ← ${host} ← باتری`, '«اعلان مصرف زیاد انرژی» را خاموش کنید', 'تنظیمات ← باتری ← «حالت صرفه‌جویی انرژی» در سفر خاموش باشد؛ این حالت موقعیت و اعلان‌ها را کند می‌کند'],
    lock: ['صفحهٔ برنامه‌های اخیر را باز کنید (از پایین صفحه به بالا بکشید و نگه دارید)', `کارت ${host} را یک بار به پایین بکشید تا قفل 🔒 روی آن بیاید؛ «پاک کردن همه» دیگر آن را نمی‌بندد`],
    location: [`تنظیمات ← برنامه‌ها ← برنامه‌ها ← ${host} ← مجوزها ← موقعیت مکانی`, '«فقط هنگام استفاده» و «موقعیت دقیق» را انتخاب کنید', 'تنظیمات ← موقعیت مکانی: «دقت بالا» یا «بهبود دقت» روشن'],
    gestures: ['تنظیمات ← سیستم و به‌روزرسانی‌ها ← هدایت سیستم ← حرکات', 'برگشت: از لبهٔ چپ یا راست صفحه به داخل بکشید. در بسراه هر برگشت یک مرحله عقب می‌رود (مسیر ← مقصد ← مبدأ) و از صفحهٔ اول، برنامه به پس‌زمینه می‌رود و بسته نمی‌شود.', 'روی نقشه، کشیدن را کمی دورتر از لبهٔ صفحه شروع کنید تا گوشی آن را «برگشت» حساب نکند.'],
  };
  if (env.xiaomi) return {
    notifications: [`تنظیمات ← اعلان‌ها و مرکز کنترل ← اعلان‌های برنامه ← ${host}`, '«نمایش اعلان‌ها»، «اعلان شناور» و «صفحهٔ قفل» روشن'],
    launch: [`تنظیمات ← برنامه‌ها ← مدیریت برنامه‌ها ← ${host}`, '«شروع خودکار» روشن'],
    battery: [`در همان صفحه ← صرفه‌جویی باتری ← «بدون محدودیت»`],
    lock: ['در برنامه‌های اخیر کارت را نگه دارید و قفل را بزنید'],
    location: [`${host} ← مجوزها ← موقعیت مکانی ← «فقط هنگام استفاده»`],
    gestures: ['تنظیمات ← صفحهٔ اصلی ← سیستم پیمایش ← حرکات تمام‌صفحه', 'برگشت در بسراه یک مرحله عقب می‌رود و از صفحهٔ اول برنامه را به پس‌زمینه می‌برد.'],
  };
  if (env.samsung) return {
    notifications: [`تنظیمات ← اعلان‌ها ← اعلان‌های برنامه ← ${host}`],
    launch: [`تنظیمات ← مراقبت از باتری و دستگاه ← باتری ← محدودیت‌های مصرف در پس‌زمینه`, `${host} را از «برنامه‌های در خواب عمیق» بیرون بیاورید و به «برنامه‌هایی که هرگز نمی‌خوابند» اضافه کنید`],
    battery: [`تنظیمات ← برنامه‌ها ← ${host} ← باتری ← «بدون محدودیت»`],
    lock: ['در برنامه‌های اخیر روی نشان برنامه بزنید ← «باز نگه داشتن»'],
    location: [`${host} ← مجوزها ← موقعیت مکانی ← «فقط هنگام استفاده» و «موقعیت دقیق»`],
    gestures: ['تنظیمات ← نمایشگر ← نوار پیمایش ← حرکات کشیدن', 'برگشت در بسراه یک مرحله عقب می‌رود.'],
  };
  if (env.ios) return {
    notifications: ['تنظیمات ← اعلان‌ها ← ' + host],
    location: [`تنظیمات ← حریم خصوصی و امنیت ← خدمات موقعیت مکانی ← ${host} ← «هنگام استفاده» و «موقعیت دقیق»`],
    gestures: ['برگشت: از لبهٔ چپ صفحه به راست بکشید؛ در بسراه یک مرحله عقب می‌رود.'],
  };
  return {
    notifications: [`تنظیمات ← برنامه‌ها ← ${host} ← اعلان‌ها ← روشن`],
    battery: [`تنظیمات ← برنامه‌ها ← ${host} ← باتری ← «بدون محدودیت»`],
    location: [`تنظیمات ← برنامه‌ها ← ${host} ← مجوزها ← موقعیت مکانی ← «فقط هنگام استفاده»`],
    gestures: ['برگشت در بسراه یک مرحله عقب می‌رود (مسیر ← مقصد ← مبدأ) و فقط از صفحهٔ اول بیرون می‌رود.'],
  };
}

async function browserPermission(name, nav) {
  try { return (await nav?.permissions?.query?.({ name }))?.state ?? 'unknown'; } catch { return 'unknown'; }
}

/** Each check: { id, title, state: ok | warn | todo | info, note, action?: { label, run }, steps } */
export async function checks(env, { store, nav = globalThis.navigator, w = globalThis.window } = {}) {
  const g = guides(env), info = env.info, open = which => () => env.bridge?.openSystem?.(which);
  const out = [];
  // Notifications
  if (env.where === 'app' && info) out.push({ id: 'notifications', title: 'اعلان‌ها', state: info.notifications ? 'ok' : 'todo',
    note: info.notifications ? 'روشن است؛ اعلان «سفر در جریان» و یادآوری‌ها می‌رسند.' : 'خاموش است؛ بدون آن اعلان سفر و یادآوری نمی‌آید.',
    action: info.notifications ? { label: 'تنظیمات اعلان', run: open('notifications') } : { label: 'روشن کردن', run: () => env.bridge.askNotifications() }, steps: g.notifications });
  else if (env.where === 'telegram') out.push({ id: 'notifications', title: 'اعلان‌ها', state: 'info',
    note: 'پیام‌های بسراه از تلگرام می‌آیند؛ اعلان‌های خود تلگرام باید روشن باشد.', steps: g.notifications });
  else {
    const p = typeof w?.Notification === 'function' ? w.Notification.permission : 'unsupported';
    out.push({ id: 'notifications', title: 'اعلان‌ها', state: p === 'granted' ? 'ok' : p === 'denied' ? 'todo' : 'info',
      note: p === 'granted' ? 'مرورگر اجازهٔ اعلان داده است.' : p === 'denied' ? 'مرورگر اعلان را رد کرده؛ از تنظیمات سایت در مرورگر اجازه دهید.' : p === 'unsupported' ? 'این مرورگر اعلان ندارد.' : 'هنوز اجازه داده نشده؛ با اولین یادآوری مترو پرسیده می‌شود.',
      action: p === 'default' ? { label: 'اجازه دادن', run: () => w.Notification.requestPermission().catch(() => null) } : null,
      steps: [...(g.notifications ?? []), env.huawei && !env.harmony ? 'گوشی‌های هوآوی بدون سرویس‌های گوگل اعلان وب (Web Push) را دریافت نمی‌کنند؛ اپ اندروید بسراه این مشکل را ندارد.' : null] });
  }
  // Battery and background
  if (env.android) {
    if (env.where === 'app' && info) out.push({ id: 'battery', title: 'بهینه‌سازی باتری', state: info.battery ? 'ok' : 'todo',
      note: info.battery ? 'بسراه بدون محدودیت باتری اجرا می‌شود.' : 'گوشی بسراه را در پس‌زمینه محدود می‌کند؛ پیگیری سفر و اعلان زنده ممکن است قطع شود.',
      action: info.battery ? null : { label: 'بدون محدودیت کن', run: open('battery') }, steps: g.battery });
    else out.push({ id: 'battery', title: 'بهینه‌سازی باتری', state: 'info', note: `برای ${env.where === 'telegram' ? 'تلگرام' : 'مرورگر'} محدودیت باتری را بردارید تا هنگام سفر بسته نشود.`, steps: g.battery });
    if (env.huawei || env.xiaomi || env.samsung) {
      const done = store?.setting?.('launchDone') === true;
      out.push({ id: 'launch', title: 'اجرا در پس‌زمینه', state: done ? 'ok' : 'todo',
        note: done ? 'گفتید «مدیریت دستی» را تنظیم کرده‌اید.' : `${BRAND(env)} برنامه‌های پس‌زمینه را خودش می‌بندد؛ این تنظیم مهم‌ترین قدم است.`,
        action: env.where === 'app' && info?.launchScreen ? { label: 'باز کردن «راه‌اندازی برنامه»', run: open('launch') } : null,
        confirm: done ? null : { label: 'انجام دادم', run: () => store?.setSetting?.('launchDone', true) }, steps: g.launch });
      out.push({ id: 'lock', title: 'قفل در برنامه‌های اخیر', state: 'info', note: 'با قفل کردن، «پاک کردن همه» بسراه را نمی‌بندد.', steps: g.lock });
    }
  }
  // Location
  if (env.where === 'app' && info) out.push({ id: 'location', title: 'موقعیت مکانی', state: info.location && info.locationOn ? 'ok' : 'todo',
    note: !info.locationOn ? 'موقعیت گوشی خاموش است.' : info.location ? 'اجازه داده شده است.' : 'هنوز اجازه داده نشده؛ با اولین «موقعیت من» پرسیده می‌شود.',
    action: !info.locationOn ? { label: 'روشن کردن موقعیت', run: open('location') } : info.location ? null : { label: 'تنظیمات برنامه', run: open('app') }, steps: g.location });
  else {
    const s = await browserPermission('geolocation', nav);
    out.push({ id: 'location', title: 'موقعیت مکانی', state: s === 'granted' ? 'ok' : s === 'denied' ? 'todo' : 'info',
      note: s === 'granted' ? 'اجازه داده شده است.' : s === 'denied' ? 'رد شده؛ از تنظیمات دسترسی‌ها اجازه دهید.' : 'با اولین «موقعیت من» پرسیده می‌شود.', steps: g.location });
  }
  // Back gesture
  const nav3 = info?.navigation;
  out.push({ id: 'gestures', title: 'حرکت‌ها و دکمهٔ برگشت', state: 'info',
    note: nav3 === 2 ? 'گوشی روی «حرکات» است.' : nav3 === 0 ? 'گوشی روی «سه دکمه» است.' : nav3 === 1 ? 'گوشی روی «دو دکمه» است.' : 'برگشت گوشی، برگشت تلگرام و برگشت مرورگر در بسراه یک کار می‌کنند.',
    action: env.where === 'app' && info ? { label: 'تنظیمات حرکت‌ها', run: open('navigation') } : null, steps: g.gestures });
  return out;
}

const STATE = { ok: ['درست', 'is-ok'], todo: ['نیاز به تنظیم', 'is-todo'], warn: ['توجه', 'is-warn'], info: ['راهنما', 'is-info'] };

/** The card itself. It re-reads the phone's state when the person comes back from a system screen. */
export function createDeviceCare({ store, w = globalThis.window, nav = globalThis.navigator } = {}) {
  const el = h('section', { class: 'cm-card about-card care', 'aria-labelledby': 'care-title' });
  let open = null, busy = false;
  async function draw() {
    if (busy) return; busy = true;
    try {
      const env = environment({ w, nav });
      const list = await checks(env, { store, nav, w });
      const todo = list.filter(c => c.state === 'todo').length;
      el.replaceChildren(...[
        h('header', { class: 'care__head' },
          h('div', null, h('h2', { id: 'care-title', class: 'about-card__title', text: 'گوشی شما' }),
            h('p', { class: 'care__device', text: [BRAND(env), env.model, env.system].filter(Boolean).join(' · ') }), h('p', { class: 'care__device', text: `اجرا در ${WHERE[env.where]}` })),
          h('span', { class: ['care__score', todo ? 'is-todo' : 'is-ok'], text: todo ? `${todo.toLocaleString('fa-IR')} مورد مانده` : 'همه‌چیز آماده است' })),
        env.huawei && env.where !== 'app' && env.android ? h('p', { class: 'fd-note care__tip', text: 'روی گوشی هوآوی، اپ اندروید بسراه اعلان سفر، کپسول نوار وضعیت و تنظیم باتری را خودش انجام می‌دهد.' }) : null,
        h('ul', { class: 'care__list' }, list.map(c => {
          const [label, cls] = STATE[c.state];
          const expanded = open === c.id;
          const steps = (c.steps ?? []).filter(Boolean);
          return h('li', { class: ['care__item', cls] },
            h('button', { type: 'button', class: 'care__row', 'aria-expanded': String(expanded), onClick: () => { open = expanded ? null : c.id; draw(); } },
              h('span', { class: 'care__dot', 'aria-hidden': 'true' }),
              h('span', { class: 'care__text' }, h('b', { text: c.title }), h('small', { text: c.note })),
              h('span', { class: 'care__state', text: label })),
            expanded ? h('div', { class: 'care__more' },
              steps.length ? h('ol', { class: 'care__steps' }, steps.map(t => h('li', { text: t }))) : null,
              c.action || c.confirm ? h('div', { class: 'care__actions' },
                c.action ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--sm'], onClick: async () => { await c.action.run(); setTimeout(draw, 800); } }, c.action.label) : null,
                c.confirm ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: () => { c.confirm.run(); draw(); } }, c.confirm.label) : null) : null) : null);
        }))].filter(Boolean));
    } finally { busy = false; }
  }
  const again = () => draw();
  w?.addEventListener?.('besrah:native-resume', again);
  w?.document?.addEventListener?.('visibilitychange', () => { if (!w.document.hidden) draw(); });
  draw();
  return { el, refresh: draw };
}
