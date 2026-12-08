package ir.arklyn.besrah;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Hand-offs from the Besrah page to the rest of the phone (bridge 10). The WebView ignores window.open and cannot start an
 * intent: address, so these do it: a provider's own app on its vendor page, the browser for a website, and Android's
 * «open with» list of every installed map app for a point. Only https, geo: and the two food providers' hosts are accepted.
 */
final class OpenOutside {
    private OpenOutside() { }

    /** The store builds of each provider's app, tried in order (Bazaar/Myket build first, then Google Play's). */
    static String[] packagesOf(String provider) {
        if ("snappfood".equals(provider)) return new String[] { "com.zoodfood.android", "com.zoodfood.android.play" };
        if ("tapsifood".equals(provider)) return new String[] { "com.tapsi.tapsifood" };
        return new String[0];
    }

    private static boolean providerHost(String provider, String host) {
        if ("snappfood".equals(provider)) return "snappfood.ir".equals(host) || "www.snappfood.ir".equals(host) || "m.snappfood.ir".equals(host);
        if ("tapsifood".equals(provider)) return "tapsi.food".equals(host) || "www.tapsi.food".equals(host);
        return false;
    }

    /** A plain https address without user info or port, or null. */
    static Uri httpsUri(String url) {
        if (url == null || url.length() > 2000) return null;
        Uri u = Uri.parse(url);
        if (!"https".equals(u.getScheme()) || u.getHost() == null || u.getHost().isEmpty() || u.getUserInfo() != null || u.getPort() != -1) return null;
        return u;
    }

    private static boolean start(Activity a, Intent i) {
        try { a.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (ActivityNotFoundException | SecurityException e) { return false; }
    }

    /** The vendor page in the provider's own app; false when no build of the app is installed or none takes the address. */
    static boolean inApp(Activity a, String provider, String url) {
        Uri u = httpsUri(url);
        if (u == null || !providerHost(provider, u.getHost())) return false;
        for (String pkg : packagesOf(provider)) {
            if (start(a, new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(pkg))) return true;
        }
        return false;
    }

    /** Whether some build of the provider's app is installed (manifest <queries> makes the packages visible). */
    static boolean hasApp(Activity a, String provider) {
        for (String pkg : packagesOf(provider)) if (a.getPackageManager().getLaunchIntentForPackage(pkg) != null) return true;
        return false;
    }

    /** The provider's app on its first screen. */
    static boolean appHome(Activity a, String provider) {
        for (String pkg : packagesOf(provider)) {
            Intent i = a.getPackageManager().getLaunchIntentForPackage(pkg);
            if (i != null && start(a, i)) return true;
        }
        return false;
    }

    /** A website in a browser, never in another app that claims the address. */
    static boolean inBrowser(Activity a, String url) {
        Uri u = httpsUri(url);
        if (u == null) return false;
        Intent i = new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE);
        i.setSelector(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER));
        return start(a, i) || start(a, new Intent(Intent.ACTION_VIEW, u));
    }

    /** Any https or geo: address as Android opens it (an app that claims it, else the browser). */
    static boolean view(Activity a, String url) {
        if (url == null || url.length() > 2000) return false;
        if (url.startsWith("geo:")) return start(a, new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        Uri u = httpsUri(url);
        return u != null && start(a, new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE));
    }

    /** A point in the map apps: Android's chooser lists every navigation app (Neshan, Balad, Google Maps, Waze…). */
    static boolean navigation(Activity a, double lat, double lon, String label) {
        if (!(lat >= 24 && lat <= 40.5 && lon >= 43 && lon <= 64)) return false;
        String point = String.format(Locale.US, "%.6f,%.6f", lat, lon);
        String name = label == null ? "" : label.replaceAll("[()\\n\\r]", " ").trim();
        if (name.length() > 60) name = name.substring(0, 60);
        Uri geo = Uri.parse("geo:" + point + "?q=" + Uri.encode(point + (name.isEmpty() ? "" : "(" + name + ")")));
        Intent view = new Intent(Intent.ACTION_VIEW, geo);
        return start(a, Intent.createChooser(view, "مسیریابی با…"));
    }

    /**
     * An intent: address from a page (as Chrome follows it): the named app when installed, else its browser fallback URL.
     * Never starts anything outside its own package and VIEW action (no component, no selector).
     */
    static boolean intentUri(Activity a, String url) {
        Intent parsed;
        try { parsed = Intent.parseUri(url, Intent.URI_INTENT_SCHEME); } catch (URISyntaxException e) { return false; }
        String fallback = parsed.getStringExtra("browser_fallback_url");
        Uri data = parsed.getData();
        if (data != null && "https".equals(data.getScheme()) && parsed.getPackage() != null) {
            Intent safe = new Intent(Intent.ACTION_VIEW, data).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(parsed.getPackage());
            if (start(a, safe)) return true;
        }
        return fallback != null && inBrowser(a, fallback);
    }
}
