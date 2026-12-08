package ir.arklyn.besrah;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.WindowManager;
import org.json.JSONObject;

/**
 * What the «تنظیمات» page needs to know about the phone, and the system screens it may open: notification permission,
 * battery optimisation, Huawei / Honor «App launch» (the switch that lets an app keep running in the background on
 * EMUI and HarmonyOS 2-4), Xiaomi autostart, and keeping the screen on while a route is followed.
 * Nothing here is stored and nothing is sent anywhere: the answers go only to our own page.
 */
final class DeviceCare {
    private DeviceCare() { }

    /** HarmonyOS reports itself through a hidden class; on any other phone the call simply fails. */
    static String harmonyVersion() {
        try {
            Class<?> c = Class.forName("com.huawei.system.BuildEx");
            Object brand = c.getMethod("getOsBrand").invoke(null);
            if (!"harmony".equalsIgnoreCase(String.valueOf(brand))) return null;
            Class<?> sp = Class.forName("android.os.SystemProperties");
            String v = (String) sp.getMethod("get", String.class).invoke(null, "hw_sc.build.platform.version");
            return v == null || v.isEmpty() ? "" : v;
        } catch (Throwable e) {
            return null;
        }
    }

    static String emuiVersion() {
        try {
            Class<?> sp = Class.forName("android.os.SystemProperties");
            String v = (String) sp.getMethod("get", String.class).invoke(null, "ro.build.version.emui");
            return v == null ? "" : v;
        } catch (Throwable e) {
            return "";
        }
    }

    static boolean notificationsOn(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        return nm != null && nm.areNotificationsEnabled();
    }

    static boolean batteryUnrestricted(Context c) {
        PowerManager pm = c.getSystemService(PowerManager.class);
        return pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName());
    }

    static boolean locationOn(Context c) {
        LocationManager lm = c.getSystemService(LocationManager.class);
        try { return lm != null && (Build.VERSION.SDK_INT >= 28 ? lm.isLocationEnabled() : lm.isProviderEnabled(LocationManager.GPS_PROVIDER)); }
        catch (Exception e) { return false; }
    }

    /** 0 three-button navigation, 1 two-button, 2 gestures; -1 unknown. */
    static int navigationMode(Context c) {
        try { return Settings.Secure.getInt(c.getContentResolver(), "navigation_mode", -1); } catch (Exception e) { return -1; }
    }

    static String info(Activity a, boolean location) {
        try {
            String harmony = harmonyVersion();
            String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
            JSONObject o = new JSONObject()
                .put("maker", maker)
                .put("brand", Build.BRAND == null ? "" : Build.BRAND)
                .put("model", Build.MODEL == null ? "" : Build.MODEL)
                .put("sdk", Build.VERSION.SDK_INT)
                .put("android", Build.VERSION.RELEASE == null ? "" : Build.VERSION.RELEASE)
                .put("harmony", harmony != null)
                .put("harmonyVersion", harmony == null ? "" : harmony)
                .put("emui", emuiVersion())
                .put("notifications", notificationsOn(a))
                .put("battery", batteryUnrestricted(a))
                .put("location", location)
                .put("locationOn", locationOn(a))
                .put("navigation", navigationMode(a))
                .put("launchScreen", launchManagerIntent(a) != null);
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    /** The system dialog «allow Besrah to run without battery limits»; its settings list when the dialog is refused. */
    static void askBattery(Activity a) {
        if (batteryUnrestricted(a)) return;
        Intent ask = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + a.getPackageName()));
        if (start(a, ask)) return;
        if (start(a, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))) return;
        openAppSettings(a);
    }

    /** Huawei / Honor «App launch» (manage manually: auto-launch, secondary launch, run in background), Xiaomi autostart. */
    static Intent launchManagerIntent(Context c) {
        String[][] screens = {
            { "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
            { "com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity" },
            { "com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity" },
            { "com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
            { "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity" },
            { "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity" },
            { "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity" },
        };
        PackageManager pm = c.getPackageManager();
        for (String[] s : screens) {
            Intent i = new Intent().setComponent(new ComponentName(s[0], s[1])).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (i.resolveActivity(pm) != null) return i;
        }
        return null;
    }

    static void openLaunchManager(Activity a) {
        Intent i = launchManagerIntent(a);
        if (i == null || !start(a, i)) openAppSettings(a);
    }

    static void openAppSettings(Activity a) {
        start(a, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + a.getPackageName())));
    }

    static void openLocationSettings(Activity a) {
        if (!start(a, new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))) openAppSettings(a);
    }

    /** Settings › System navigation (gestures or buttons); the general settings when the phone has no such screen. */
    static void openNavigationSettings(Activity a) {
        Intent huawei = new Intent().setComponent(new ComponentName("com.android.settings", "com.android.settings.Settings$NaviSettingsActivity"));
        if (start(a, huawei)) return;
        if (start(a, new Intent("android.settings.NAVIGATION_SETTINGS"))) return;
        start(a, new Intent(Settings.ACTION_SETTINGS));
    }

    static void keepScreenOn(Activity a, boolean on) {
        a.runOnUiThread(() -> {
            if (on) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private static boolean start(Activity a, Intent i) {
        try { a.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { return false; }
    }
}
