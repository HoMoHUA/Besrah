package ir.arklyn.besrah;

import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;

/**
 * window.BesrahNative, exposed to the pinned Jorin page only. Every call re-checks that the page currently loaded is our own
 * origin, so a provider page opened by mistake can never drive notifications. Input is the same small, device-only trip
 * summary the web app keeps (station names, line, times); session encryption keys are held by AndroidKeyStore.
 */
final class NativeBridge {
    private final MainActivity activity;
    private final WebView web;
    private final SnappNative snapp;
    private final SnappPayNative snappPay;
    NativeBridge(MainActivity activity, WebView web) { this.activity = activity; this.web = web; this.snapp = new SnappNative(web); this.snappPay = new SnappPayNative(web); }

    /** Snapp from the person's own phone (see SnappNative): only for our page, only fixed endpoints. The answer arrives at
     *  window.__besrahSnappDone(id, status, body). */
    @JavascriptInterface
    public void snappRequest(String id, String key, String body, String bearer, String extra) {
        if (!fromOurPage()) return;
        snapp.request(id, key, body, bearer, extra);
    }

    /** Snapp Pay login, token refresh and in-store barcode from the person's own phone (see SnappPayNative): only for our page,
     *  only fixed Snapp Pay endpoints. The answer arrives at window.__besrahSnappPayDone(id, status, body). */
    @JavascriptInterface
    public void snappPayRequest(String id, String key, String body, String bearer, String extra) {
        if (!fromOurPage()) return;
        snappPay.request(id, key, body, bearer, extra);
    }

    // The URL of the page now loaded, kept up to date by MainActivity on every navigation (JS calls arrive off the UI thread).
    private boolean fromOurPage() {
        String u = activity.currentUrl;
        return u != null && activity.isOurs(Uri.parse(u));
    }

    @JavascriptInterface
    public String sealSession(String provider, String json) {
        return fromOurPage() ? SessionCipher.transform(provider, json, true) : null;
    }

    @JavascriptInterface
    public String openSession(String provider, String encrypted) {
        return fromOurPage() ? SessionCipher.transform(provider, encrypted, false) : null;
    }

    @JavascriptInterface
    public int version() { return 12; }   // 11: Snapp Pay login, refresh and in-store barcode from the phone; 10: hand-offs outside Besrah (a provider's app on its vendor page, the browser, the map apps' «open with» list); 9: phone care (device, notifications, battery, App launch, navigation, screen on); 8: open Snapp or Tapsi with a destination (geo intent, as Telegram's «باز کردن با…»); 4: ride status and cancel; 5: Snapp map search, saved places, cancel heads-up, driver rating and live position; 6: cars around the pickup; 7: account summary, ride history, super-app search

    /**
     * Opens the Snapp (provider "snapp") or Tapsi ("tapsi") app on a point, with the same geo: intent Telegram sends for a shared
     * location: the app takes the point as the trip's destination. Tries the store builds in order; false when none is installed.
     */
    @JavascriptInterface
    public boolean openRideApp(String provider, double lat, double lon, String label) {
        if (!fromOurPage() || !(lat >= 24 && lat <= 40.5 && lon >= 43 && lon <= 64)) return false;
        String[] packages = "snapp".equals(provider) ? new String[] { "cab.snapp.passenger", "cab.snapp.passenger.play" }
            : "tapsi".equals(provider) ? new String[] { "taxi.tap30.passenger" } : new String[0];
        String point = String.format(java.util.Locale.US, "%.6f,%.6f", lat, lon);
        String name = label == null ? "" : label.replaceAll("[()\\n\\r]", " ").trim();
        if (name.length() > 60) name = name.substring(0, 60);
        Uri geo = Uri.parse("geo:" + point + "?q=" + Uri.encode(point + (name.isEmpty() ? "" : "(" + name + ")")));
        for (String pkg : packages) {
            android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW, geo).setPackage(pkg)
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            try { activity.startActivity(intent); return true; } catch (android.content.ActivityNotFoundException ignored) { }
        }
        return false;
    }

    @JavascriptInterface
    public boolean liveNotifications() { return TripNotifier.liveCapsuleEnabled(activity); }

    @JavascriptInterface
    public boolean startTrip(String json) {
        if (!fromOurPage() || json == null || json.length() > 4000) return false;
        try {
            JSONObject t = new JSONObject(json);
            activity.runOnUiThread(activity::ensureNotificationPermission);
            return TripNotifier.show(activity, Trip.fromJson(t));
        } catch (Exception e) {
            return false;
        }
    }

    /** A two-minute test trip, so the phone lists Besrah under notification / Live view settings. */
    @JavascriptInterface
    public boolean testLiveNotification() {
        if (!fromOurPage()) return false;
        if (activity.canNotify()) return TripNotifier.showTest(activity);
        activity.runOnUiThread(activity::runLiveTest);   // asks for permission, then posts the test on its own
        return false;
    }

    @JavascriptInterface
    public void openNotificationSettings() {
        if (fromOurPage()) activity.runOnUiThread(activity::openNotificationSettings);
    }

    @JavascriptInterface
    public boolean tripActive() { return fromOurPage() && TripNotifier.isActive(activity); }

    @JavascriptInterface
    public void endTrip() {
        if (fromOurPage()) TripNotifier.cancel(activity);
    }

    // ── 9: phone care for the «تنظیمات» page ──

    /** One JSON line: maker, model, Android/HarmonyOS/EMUI versions and the state of every permission the app relies on. */
    @JavascriptInterface
    public String deviceInfo() { return fromOurPage() ? DeviceCare.info(activity, activity.hasLocation()) : "{}"; }

    /** Opens one system screen: notifications, battery, launch (Huawei App launch / autostart), app, location, navigation. */
    @JavascriptInterface
    public boolean openSystem(String which) {
        if (!fromOurPage() || which == null) return false;
        activity.runOnUiThread(() -> {
            switch (which) {
                case "notifications": activity.openNotificationSettings(); break;
                case "battery": DeviceCare.askBattery(activity); break;
                case "launch": DeviceCare.openLaunchManager(activity); break;
                case "location": DeviceCare.openLocationSettings(activity); break;
                case "navigation": DeviceCare.openNavigationSettings(activity); break;
                default: DeviceCare.openAppSettings(activity);
            }
        });
        return true;
    }

    /** Asks for the notification permission (Android 13+); the page hears «besrah:native-resume» when the answer is in. */
    @JavascriptInterface
    public void askNotifications() { if (fromOurPage()) activity.runOnUiThread(activity::askNotificationPermission); }

    @JavascriptInterface
    public void keepScreenOn(boolean on) { if (fromOurPage()) DeviceCare.keepScreenOn(activity, on); }

    // ── 10: hand-offs outside Besrah (see OpenOutside) ──

    /** The vendor page (https, the provider's own host) in SnappFood («snappfood») or Tapsi Food («tapsifood»); false when the app cannot take it. */
    @JavascriptInterface
    public boolean openInApp(String provider, String url) { return fromOurPage() && OpenOutside.inApp(activity, provider, url); }

    /** Whether the provider's app is installed at all. */
    @JavascriptInterface
    public boolean hasApp(String provider) { return fromOurPage() && OpenOutside.hasApp(activity, provider); }

    /** The provider's app on its first screen. */
    @JavascriptInterface
    public boolean openAppHome(String provider) { return fromOurPage() && OpenOutside.appHome(activity, provider); }

    /** A website in the browser (after the page asked the person). */
    @JavascriptInterface
    public boolean openWeb(String url) { return fromOurPage() && OpenOutside.inBrowser(activity, url); }

    /** An https or geo: address as Android opens it. */
    @JavascriptInterface
    public boolean openUrl(String url) { return fromOurPage() && OpenOutside.view(activity, url); }

    /** A point in the phone's map apps (Android's «open with» list). */
    @JavascriptInterface
    public boolean openNavigation(double lat, double lon, String label) { return fromOurPage() && OpenOutside.navigation(activity, lat, lon, label); }
}
