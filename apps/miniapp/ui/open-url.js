// Opening something outside Besrah: another app, a website or the phone's map apps.
//
// The Besrah Android app is a WebView: window.open() does nothing there and an `intent:` address is not understood by
// its link handler, so inside the app every hand-off goes through the native bridge (bridge 10: openUrl, openInApp,
// openWeb, openNavigation). An older app (bridge 9 or less) hands any address that is not Besrah's to Android when the
// page navigates to it, so there the page navigates. Telegram opens https addresses with its own openLink; a browser
// opens a new tab (https) or follows the address (geo:, intent:).

/** The Android app's bridge and its version, or null outside the app. */
export function nativeBridge(win = globalThis.window) {
  const n = win?.BesrahNative;
  if (!n || typeof n !== 'object' && typeof n !== 'function') return null;
  let version = 0;
  try { version = Number(n.version?.()) || 0; } catch { version = 0; }
  return { n, version };
}

export const platformOf = ua => (/Android/i.test(ua ?? '') ? 'android' : /iPhone|iPad|iPod/i.test(ua ?? '') ? 'ios' : 'desktop');

/** Opens an address outside Besrah; true when something was started (or handed to the system). */
export function openOutside(url, win = globalThis.window) {
  if (typeof url !== 'string' || !/^(https:|geo:|intent:)/.test(url)) return false;
  const app = nativeBridge(win);
  if (app) {
    if (app.version >= 10 && typeof app.n.openUrl === 'function') { try { if (app.n.openUrl(url)) return true; } catch { /* fall through */ } }
    if (url.startsWith('intent:')) return false;   // the shell before bridge 10 cannot start an intent: address
    win.location.href = url;
    return true;
  }
  // Telegram's script is on the page everywhere; its openLink opens the real browser in Telegram and a tab elsewhere.
  const tg = win?.Telegram?.WebApp;
  if (url.startsWith('https:') && typeof tg?.openLink === 'function') { tg.openLink(url, { try_instant_view: false }); return true; }
  if (tg?.initData && !url.startsWith('https:')) return false;   // Telegram itself opens only https
  // A browser: a website in a new tab (Besrah stays open in its own); an app address (geo:, intent:) is followed.
  if (url.startsWith('https:') && typeof win?.open === 'function') { win.open(url, '_blank', 'noopener,noreferrer'); return true; }
  win.location.href = url;
  return true;
}

const r6 = v => Math.round(v * 1e6) / 1e6;
const cleanName = name => String(name ?? '').replace(/[()\n\r<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
/** Android's address for «open this point in a map app»: every installed navigation app offers to take it. */
export const geoUrl = ({ lat, lon, name }) => `geo:${r6(lat)},${r6(lon)}?q=${encodeURIComponent(`${r6(lat)},${r6(lon)}${cleanName(name) ? `(${cleanName(name)})` : ''}`)}`;
/** Google Maps directions to the point (the Google Maps app takes this address when it is installed). */
export const googleMapsUrl = ({ lat, lon }) => `https://www.google.com/maps/dir/?api=1&destination=${r6(lat)},${r6(lon)}`;
/** Apple Maps directions (iPhone has no «open with» list; Maps is the phone's own). */
export const appleMapsUrl = ({ lat, lon, name }) => `https://maps.apple.com/?daddr=${r6(lat)},${r6(lon)}${cleanName(name) ? `&q=${encodeURIComponent(cleanName(name))}` : ''}`;

/**
 * Opens the point in the phone's navigation apps. Android: the system's «open with» list of every map app (Neshan, Balad,
 * Google Maps, Waze…); inside Telegram through Besrah's small open page in the real browser, since Telegram only opens
 * https. iPhone: Apple Maps. Desktop: Google Maps in a new tab.
 */
export function openInMapApps(point, win = globalThis.window, origin = win?.location?.href) {
  const app = nativeBridge(win);
  if (app?.version >= 10 && typeof app.n.openNavigation === 'function') {
    try { if (app.n.openNavigation(point.lat, point.lon, cleanName(point.name))) return true; } catch { /* fall through */ }
  }
  if (app) return openOutside(geoUrl(point), win);
  const platform = platformOf(win?.navigator?.userAgent);
  const tg = win?.Telegram?.WebApp;
  if (tg?.initData && typeof tg.openLink === 'function') {
    if (platform === 'ios') return openOutside(appleMapsUrl(point), win);
    const page = new URL(`./open/?g=${r6(point.lat)},${r6(point.lon)}&n=${encodeURIComponent(cleanName(point.name))}`, origin || 'https://besrah.arklyn.ir/app/');
    tg.openLink(page.href, { try_instant_view: false });
    return true;
  }
  if (platform === 'ios') return openOutside(appleMapsUrl(point), win);
  if (platform === 'desktop') return openOutside(googleMapsUrl(point), win);
  return openOutside(geoUrl(point), win);
}
