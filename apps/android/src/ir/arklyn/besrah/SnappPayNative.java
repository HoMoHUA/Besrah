package ir.arklyn.besrah;

import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * Snapp Pay login, token refresh and in-store barcode issuance made by the person's own phone
 * (their own Iranian connection), for the Besrah page only. Only fixed Snapp Pay endpoints are
 * contacted; cookies, PKCE verifiers and tokens stay strictly in memory for the current call/login
 * and are never logged or written to disk.
 */
final class SnappPayNative {
    private static final String SSO = "https://sso.snapppay.ir";
    private static final String APP = "https://app.snapppay.ir";
    private static final String CLIENT_ID = "pay-later";
    private static final String REDIRECT_URI = "https://app.snapppay.ir/";
    private static final String SCOPE = "openid profile offline_access";
    private static final String UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";
    private static final long LOGIN_TTL_MS = 10 * 60_000L;
    private static final long BARCODE_TTL_MAX_MS = 24 * 60 * 60_000L;
    private static final int MAX_LOGINS = 50;
    private static final Pattern MOBILE_RE = Pattern.compile("^(?:\\+98|0098|98|0)?(9\\d{9})$");
    private static final Pattern UUID_RE = Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
    private static final Pattern TOKEN_RE = Pattern.compile("^[A-Za-z0-9._~+/=-]{21,4096}$");
    private static final Pattern BARCODE_RE = Pattern.compile("^[\\x21-\\x7e]{1,64}$");

    private static final class LoginTx {
        final Map<String, String> jar = new LinkedHashMap<>();
        final String verifier;
        final String state;
        final String nonce;
        final String mobile;
        final long at;
        LoginTx(String verifier, String state, String nonce, String mobile, long at) {
            this.verifier = verifier; this.state = state; this.nonce = nonce; this.mobile = mobile; this.at = at;
        }
    }

    private static final class PayError extends Exception {
        private static final long serialVersionUID = 1L;
        final int httpStatus;
        final String kind;
        final String message;
        final Long retryAfterS;
        final Integer remaining;
        PayError(int httpStatus, String kind, String message, Long retryAfterS, Integer remaining) {
            super(kind);
            this.httpStatus = httpStatus; this.kind = kind; this.message = message; this.retryAfterS = retryAfterS; this.remaining = remaining;
        }
        PayError(int httpStatus, String kind) { this(httpStatus, kind, null, null, null); }
        String toJson() {
            try {
                JSONObject o = new JSONObject();
                o.put("error", kind);
                if (message != null && !message.isEmpty()) o.put("message", message);
                if (retryAfterS != null) o.put("retryAfterS", retryAfterS);
                if (remaining != null) o.put("remaining", remaining);
                return o.toString();
            } catch (Exception e) {
                return "{\"error\":\"unavailable\"}";
            }
        }
    }

    private static final class FollowResult {
        String code;
        String state;
        String error;
        String landed;
    }

    private final ExecutorService pool = Executors.newFixedThreadPool(2);
    private final SecureRandom rng = new SecureRandom();
    private final ConcurrentHashMap<String, LoginTx> logins = new ConcurrentHashMap<>();
    private final WebView web;

    SnappPayNative(WebView web) { this.web = web; }

    void request(final String id, final String key, final String body, final String bearer, final String extra) {
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,40}")) return;
        if (key == null || (body != null && body.length() > 8000) || (bearer != null && bearer.length() > 4096)) {
            reply(id, 400, "{\"error\":\"unavailable\"}");
            return;
        }
        pool.execute(() -> {
            int status = 503;
            String text = "{\"error\":\"unavailable\"}";
            try {
                switch (key) {
                    case "login": {
                        JSONObject in = parseJson(body);
                        String mobile = normalizeMobile(optStr(in, "phone"));
                        if (mobile == null) { status = 400; text = "{\"error\":\"bad_phone\"}"; break; }
                        JSONObject out = start(mobile);
                        status = 200; text = out.toString();
                        break;
                    }
                    case "resend": {
                        JSONObject in = parseJson(body);
                        String loginId = optStr(in, "loginId");
                        LoginTx tx = loginOf(loginId);
                        if (tx == null) { status = 409; text = "{\"error\":\"restart\"}"; break; }
                        JSONObject out = resend(tx);
                        status = 200; text = out.toString();
                        break;
                    }
                    case "verify": {
                        JSONObject in = parseJson(body);
                        String loginId = optStr(in, "loginId");
                        String code = normalizeDigits(optStr(in, "code")).replaceAll("\\s+", "");
                        if (!code.matches("\\d{6}")) { status = 400; text = "{\"error\":\"bad_code\"}"; break; }
                        LoginTx tx = loginOf(loginId);
                        if (tx == null) { status = 409; text = "{\"error\":\"restart\"}"; break; }
                        try {
                            JSONObject out = verify(tx, code);
                            logins.remove(loginId);
                            status = 200; text = out.toString();
                        } catch (PayError e) {
                            if ("restart".equals(e.kind) || "locked".equals(e.kind) || "unauthorized".equals(e.kind)) {
                                logins.remove(loginId);
                            }
                            throw e;
                        }
                        break;
                    }
                    case "refresh": {
                        JSONObject in = parseJson(body);
                        String refresh = optStr(in, "refresh");
                        if (refresh.length() < 10 || refresh.length() > 4000) { status = 400; text = "{\"error\":\"bad_session\"}"; break; }
                        JSONObject session = token("grant_type", "refresh_token", "refresh_token", refresh);
                        JSONObject out = new JSONObject();
                        out.put("status", "ok");
                        out.put("session", session);
                        status = 200; text = out.toString();
                        break;
                    }
                    case "barcode": {
                        if (bearer == null || !TOKEN_RE.matcher(bearer).matches()) { status = 401; text = "{\"error\":\"unauthorized\"}"; break; }
                        JSONObject out = issueBarcode(bearer);
                        status = 200; text = out.toString();
                        break;
                    }
                    default:
                        status = 400; text = "{\"error\":\"unavailable\"}";
                        break;
                }
            } catch (PayError e) {
                status = e.httpStatus;
                text = e.toJson();
            } catch (java.io.IOException e) {
                status = 0;
                text = "";
            } catch (Exception e) {
                status = 503;
                text = "{\"error\":\"unavailable\"}";
            }
            reply(id, status, text);
        });
    }

    private JSONObject start(String mobile) throws Exception {
        String verifier = randomB64u(32);
        String state = randomB64u(16);
        String nonce = randomB64u(16);
        byte[] sha = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
        String challenge = b64u(sha);
        LoginTx tx = new LoginTx(verifier, state, nonce, mobile, System.currentTimeMillis());

        String authUrl = SSO + "/oauth2/authorize?"
            + form("response_type", "code", "client_id", CLIENT_ID, "redirect_uri", REDIRECT_URI,
                "scope", SCOPE, "state", state, "nonce", nonce, "code_challenge", challenge, "code_challenge_method", "S256");
        synchronized (tx) {
            follow(tx, authUrl);
            if (!tx.jar.containsKey("FMSSSO_SESSION")) throw new PayError(503, "unavailable");
            ssoJson(tx, "GET", "login/api/csrf", null);
            ssoJson(tx, "GET", "login/client", null);
            JSONObject body = new JSONObject();
            body.put("mobile", mobile);
            JSONObject sent = ssoJson(tx, "POST", "login/mobile", body);
            sweep();
            if (logins.size() >= MAX_LOGINS) throw new PayError(503, "unavailable");
            String loginId = UUID.randomUUID().toString();
            logins.put(loginId, tx);
            JSONObject out = new JSONObject();
            out.put("status", "sent");
            out.put("loginId", loginId);
            out.put("expiresInS", optNum(sent, "expiresIn"));
            out.put("resendAfterS", optNum(sent, "resendAfter"));
            String masked = optStr(sent, "maskedDestination");
            out.put("masked", masked.isEmpty() ? JSONObject.NULL : slice(masked, 40));
            return out;
        }
    }

    private JSONObject resend(LoginTx tx) throws Exception {
        synchronized (tx) {
            JSONObject r = ssoJson(tx, "POST", "login/otp/resend", null);
            JSONObject out = new JSONObject();
            out.put("status", "sent");
            out.put("expiresInS", optNum(r, "expiresIn"));
            out.put("resendAfterS", optNum(r, "resendAfter"));
            return out;
        }
    }

    private JSONObject verify(LoginTx tx, String code) throws Exception {
        synchronized (tx) {
            JSONObject req = new JSONObject();
            req.put("otp", code);
            JSONObject v = ssoJson(tx, "POST", "login/otp/verify", req);
            String continueUrl = optStr(v, "continueUrl");
            if (continueUrl.isEmpty()) throw new PayError(503, "unavailable");
            FollowResult back = follow(tx, rebase(continueUrl, SSO));
            if (back.code == null && back.landed != null && back.landed.contains("consent")) {
                ssoJson(tx, "GET", "login/consent", null);
                JSONObject approve = new JSONObject();
                approve.put("decision", "APPROVE");
                JSONObject c = ssoJson(tx, "POST", "login/consent", approve);
                String next = optStr(c, "continueUrl");
                if (!next.isEmpty()) back = follow(tx, rebase(next, SSO));
            }
            if (back.error != null) throw new PayError(401, "unauthorized");
            if (back.code == null || !tx.state.equals(back.state)) throw new PayError(409, "restart");
            JSONObject session = token("grant_type", "authorization_code", "code", back.code, "redirect_uri", REDIRECT_URI, "code_verifier", tx.verifier);
            JSONObject out = new JSONObject();
            out.put("status", "linked");
            out.put("session", session);
            out.put("phoneHint", tx.mobile.substring(tx.mobile.length() - 4));
            return out;
        }
    }

    private FollowResult follow(LoginTx tx, String startUrl) throws Exception {
        String u = startUrl;
        for (int hop = 0; hop < 10; hop++) {
            if (u.startsWith(REDIRECT_URI)) {
                FollowResult res = new FollowResult();
                URI uri = URI.create(u);
                parseQuery(uri.getRawQuery(), res);
                return res;
            }
            HttpURLConnection c = open(u, "GET");
            try {
                c.setRequestProperty("Accept", "text/html,application/xhtml+xml");
                c.setRequestProperty("Accept-Language", "fa-IR,fa;q=0.9");
                String cookie = cookieOf(tx.jar);
                if (!cookie.isEmpty()) c.setRequestProperty("Cookie", cookie);
                int status = c.getResponseCode();
                keepCookies(tx.jar, c);
                String loc = c.getHeaderField("Location");
                if (status >= 300 && status < 400 && loc != null && !loc.isEmpty()) {
                    u = rebase(loc, u);
                    continue;
                }
                FollowResult res = new FollowResult();
                res.landed = URI.create(u).getPath();
                return res;
            } finally {
                c.disconnect();
            }
        }
        throw new PayError(503, "unavailable");
    }

    private JSONObject ssoJson(LoginTx tx, String method, String path, JSONObject body) throws Exception {
        HttpURLConnection c = open(SSO + "/" + path, method);
        try {
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Accept-Language", "fa-IR,fa;q=0.9");
            c.setRequestProperty("locale", "fa");
            c.setRequestProperty("Origin", SSO);
            c.setRequestProperty("Referer", SSO + "/login");
            String xsrf = tx.jar.get("XSRF-TOKEN");
            if (xsrf != null && !xsrf.isEmpty()) {
                c.setRequestProperty("X-XSRF-TOKEN", URLDecoder.decode(xsrf.replace("+", "%2B"), "UTF-8"));
            }
            String cookie = cookieOf(tx.jar);
            if (!cookie.isEmpty()) c.setRequestProperty("Cookie", cookie);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            }
            int status = c.getResponseCode();
            keepCookies(tx.jar, c);
            String text = readBody(status >= 400 ? c.getErrorStream() : c.getInputStream(), 256_000);
            JSONObject j = parseJson(text);
            if (status < 200 || status >= 300 || (j != null && !j.optBoolean("successful", true))) {
                throw ssoError(j, status);
            }
            return j != null ? j.optJSONObject("response") : null;
        } finally {
            c.disconnect();
        }
    }

    private JSONObject token(String... kv) throws Exception {
        String[] all = new String[kv.length + 2];
        all[0] = "client_id"; all[1] = CLIENT_ID;
        System.arraycopy(kv, 0, all, 2, kv.length);
        byte[] payload = form(all).getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c = open(APP + "/api/hodor/oauth2/token", "POST");
        try {
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            c.setRequestProperty("Origin", APP);
            c.setRequestProperty("Referer", REDIRECT_URI);
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(payload.length);
            try (OutputStream out = c.getOutputStream()) { out.write(payload); }
            int status = c.getResponseCode();
            String text = readBody(status >= 400 ? c.getErrorStream() : c.getInputStream(), 256_000);
            if (status == 400 || status == 401) throw new PayError(401, "unauthorized");
            JSONObject j = parseJson(text);
            JSONObject t = j != null && j.has("access_token") ? j : (j != null ? j.optJSONObject("response") : null);
            String access = optStr(t, "access_token");
            String refresh = optStr(t, "refresh_token");
            if (status < 200 || status >= 300 || access.isEmpty() || refresh.isEmpty()) {
                throw new PayError(503, "unavailable");
            }
            JSONObject session = new JSONObject();
            session.put("access", access);
            session.put("refresh", refresh);
            Long exp = numOf(t.opt("expires_in"));
            session.put("expAt", exp != null ? System.currentTimeMillis() + exp * 1000L : JSONObject.NULL);
            return session;
        } finally {
            c.disconnect();
        }
    }

    private JSONObject issueBarcode(String access) throws Exception {
        HttpURLConnection c = open(APP + "/api/credit/api/v1/web/payment/instore/initiate", "GET");
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        try {
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("locale", "fa");
            c.setRequestProperty("App-Version", "v4.99.5");
            c.setRequestProperty("X-Parent-App", "snappPayPWA");
            c.setRequestProperty("Referer", APP + "/in-store-purchases");
            c.setRequestProperty("Authorization", "Bearer " + access);
            int status = c.getResponseCode();
            if (status == 401) throw new PayError(401, "unauthorized");
            if (status == 429) {
                Long retry = numOf(c.getHeaderField("Retry-After"));
                throw new PayError(429, "rate_limited", null, retry, null);
            }
            String text = readBody(status >= 400 ? c.getErrorStream() : c.getInputStream(), 256_000);
            JSONObject body = parseJson(text);
            if (status < 200 || status >= 300 || body == null || !body.optBoolean("successful", true)) {
                throw new PayError(503, "unavailable");
            }
            JSONObject resp = body.optJSONObject("response");
            Object raw = resp != null ? resp.opt("token") : null;
            String number = "";
            if (raw instanceof String) {
                number = (String) raw;
            } else if (raw instanceof Number) {
                long v = ((Number) raw).longValue();
                if (v >= 0 && ((Number) raw).doubleValue() == (double) v) number = Long.toString(v);
            }
            Long expiresInMs = resp != null ? numOf(resp.opt("expirationInMilliSeconds")) : null;
            if (!BARCODE_RE.matcher(number).matches() || expiresInMs == null || expiresInMs < 1 || expiresInMs > BARCODE_TTL_MAX_MS) {
                throw new PayError(503, "unavailable");
            }
            JSONObject out = new JSONObject();
            out.put("number", number);
            out.put("expiresInMs", expiresInMs.longValue());
            return out;
        } finally {
            c.disconnect();
        }
    }

    private static HttpURLConnection open(String url, String method) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(12000);
        c.setReadTimeout(15000);
        c.setInstanceFollowRedirects(false);
        c.setRequestMethod(method);
        c.setRequestProperty("User-Agent", UA);
        return c;
    }

    private static PayError ssoError(JSONObject body, int status) {
        JSONObject e = body != null ? body.optJSONObject("errorData") : null;
        Long code = e != null ? numOf(e.opt("errorCode")) : null;
        String message = slice(optStr(e, "message"), 200);
        if (message.isEmpty()) message = null;
        JSONObject data = e != null ? e.optJSONObject("data") : null;
        Long retryAfterS = data != null ? numOf(data.opt("retryAfter")) : null;
        Long rem = data != null ? numOf(data.opt("remainingAttempts")) : null;
        Integer remaining = rem != null ? rem.intValue() : null;
        int c = code != null ? code.intValue() : -1;
        if (c == 8462) return new PayError(422, "bad_phone", message, retryAfterS, remaining);
        if (c == 8461) return new PayError(422, "wrong_code", message, retryAfterS, remaining);
        if (c == 8410) return new PayError(422, "expired", message, retryAfterS, remaining);
        if (c == 8423) return new PayError(423, "locked", message, retryAfterS, remaining);
        if (c == 8429 || c == 8431 || c == 8432 || c == 8433 || c == 8449 || status == 429) {
            return new PayError(429, "rate_limited", message, retryAfterS, remaining);
        }
        if (c == 8409 || c == 8403) return new PayError(409, "restart", message, retryAfterS, remaining);
        return new PayError(503, "unavailable", message, retryAfterS, remaining);
    }

    private LoginTx loginOf(String loginId) {
        if (loginId == null || !UUID_RE.matcher(loginId).matches()) return null;
        LoginTx tx = logins.get(loginId);
        if (tx == null) return null;
        if (System.currentTimeMillis() - tx.at > LOGIN_TTL_MS) {
            logins.remove(loginId);
            return null;
        }
        return tx;
    }

    private void sweep() {
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, LoginTx>> it = logins.entrySet().iterator();
        while (it.hasNext()) {
            if (now - it.next().getValue().at > LOGIN_TTL_MS) it.remove();
        }
    }

    private static void keepCookies(Map<String, String> jar, HttpURLConnection c) {
        for (int i = 0; ; i++) {
            String k = c.getHeaderFieldKey(i);
            String v = c.getHeaderField(i);
            if (k == null && v == null) break;
            if ("set-cookie".equalsIgnoreCase(k) && v != null) {
                int semi = v.indexOf(';');
                String kv = semi >= 0 ? v.substring(0, semi) : v;
                int eq = kv.indexOf('=');
                if (eq > 0) jar.put(kv.substring(0, eq).trim(), kv.substring(eq + 1).trim());
            }
        }
    }

    private static String cookieOf(Map<String, String> jar) {
        if (jar.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : jar.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private static String rebase(String loc, String base) {
        URI u = URI.create(base).resolve(loc);
        String host = u.getHost();
        if (host != null && (host.endsWith(".svc.cluster.local") || "localhost".equals(host))) {
            String q = u.getRawQuery();
            return SSO + (u.getRawPath() != null ? u.getRawPath() : "") + (q != null ? "?" + q : "");
        }
        return u.toString();
    }

    private static void parseQuery(String rawQuery, FollowResult out) throws Exception {
        if (rawQuery == null || rawQuery.isEmpty()) return;
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            String k = URLDecoder.decode((eq >= 0 ? pair.substring(0, eq) : pair).replace("+", "%2B"), "UTF-8");
            String v = eq >= 0 ? URLDecoder.decode(pair.substring(eq + 1).replace("+", "%2B"), "UTF-8") : "";
            if ("code".equals(k) && !v.isEmpty()) out.code = v;
            else if ("state".equals(k) && !v.isEmpty()) out.state = v;
            else if ("error".equals(k) && !v.isEmpty()) out.error = v;
        }
    }

    private static String form(String... kv) throws Exception {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            if (sb.length() > 0) sb.append('&');
            sb.append(URLEncoder.encode(kv[i], "UTF-8")).append('=').append(URLEncoder.encode(kv[i + 1], "UTF-8"));
        }
        return sb.toString();
    }

    private static String readBody(InputStream in, int maxBytes) throws Exception {
        if (in == null) return "";
        try (InputStream s = in) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            int total = 0;
            while ((n = s.read(b)) > 0 && total < maxBytes) {
                int take = Math.min(n, maxBytes - total);
                buf.write(b, 0, take);
                total += take;
            }
            return buf.toString("UTF-8");
        }
    }

    private static JSONObject parseJson(String text) {
        if (text == null || text.isEmpty()) return null;
        try { return new JSONObject(text); } catch (Exception e) { return null; }
    }

    private static String normalizeDigits(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (ch >= '\u06F0' && ch <= '\u06F9') sb.append((char) ('0' + (ch - '\u06F0')));
            else if (ch >= '\u0660' && ch <= '\u0669') sb.append((char) ('0' + (ch - '\u0660')));
            else sb.append(ch);
        }
        return sb.toString();
    }

    static String normalizeMobile(String raw) {
        String d = normalizeDigits(raw).replaceAll("[\\s\\-()]", "");
        Matcher m = MOBILE_RE.matcher(d);
        return m.matches() ? "0" + m.group(1) : null;
    }

    private static Long numOf(Object v) {
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (Double.isFinite(d)) return (long) d;
        } else if (v instanceof String) {
            String s = ((String) v).trim();
            if (s.matches("\\d+")) {
                try { return Long.parseLong(s); } catch (NumberFormatException ignored) { }
            }
        }
        return null;
    }

    private static String optStr(JSONObject o, String key) {
        return o == null || o.isNull(key) ? "" : o.optString(key, "");
    }

    private static Object optNum(JSONObject o, String key) {
        Long n = o != null ? numOf(o.opt(key)) : null;
        return n != null ? n : JSONObject.NULL;
    }

    private static String slice(String s, int max) {
        if (s == null) return null;
        return s.length() > max ? s.substring(0, max) : s;
    }

    private String randomB64u(int bytes) {
        byte[] b = new byte[bytes];
        rng.nextBytes(b);
        return b64u(b);
    }

    private static String b64u(byte[] b) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    private void reply(String id, int status, String text) {
        final String js = "window.__besrahSnappPayDone&&window.__besrahSnappPayDone(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")";
        web.post(() -> web.evaluateJavascript(js, null));
    }
}
