// Opening a vendor in the Snappfood or Tapsi Food APP, not in a browser: people are logged in to the apps, not to the
// websites. Android: an `intent:` link that names the app's package and carries the vendor's own https address, so the
// app's link handler opens the vendor page; when the app is not installed, Chrome follows the browser fallback to the
// website. Telegram's own WebView does not follow `intent:` links, so inside Telegram the link goes through Besrah's small
// «open» page in the real browser first (open/index.html), where the tap on «باز کردن در اپ» starts the intent.
// iPhone: the plain https address (both apps take their own links there).
export const APPS = Object.freeze({
  snappfood: { name: 'اسنپ‌فود', pkg: 'com.zoodfood.android', hosts: ['snappfood.ir', 'www.snappfood.ir', 'm.snappfood.ir'] },
  tapsifood: { name: 'تپسی‌فود', pkg: 'com.tapsi.tapsifood', hosts: ['tapsi.food', 'www.tapsi.food'] },
});

/** The provider's own https vendor address, or null when it is not one of the two providers' sites. */
export function vendorUrl(provider, url) {
  const app = APPS[provider];
  if (!app || typeof url !== 'string' || url.length > 600) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !app.hosts.includes(u.hostname)) return null;
  return u.href;
}

/** `intent:` link for Android: open the address in the provider's app, the website when the app is missing. */
export function androidIntent(provider, url) {
  const safe = vendorUrl(provider, url);
  if (!safe) return null;
  const u = new URL(safe);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=${APPS[provider].pkg};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(safe)};end`;
}

export const platformOf = ua => (/Android/i.test(ua ?? '') ? 'android' : /iPhone|iPad|iPod/i.test(ua ?? '') ? 'ios' : 'desktop');

/** Besrah's own «open in app» page for a vendor (used from inside Telegram). */
export const bouncePage = (provider, url, base = './') => `${base}open/?p=${encodeURIComponent(provider)}&u=${encodeURIComponent(url)}`;

/**
 * How to open a vendor from here. Returns { how, url }:
 * - 'telegram': open `url` (Besrah's page) in the real browser with Telegram.WebApp.openLink, which then starts the app;
 * - 'navigate': set location to `url` (an intent: link, or the https address that the app claims);
 * - 'tab': open the website in a new tab (desktop);
 * - null when the address is not a provider vendor address.
 */
export function openPlan(provider, url, { ua = '', inTelegram = false, origin = '' } = {}) {
  const safe = vendorUrl(provider, url);
  if (!safe) return null;
  const platform = platformOf(ua);
  if (platform === 'desktop') return { how: inTelegram ? 'telegram' : 'tab', url: safe };
  if (inTelegram) return { how: 'telegram', url: platform === 'android' ? new URL(bouncePage(provider, safe, './'), origin || 'https://besrah.arklyn.ir/app/').href : safe };
  return { how: 'navigate', url: platform === 'android' ? androidIntent(provider, safe) : safe };
}

/** Carry out openPlan in the page (kept apart so the plan itself is testable without a browser). */
export function openVendorApp(provider, url, win = globalThis.window) {
  const tg = win?.Telegram?.WebApp;
  const inTelegram = Boolean(tg?.initData);
  const plan = openPlan(provider, url, { ua: win?.navigator?.userAgent, inTelegram, origin: win?.location?.href });
  if (!plan) return false;
  if (plan.how === 'telegram') tg.openLink(plan.url, { try_instant_view: false });
  else if (plan.how === 'tab') win.open(plan.url, '_blank', 'noopener,noreferrer');
  else win.location.href = plan.url;
  return true;
}
