// «سفارش در اسنپ‌فود / تپسی‌فود» (owner 2026-12-08): the provider's app first, where the person is logged in; the
// website only when the app cannot take the vendor, and then only after saying so (a new login may be needed there).
// Inside the Besrah Android app the bridge (10+) tells whether the app took it; Telegram and browsers keep ui/app-link.js.
import { APPS, openVendorApp, vendorUrl } from './app-link.js';
import { nativeBridge, openOutside } from './open-url.js';
import { confirmWeb } from './route-choice.js';

/** Returns true when something was opened or asked; false for an address that is not the provider's own vendor page. */
export function openVendor(provider, url, { sheet = null, win = globalThis.window } = {}) {
  const safe = vendorUrl(provider, url);
  if (!safe) return false;
  const app = nativeBridge(win);
  if (!app) return openVendorApp(provider, safe, win);
  if (app.version >= 10 && typeof app.n.openInApp === 'function') {
    let inApp = false;
    try { inApp = Boolean(app.n.openInApp(provider, safe)); } catch { inApp = false; }
    if (inApp) return true;
    let installed = false;
    try { installed = typeof app.n.hasApp === 'function' && Boolean(app.n.hasApp(provider)); } catch { installed = false; }
    confirmWeb({ sheet, appName: APPS[provider].name, onWeb: () => {
      let ok = false;
      try { ok = typeof app.n.openWeb === 'function' && Boolean(app.n.openWeb(safe)); } catch { ok = false; }
      if (!ok) openOutside(safe, win);
    }, onAppHome: installed && typeof app.n.openAppHome === 'function' ? () => { try { app.n.openAppHome(provider); } catch { /* nothing to open */ } } : null });
    return true;
  }
  // An app from before bridge 10: Android decides (the provider's app when it claims the address, otherwise the browser).
  win.location.href = safe;
  return true;
}
