package ir.arklyn.besrah;

import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Snapp requests made by the person's own phone (their own Iranian connection), for the Besrah page only.
 * Only fixed Snapp endpoints can be reached for ride requests, ride status and cancel, price, SMS login, session refresh and captcha,
 * and (read-only) Snapp's map search, the account's saved places, the heads-up before cancelling and the accepted driver's rating.
 * The page builds the JSON body; the answer goes back to the page. Nothing is stored or logged here.
 */
final class SnappNative {
    private static final String API = "https://app.snapp.taxi/api";
    private static final String OAUTH = "https://oauth-passenger.snapp.site";
    // Snapp's map place search; its key (public in Snapp's web app) comes from Besrah's /snapp/config with the page's request
    private static final String MAP_SEARCH = "https://api.snappmaps.ir/client-search/v1/v2/place/autocomplete/json";
    private static final String RIDE_ID = "[A-Za-z0-9_-]{1,64}";
    private static final String LOCATIONS = "https://locations.snapp.site";
    private static final String UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";
    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final WebView web;
    SnappNative(WebView web) { this.web = web; }

    /** The fixed URL for a key, or null. `extra` is the captcha "type/clientId" for key "captcha". */
    static String urlFor(String key, String extra) {
        switch (key) {
            case "price": return API + "/v3/price";
            case "ride": return API + "/api-base/v2/passenger/ride";
            // GET: the ride in progress (state, driver), as Snapp's own app polls it
            case "ride-status": return API + "/api-base/v2/passenger/ride";
            // GET: Snapp's ride events (waiting messages: how many drivers the request went to)
            case "ride-events": return API + "/api-events/v2/passenger/event";
            // PATCH: cancel; `extra` is "rideId/step" with step waiting (before a driver accepts) | inride (after)
            case "ride-cancel":
                if (extra == null || !extra.matches("[A-Za-z0-9_-]{1,64}/(waiting|inride)")) return null;
                String[] p = extra.split("/");
                return API + "/api-base/v2/passenger/ride/" + p[0] + "/cancel/" + p[1];
            // GET, read-only: `extra` is the URL-encoded query (language, input, gps_location…)
            case "map-search":
                if (extra == null || extra.length() > 600 || !extra.matches("[A-Za-z0-9%._,=&+-]+")) return null;
                return MAP_SEARCH + "?" + extra;
            case "saved-places": return API + "/api-base/v2/passenger/place";
            case "ride-headsup":
                if (extra == null || !extra.matches(RIDE_ID)) return null;
                return API + "/api-base/v3/passenger/ride/" + extra + "/cancellation-headsup";
            case "ride-driver":
                if (extra == null || !extra.matches(RIDE_ID)) return null;
                return API + "/v1/passenger/ride/" + extra + "/extra-info";
            // GET: the accepted driver's live position and arrival time
            case "ride-driver-location":
                if (extra == null || !extra.matches(RIDE_ID)) return null;
                return LOCATIONS + "/v4/passenger/ride/" + extra + "/driver-location";
            // POST: Snapp's pickup pin, the cars around a point and a gated area's boarding gates
            case "nearby": return LOCATIONS + "/v1/passenger/pin/service";
            // GET: the person's own account (rating, debt, unseen discount codes, club points) and ride history (`extra` = page)
            case "rating": return API + "/api-base/v1/passenger/rating";
            case "debt": return API + "/api-base/api/v1/passenger/totaldebt";
            case "vouchers": return API + "/api-base/v2/passenger/user/voucher/unseen";
            case "points": return API + "/api-loyalty/v1/user/point";
            case "history":
                if (extra == null || !extra.matches("[1-9][0-9]?")) return null;
                return API + "/api-base/v2/passenger/ride/history?page=" + extra;
            // POST: one search across Snapp's services (food, supermarket, SnappShop, Snapp Pay) near a point
            case "super-search": return API + "/superapp/homepage/v1/search/ventures";
            case "otp": return OAUTH + "/v3/mutotp";
            case "verify": return OAUTH + "/v3/mutotp/auth";
            case "refresh": return OAUTH + "/v2/auth";
            case "captcha":
                if (extra == null || !extra.matches("(numeric|alphabetic|alphanumeric)/[0-9A-Fa-f-]{36}")) return null;
                return API + "/captcha/api/v1/generate/text/" + extra;
            default: return null;
        }
    }

    void request(final String id, final String key, final String body, final String bearer, final String extra) {
        final String url = urlFor(key, extra);
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,40}")) return;
        if (url == null || (body != null && body.length() > 8000) || (bearer != null && bearer.length() > 4096)) { reply(id, 0, ""); return; }
        pool.execute(() -> {
            int status = 0; String text = "";
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(12000); c.setReadTimeout(15000); c.setInstanceFollowRedirects(false);
                c.setRequestProperty("Accept", "application/json");
                c.setRequestProperty("User-Agent", UA);
                c.setRequestProperty("Origin", "https://app.snapp.taxi");
                c.setRequestProperty("Referer", "https://app.snapp.taxi/");
                c.setRequestProperty("locale", "fa-IR");
                if (bearer != null && !bearer.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + bearer);
                if ("ride-driver-location".equals(key)) c.setRequestProperty("X-Fallback", "false");
                if ("ride".equals(key) || key.startsWith("ride-")) {
                    c.setRequestProperty("App-Version", "pwa");
                    c.setRequestProperty("x-app-name", "passenger-pwa");
                    c.setRequestProperty("x-app-version", "v18.50.1");
                    c.setRequestProperty("x-app-version-code", "0");
                }
                if ("map-search".equals(key)) {
                    // GET: the page's `body` only carries the map key, {"mapKey": "<hex>"}; nothing is sent as a body
                    String mapKey = null;
                    try { mapKey = new JSONObject(body == null ? "{}" : body).optString("mapKey", null); } catch (Exception e) { mapKey = null; }
                    if (mapKey == null || !mapKey.matches("[0-9A-Fa-f]{16,64}")) throw new IllegalArgumentException("map key");
                    c.setRequestProperty("X-Smapp-Key", mapKey);
                }
                if (isGet(key)) c.setRequestMethod("GET");
                else {
                    // Android's HttpURLConnection (OkHttp) accepts PATCH
                    c.setRequestMethod("ride-cancel".equals(key) ? "PATCH" : "POST"); c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    byte[] payload = (body == null ? "{}" : body).getBytes(StandardCharsets.UTF_8);
                    if ("ride".equals(key)) c.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream o = c.getOutputStream()) { o.write(payload); }
                }
                status = c.getResponseCode();
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream(); byte[] b = new byte[8192]; int n; long total = 0;
                    while ((n = in.read(b)) > 0 && total < 600_000) { buf.write(b, 0, n); total += n; }
                    in.close(); text = buf.toString("UTF-8");
                }
            } catch (Exception e) { status = 0; text = ""; }
            finally { if (c != null) c.disconnect(); }
            reply(id, status, text);
        });
    }

    private static boolean isGet(String key) {
        switch (key) {
            case "captcha": case "ride-status": case "ride-events": case "map-search": case "saved-places": case "ride-headsup": case "ride-driver": case "ride-driver-location": case "rating": case "debt": case "vouchers": case "points": case "history": return true;
            default: return false;
        }
    }

    private void reply(String id, int status, String text) {
        final String js = "window.__besrahSnappDone&&window.__besrahSnappDone(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")";
        web.post(() -> web.evaluateJavascript(js, null));
    }
}
