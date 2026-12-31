package com.suraj.oscore;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "CoreOs")
public class CoreOsPlugin extends Plugin {
    private final ExecutorService ioExec = Executors.newSingleThreadExecutor();
    private static final String THEME_PREFS = "core_os_ecosystem_theme";
    private boolean torchOn = false;

    @Override
    protected void handleOnDestroy() {
        ioExec.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        ioExec.execute(() -> {
            JSArray arr = new JSArray();
            try {
                PackageManager pm = getContext().getPackageManager();
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> apps = pm.queryIntentActivities(mainIntent, 0);
                Collections.sort(apps, Comparator.comparing(a -> a.loadLabel(pm).toString().toLowerCase()));

                String selfPkg = getContext().getPackageName();
                for (ResolveInfo ri : apps) {
                    String pkg = ri.activityInfo.packageName;
                    if (pkg.equals(selfPkg)) continue;
                    String label = ri.loadLabel(pm).toString();
                    String iconB64 = drawableToBase64(ri.loadIcon(pm), 96);

                    JSObject o = new JSObject();
                    o.put("pkg", pkg);
                    o.put("name", label);
                    o.put("icon", iconB64);
                    o.put("isCustom", pkg.startsWith("com.suraj."));
                    arr.put(o);
                }
            } catch (Exception ignored) {}
            JSObject ret = new JSObject();
            ret.put("apps", arr);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void launchApp(PluginCall call) {
        String pkg = call.getString("pkg", "");
        boolean ok = false;
        try {
            Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
            if (i != null) {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                ok = true;
            }
        } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("launched", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppInfo(PluginCall call) {
        String pkg = call.getString("pkg", "");
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            i.setData(Uri.parse("package:" + pkg));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void openSystemSettings(PluginCall call) {
        String panel = call.getString("panel", "main");
        try {
            String action = Settings.ACTION_SETTINGS;
            if ("wifi".equals(panel)) action = Settings.ACTION_WIFI_SETTINGS;
            else if ("bt".equals(panel)) action = Settings.ACTION_BLUETOOTH_SETTINGS;
            else if ("display".equals(panel)) action = Settings.ACTION_DISPLAY_SETTINGS;
            else if ("sound".equals(panel)) action = Settings.ACTION_SOUND_SETTINGS;
            else if ("storage".equals(panel)) action = Settings.ACTION_INTERNAL_STORAGE_SETTINGS;
            else if ("battery".equals(panel)) action = Intent.ACTION_POWER_USAGE_SUMMARY;
            else if ("home".equals(panel)) action = Settings.ACTION_HOME_SETTINGS;
            Intent i = new Intent(action);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void toggleTorch(PluginCall call) {
        boolean next = !torchOn;
        if (call.hasOption("state")) next = Boolean.TRUE.equals(call.getBoolean("state", next));
        boolean success = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
                if (cm != null) {
                    for (String id : cm.getCameraIdList()) {
                        Boolean hasFlash = cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                        if (Boolean.TRUE.equals(hasFlash)) {
                            cm.setTorchMode(id, next);
                            torchOn = next;
                            success = true;
                            break;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("on", torchOn);
        ret.put("ok", success);
        call.resolve(ret);
    }

    @PluginMethod
    public void getSystemStatus(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            IntentFilter ifilter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
            Intent bat = getContext().registerReceiver(null, ifilter);
            int level = bat != null ? bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) : 100;
            int scale = bat != null ? bat.getIntExtra(BatteryManager.EXTRA_SCALE, 100) : 100;
            int status = bat != null ? bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1) : -1;
            int tempTenths = bat != null ? bat.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 300) : 300;
            int pct = (scale > 0) ? Math.round((level * 100f) / scale) : 100;
            boolean charging = (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);

            // RAM telemetry
            ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            long ramTotalGb = 0, ramAvailGb = 0;
            int ramUsedPct = 0;
            if (am != null) {
                am.getMemoryInfo(mi);
                ramTotalGb = Math.round(mi.totalMem / (1024.0 * 1024.0 * 1024.0));
                ramAvailGb = Math.round(mi.availMem / (1024.0 * 1024.0 * 1024.0));
                if (mi.totalMem > 0) {
                    ramUsedPct = (int) Math.round(((mi.totalMem - mi.availMem) * 100.0) / mi.totalMem);
                }
            }

            // Storage telemetry
            StatFs stat = new StatFs(Environment.getDataDirectory().getPath());
            long totalBytes = stat.getTotalBytes();
            long freeBytes = stat.getAvailableBytes();
            int storageFreeGb = (int) Math.round(freeBytes / (1024.0 * 1024.0 * 1024.0));
            int storageTotalGb = (int) Math.round(totalBytes / (1024.0 * 1024.0 * 1024.0));
            int storageUsedPct = totalBytes > 0 ? (int) Math.round(((totalBytes - freeBytes) * 100.0) / totalBytes) : 0;

            ret.put("battery", pct);
            ret.put("charging", charging);
            ret.put("tempC", Math.round(tempTenths / 10.0 * 10.0) / 10.0);
            ret.put("ramUsedPct", ramUsedPct);
            ret.put("ramAvailGb", ramAvailGb);
            ret.put("ramTotalGb", ramTotalGb);
            ret.put("storageFreeGb", storageFreeGb);
            ret.put("storageTotalGb", storageTotalGb);
            ret.put("storageUsedPct", storageUsedPct);
            ret.put("device", Build.MANUFACTURER + " " + Build.MODEL);
            ret.put("sdk", Build.VERSION.SDK_INT);
            ret.put("torchOn", torchOn);
        } catch (Exception ignored) {}
        call.resolve(ret);
    }

    @PluginMethod
    public void triggerHaptic(PluginCall call) {
        String style = call.getString("style", "light");
        try {
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    int ms = "heavy".equals(style) ? 24 : ("medium".equals(style) ? 13 : 7);
                    int amp = "heavy".equals(style) ? 190 : ("medium".equals(style) ? 115 : 55);
                    v.vibrate(VibrationEffect.createOneShot(ms, amp));
                } else {
                    v.vibrate(10);
                }
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void setEcosystemTheme(PluginCall call) {
        String themeJson = call.getString("themeJson", "{}");
        try {
            SharedPreferences sp = getContext().getSharedPreferences(THEME_PREFS, Context.MODE_PRIVATE);
            sp.edit().putString("theme_json", themeJson).apply();
            Intent b = new Intent("com.suraj.oscore.THEME_CHANGED");
            b.putExtra("themeJson", themeJson);
            getContext().sendBroadcast(b);
        } catch (Exception ignored) {}
        call.resolve();
    }

    private String drawableToBase64(Drawable d, int sizePx) {
        try {
            Bitmap bmp;
            if (d instanceof BitmapDrawable && ((BitmapDrawable) d).getBitmap() != null) {
                bmp = Bitmap.createScaledBitmap(((BitmapDrawable) d).getBitmap(), sizePx, sizePx, true);
            } else {
                bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
                Canvas c = new Canvas(bmp);
                d.setBounds(0, 0, c.getWidth(), c.getHeight());
                d.draw(c);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 85, baos);
            return "data:image/png;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return "";
        }
    }
}
