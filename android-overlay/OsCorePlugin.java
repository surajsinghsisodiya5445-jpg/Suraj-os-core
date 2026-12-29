package com.suraj.oscore;

import android.app.ActivityManager;
import android.app.role.RoleManager;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.LruCache;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "OsCore")
public class OsCorePlugin extends Plugin {
    private final ExecutorService ioExec = Executors.newFixedThreadPool(2);
    private static final LruCache<String, String> ICON_MEM_CACHE = new LruCache<>(180);
    private static final Object ERR_LOCK = new Object();
    private static final String ERR_PREFS = "oscore_error_logs";
    private static final String ERR_KEY = "error_logs_json";
    private static final int ERR_MAX_ITEMS = 40;
    private static volatile boolean crashHandlerInstalled = false;
    private static Thread.UncaughtExceptionHandler prevCrashHandler = null;

    private boolean torchOn = false;
    private String backCameraId = null;

    public static void invalidateIconCache(Context ctx) {
        ICON_MEM_CACHE.evictAll();
        if (ctx == null) return;
        try {
            File dir = new File(ctx.getCacheDir(), "core_icons_v1");
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f != null && f.isFile()) f.delete();
                }
            }
        } catch (Exception ignored) {}
    }

    public static void installCrashHandler(Context ctx) {
        if (ctx == null || crashHandlerInstalled) return;
        final Context appCtx = ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
        synchronized (ERR_LOCK) {
            if (crashHandlerInstalled) return;
            prevCrashHandler = Thread.getDefaultUncaughtExceptionHandler();
            crashHandlerInstalled = true;
            Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
                try {
                    String tName = (thread != null && thread.getName() != null) ? thread.getName() : "unknown";
                    logNativeError(appCtx, "CRASH:" + tName, ex, true);
                } catch (Throwable ignored) {}
                if (prevCrashHandler != null) {
                    prevCrashHandler.uncaughtException(thread, ex);
                }
            });
        }
    }

    public static void logNativeError(Context ctx, String tag, Throwable t) {
        logNativeError(ctx, tag, t, false);
    }

    public static void logNativeError(Context ctx, String tag, Throwable t, boolean syncCommit) {
        if (ctx == null || t == null) return;
        final Context appCtx = ctx.getApplicationContext() != null ? ctx.getApplicationContext() : ctx;
        synchronized (ERR_LOCK) {
            try {
                SharedPreferences sp = appCtx.getSharedPreferences(ERR_PREFS, Context.MODE_PRIVATE);
                String raw = sp.getString(ERR_KEY, "[]");
                JSONArray oldArr;
                try {
                    oldArr = new JSONArray((raw != null && !raw.isEmpty()) ? raw : "[]");
                } catch (Exception parseEx) {
                    oldArr = new JSONArray();
                }

                String safeTag = (tag != null && !tag.trim().isEmpty()) ? tag.trim() : "JAVA";
                if (safeTag.length() > 48) safeTag = safeTag.substring(0, 48);

                String rawMsg = t.getClass().getSimpleName()
                    + (t.getMessage() != null && !t.getMessage().isEmpty() ? (": " + t.getMessage()) : "");
                if (rawMsg.length() > 260) rawMsg = rawMsg.substring(0, 260);

                StringBuilder detailSb = new StringBuilder();
                StackTraceElement[] frames = t.getStackTrace();
                if (frames != null) {
                    int hits = 0;
                    for (StackTraceElement el : frames) {
                        if (el == null) continue;
                        String cn = el.getClassName() != null ? el.getClassName() : "";
                        if (cn.startsWith("com.suraj.oscore.")) {
                            if (detailSb.length() > 0) detailSb.append(" | ");
                            detailSb.append(cn.replace("com.suraj.oscore.", ""))
                                    .append(".").append(el.getMethodName())
                                    .append(":").append(el.getLineNumber());
                            hits++;
                            if (hits >= 3) break;
                        }
                    }
                    if (hits == 0 && frames.length > 0 && frames[0] != null) {
                        detailSb.append(frames[0].getClassName())
                                .append(".").append(frames[0].getMethodName())
                                .append(":").append(frames[0].getLineNumber());
                    }
                }
                String detail = detailSb.toString();
                if (detail.length() > 260) detail = detail.substring(0, 260);

                long now = System.currentTimeMillis();
                if (oldArr.length() > 0) {
                    JSONObject top = oldArr.optJSONObject(0);
                    if (top != null
                        && safeTag.equals(top.optString("tag", ""))
                        && rawMsg.equals(top.optString("msg", ""))
                        && (now - top.optLong("ts", 0L)) < 10_000L) {
                        top.put("count", top.optInt("count", 1) + 1);
                        top.put("ts", now);
                        SharedPreferences.Editor ed = sp.edit().putString(ERR_KEY, oldArr.toString());
                        if (syncCommit) ed.commit(); else ed.apply();
                        return;
                    }
                }

                JSONObject entry = new JSONObject();
                entry.put("ts", now);
                entry.put("source", "JAVA");
                entry.put("tag", safeTag);
                entry.put("msg", rawMsg);
                entry.put("detail", detail);
                entry.put("count", 1);

                JSONArray nextArr = new JSONArray();
                nextArr.put(entry);
                int copyLen = Math.min(oldArr.length(), ERR_MAX_ITEMS - 1);
                for (int i = 0; i < copyLen; i++) {
                    JSONObject item = oldArr.optJSONObject(i);
                    if (item != null) nextArr.put(item);
                }

                SharedPreferences.Editor ed = sp.edit().putString(ERR_KEY, nextArr.toString());
                if (syncCommit) ed.commit(); else ed.apply();
            } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void handleOnDestroy() {
        ioExec.shutdownNow();
        super.handleOnDestroy();
    }

    // ===== 1. FAST METADATA-ONLY INSTALLED APPS SCAN (~25ms for 200+ apps!) =====
    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        ioExec.execute(() -> {
            JSArray appsArr = new JSArray();
            try {
                PackageManager pm = getContext().getPackageManager();
                String myPkg = getContext().getPackageName();
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);

                List<ResolveInfo> resolved = pm.queryIntentActivities(mainIntent, 0);
                List<AppMeta> list = new ArrayList<>();
                Set<String> seen = new HashSet<>();

                if (resolved != null) {
                    for (ResolveInfo ri : resolved) {
                        if (ri == null || ri.activityInfo == null) continue;
                        String pkg = ri.activityInfo.packageName;
                        String act = ri.activityInfo.name;
                        if (pkg == null || pkg.equals(myPkg)) continue;
                        String uniqueKey = pkg + "/" + act;
                        if (seen.contains(uniqueKey)) continue;
                        seen.add(uniqueKey);

                        CharSequence lblCs = ri.loadLabel(pm);
                        String label = (lblCs != null && lblCs.length() > 0) ? lblCs.toString().trim() : pkg;

                        boolean isSystem = false;
                        long verCode = 0L;
                        try {
                            PackageInfo pi = pm.getPackageInfo(pkg, 0);
                            if (pi != null) {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) verCode = pi.getLongVersionCode();
                                else verCode = pi.versionCode;
                                if (pi.applicationInfo != null) {
                                    isSystem = (pi.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                                }
                            }
                        } catch (Exception ignored) {}

                        boolean isCustom = isSurajCustomApp(pkg, label);
                        list.add(new AppMeta(pkg, act, label, verCode, isSystem, isCustom));
                    }
                }

                Collections.sort(list, (a, b) -> a.label.compareToIgnoreCase(b.label));

                for (AppMeta m : list) {
                    JSObject o = new JSObject();
                    o.put("packageName", m.pkg);
                    o.put("activityName", m.act);
                    o.put("label", m.label);
                    o.put("versionCode", m.verCode);
                    o.put("isSystem", m.isSystem);
                    o.put("isCustom", m.isCustom);
                    appsArr.put(o);
                }
            } catch (Exception e) {
                logNativeError(getContext(), "getInstalledApps", e);
            }

            JSObject ret = new JSObject();
            ret.put("apps", appsArr);
            call.resolve(ret);
        });
    }

    private boolean isSurajCustomApp(String pkg, String label) {
        String p = pkg != null ? pkg.toLowerCase(Locale.US) : "";
        String l = label != null ? label.toLowerCase(Locale.US) : "";
        if (p.startsWith("com.suraj.")) return true;
        return p.contains("wpphone") || p.contains("starwaves") || p.contains("newstar")
            || p.contains("printvault") || p.contains("aetheria") || p.contains("newcinema")
            || l.contains("new star waves") || l.contains("printvault") || l.contains("aetheria")
            || l.contains("suraj gane");
    }

    private static class AppMeta {
        final String pkg, act, label;
        final long verCode;
        final boolean isSystem, isCustom;
        AppMeta(String pkg, String act, String label, long verCode, boolean isSystem, boolean isCustom) {
            this.pkg = pkg; this.act = act; this.label = label;
            this.verCode = verCode; this.isSystem = isSystem; this.isCustom = isCustom;
        }
    }

    // ===== 2. TWO-STAGE BATCHED ICON LOADER WITH DISK + LRU MEMORY CACHE =====
    @PluginMethod
    public void getAppIcons(PluginCall call) {
        JSArray pkgs = call.getArray("packages");
        if (pkgs == null || pkgs.length() == 0) {
            JSObject ret = new JSObject();
            ret.put("icons", new JSObject());
            call.resolve(ret);
            return;
        }
        final List<String> reqPkgs = new ArrayList<>();
        for (int i = 0; i < pkgs.length(); i++) {
            String p = pkgs.optString(i, "");
            if (p != null && !p.isEmpty()) reqPkgs.add(p);
        }

        ioExec.execute(() -> {
            JSObject iconsMap = new JSObject();
            PackageManager pm = getContext().getPackageManager();
            File cacheDir = new File(getContext().getCacheDir(), "core_icons_v1");
            if (!cacheDir.exists()) cacheDir.mkdirs();

            for (String pkg : reqPkgs) {
                try {
                    String cached = ICON_MEM_CACHE.get(pkg);
                    if (cached != null) {
                        iconsMap.put(pkg, cached);
                        continue;
                    }
                    String safeFile = pkg.replaceAll("[^a-zA-Z0-9._-]", "_") + ".png";
                    File diskFile = new File(cacheDir, safeFile);
                    byte[] pngBytes = null;

                    if (diskFile.exists() && diskFile.length() > 32 && diskFile.length() < 120_000) {
                        pngBytes = readFileBytes(diskFile);
                    }
                    if (pngBytes == null) {
                        Drawable d = pm.getApplicationIcon(pkg);
                        Bitmap bmp = drawableToBitmap(d, 96);
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        bmp.compress(Bitmap.CompressFormat.PNG, 92, baos);
                        pngBytes = baos.toByteArray();
                        bmp.recycle();
                        try (FileOutputStream fos = new FileOutputStream(diskFile)) {
                            fos.write(pngBytes);
                        } catch (Exception ignored) {}
                    }
                    if (pngBytes != null && pngBytes.length > 0) {
                        String dataUri = "data:image/png;base64," + Base64.encodeToString(pngBytes, Base64.NO_WRAP);
                        ICON_MEM_CACHE.put(pkg, dataUri);
                        iconsMap.put(pkg, dataUri);
                    }
                } catch (Exception ignored) {}
            }
            JSObject ret = new JSObject();
            ret.put("icons", iconsMap);
            call.resolve(ret);
        });
    }

    private byte[] readFileBytes(File f) {
        try (FileInputStream fis = new FileInputStream(f); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int r;
            while ((r = fis.read(buf)) != -1) bos.write(buf, 0, r);
            return bos.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private Bitmap drawableToBitmap(Drawable drawable, int sizePx) {
        if (drawable instanceof BitmapDrawable) {
            Bitmap src = ((BitmapDrawable) drawable).getBitmap();
            if (src != null) {
                return Bitmap.createScaledBitmap(src, sizePx, sizePx, true);
            }
        }
        Bitmap bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        drawable.setBounds(0, 0, sizePx, sizePx);
        drawable.draw(canvas);
        return bitmap;
    }

    // ===== 3. LAUNCH / APP INFO / UNINSTALL =====
    @PluginMethod
    public void launchApp(PluginCall call) {
        String pkg = call.getString("packageName", "");
        String act = call.getString("activityName", "");
        if (pkg == null || pkg.trim().isEmpty()) {
            call.reject("packageName required");
            return;
        }
        try {
            PackageManager pm = getContext().getPackageManager();
            Intent intent = null;
            if (act != null && !act.trim().isEmpty()) {
                intent = new Intent(Intent.ACTION_MAIN);
                intent.addCategory(Intent.CATEGORY_LAUNCHER);
                intent.setComponent(new ComponentName(pkg.trim(), act.trim()));
            } else {
                intent = pm.getLaunchIntentForPackage(pkg.trim());
            }
            if (intent == null) intent = pm.getLaunchIntentForPackage(pkg.trim());
            if (intent == null) {
                call.reject("App cannot be launched");
                return;
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("launched", true);
            call.resolve(ret);
        } catch (Exception e) {
            logNativeError(getContext(), "launchApp:" + pkg, e);
            call.reject("Launch failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openAppInfo(PluginCall call) {
        String pkg = call.getString("packageName", "");
        if (pkg == null || pkg.trim().isEmpty()) { call.reject("packageName required"); return; }
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg.trim()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            logNativeError(getContext(), "openAppInfo", e);
            call.reject("Could not open app info");
        }
    }

    @PluginMethod
    public void uninstallApp(PluginCall call) {
        String pkg = call.getString("packageName", "");
        if (pkg == null || pkg.trim().isEmpty()) { call.reject("packageName required"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg.trim()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            logNativeError(getContext(), "uninstallApp", e);
            call.reject("Could not start uninstall");
        }
    }

    // ===== 4. DEFAULT HOME LAUNCHER ROLE CHECK & REQUEST =====
    @PluginMethod
    public void isDefaultLauncher(PluginCall call) {
        boolean isDef = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                RoleManager rm = (RoleManager) getContext().getSystemService(Context.ROLE_SERVICE);
                if (rm != null) isDef = rm.isRoleHeld(RoleManager.ROLE_HOME);
            } else {
                Intent i = new Intent(Intent.ACTION_MAIN);
                i.addCategory(Intent.CATEGORY_HOME);
                ResolveInfo ri = getContext().getPackageManager().resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY);
                if (ri != null && ri.activityInfo != null) {
                    isDef = getContext().getPackageName().equals(ri.activityInfo.packageName);
                }
            }
        } catch (Exception e) {
            logNativeError(getContext(), "isDefaultLauncher", e);
        }
        JSObject ret = new JSObject();
        ret.put("isDefault", isDef);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestDefaultLauncher(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                RoleManager rm = (RoleManager) getContext().getSystemService(Context.ROLE_SERVICE);
                if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_HOME) && !rm.isRoleHeld(RoleManager.ROLE_HOME)) {
                    Intent roleIntent = rm.createRequestRoleIntent(RoleManager.ROLE_HOME);
                    getActivity().startActivityForResult(roleIntent, 4091);
                    JSObject ret = new JSObject();
                    ret.put("mode", "role_prompt");
                    call.resolve(ret);
                    return;
                }
            }
            Intent settingsIntent = new Intent(Settings.ACTION_HOME_SETTINGS);
            settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(settingsIntent);
            JSObject ret = new JSObject();
            ret.put("mode", "home_settings");
            call.resolve(ret);
        } catch (Exception e) {
            logNativeError(getContext(), "requestDefaultLauncher", e);
            call.reject("Could not open default launcher selector");
        }
    }

    // ===== 5. SYSTEM PULSE (Battery, RAM, Network, Ringer) & QUICK HARDWARE =====
    @PluginMethod
    public void getSystemPulse(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Intent bat = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int level = -1, scale = 100, status = -1;
            if (bat != null) {
                level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                scale = Math.max(1, bat.getIntExtra(BatteryManager.EXTRA_SCALE, 100));
                status = bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            }
            int pct = level >= 0 ? Math.round((level * 100f) / scale) : -1;
            boolean charging = (status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
            ret.put("batteryPct", pct);
            ret.put("charging", charging);

            ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                ret.put("ramAvailMb", Math.round(mi.availMem / (1024f * 1024f)));
                ret.put("ramTotalMb", Math.round(mi.totalMem / (1024f * 1024f)));
            }

            String net = "Offline";
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network nw = cm.getActiveNetwork();
                NetworkCapabilities nc = nw != null ? cm.getNetworkCapabilities(nw) : null;
                if (nc != null) {
                    if (nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) net = "Wi-Fi";
                    else if (nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) net = "5G/Mobile";
                    else net = "Online";
                }
            }
            ret.put("network", net);

            AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (audio != null) {
                int rm = audio.getRingerMode();
                ret.put("ringerMode", rm == AudioManager.RINGER_MODE_SILENT ? "Silent"
                    : (rm == AudioManager.RINGER_MODE_VIBRATE ? "Vibrate" : "Ring"));
            }
            ret.put("torchOn", torchOn);
        } catch (Exception e) {
            logNativeError(getContext(), "getSystemPulse", e);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void toggleFlashlight(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
                if (cm != null) {
                    if (backCameraId == null) {
                        for (String id : cm.getCameraIdList()) {
                            CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                            Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                            Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                            if (Boolean.TRUE.equals(hasFlash) && facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                                backCameraId = id;
                                break;
                            }
                        }
                    }
                    if (backCameraId != null) {
                        torchOn = !torchOn;
                        cm.setTorchMode(backCameraId, torchOn);
                    }
                }
            }
        } catch (Exception e) {
            torchOn = false;
            logNativeError(getContext(), "toggleFlashlight", e);
        }
        JSObject ret = new JSObject();
        ret.put("torchOn", torchOn);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSystemPanel(PluginCall call) {
        String panel = call.getString("panel", "settings");
        try {
            Intent intent;
            if ("wifi".equals(panel)) intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
            else if ("bluetooth".equals(panel)) intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            else if ("display".equals(panel)) intent = new Intent(Settings.ACTION_DISPLAY_SETTINGS);
            else if ("sound".equals(panel)) intent = new Intent(Settings.ACTION_SOUND_SETTINGS);
            else if ("wallpaper".equals(panel)) intent = new Intent(Intent.ACTION_SET_WALLPAPER);
            else intent = new Intent(Settings.ACTION_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            logNativeError(getContext(), "openSystemPanel:" + panel, e);
            call.reject("Could not open panel");
        }
    }

    // ===== 6. SAFE DOWNLOADS EXPORT & ERROR LOG ENDPOINTS =====
    @PluginMethod
    public void saveExportFile(PluginCall call) {
        String fileName = call.getString("fileName", "core-os-backup.json");
        String content = call.getString("content", "");
        String mimeType = call.getString("mimeType", "application/json");
        if (fileName == null || fileName.contains("/") || fileName.contains("\\") || fileName.contains("..")) {
            fileName = "core-os-backup.json";
        }
        final String safeName = fileName;
        final String safeMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "text/plain";
        final byte[] data = (content != null ? content : "").getBytes(StandardCharsets.UTF_8);

        ioExec.execute(() -> {
            String savedLoc = "";
            boolean ok = false;
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    cv.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri != null) {
                        try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
                            if (os != null) {
                                os.write(data);
                                os.flush();
                                ok = true;
                                savedLoc = "Downloads/" + safeName;
                            }
                        }
                    }
                } else {
                    File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
                    if (dir != null && !dir.exists()) dir.mkdirs();
                    File out = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(out)) {
                        fos.write(data);
                        fos.flush();
                        ok = true;
                        savedLoc = out.getName();
                    }
                }
            } catch (Exception e) {
                logNativeError(getContext(), "saveExportFile", e);
            }
            JSObject ret = new JSObject();
            ret.put("saved", ok);
            ret.put("location", savedLoc);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getErrorLogs(PluginCall call) {
        ioExec.execute(() -> {
            String logsJson = "[]";
            String appVersion = "1.0";
            long versionCode = 1L;
            try {
                SharedPreferences sp = getContext().getSharedPreferences(ERR_PREFS, Context.MODE_PRIVATE);
                logsJson = sp.getString(ERR_KEY, "[]");
                if (logsJson == null || logsJson.trim().isEmpty()) logsJson = "[]";
            } catch (Exception ignored) {
                logsJson = "[]";
            }
            try {
                PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                if (pi != null) {
                    if (pi.versionName != null) appVersion = pi.versionName;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) versionCode = pi.getLongVersionCode();
                    else versionCode = pi.versionCode;
                }
            } catch (Exception ignored) {}
            String device = Build.MANUFACTURER + " " + Build.MODEL + " | Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")";
            JSObject ret = new JSObject();
            ret.put("logsJson", logsJson);
            ret.put("appVersion", appVersion);
            ret.put("versionCode", versionCode);
            ret.put("deviceInfo", device);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void clearErrorLogs(PluginCall call) {
        synchronized (ERR_LOCK) {
            try {
                SharedPreferences sp = getContext().getSharedPreferences(ERR_PREFS, Context.MODE_PRIVATE);
                sp.edit().remove(ERR_KEY).apply();
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }
}
