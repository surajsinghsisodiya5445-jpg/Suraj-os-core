package com.suraj.oscore;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static volatile boolean isLauncherForeground = false;
    private BroadcastReceiver packageReceiver = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        OsCorePlugin.installCrashHandler(this);
        registerPlugin(OsCorePlugin.class);
        super.onCreate(savedInstanceState);

        setupEdgeToEdgeWallpaperWindow();
        applyTransparentWebView();
        registerPackageWatcher();
        installSystemBackBridge();
    }

    private void setupEdgeToEdgeWallpaperWindow() {
        try {
            Window w = getWindow();
            w.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER);
            WindowCompat.setDecorFitsSystemWindows(w, false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                w.setStatusBarColor(Color.TRANSPARENT);
                w.setNavigationBarColor(Color.TRANSPARENT);
            }
        } catch (Exception e) {
            OsCorePlugin.logNativeError(this, "MainActivity.window", e);
        }
    }

    private void applyTransparentWebView() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
                getBridge().getWebView().setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
            }
        } catch (Exception e) {
            OsCorePlugin.logNativeError(this, "MainActivity.webview", e);
        }
    }

    private void installSystemBackBridge() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                try {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(
                            "(function(){try{return typeof window.__coreHandleSystemBack==='function'?window.__coreHandleSystemBack():'home';}catch(e){return 'home';}})();",
                            null
                        );
                    }
                } catch (Exception e) {
                    OsCorePlugin.logNativeError(MainActivity.this, "MainActivity.back", e);
                }
                // Launcher NEVER finishes on Back press!
            }
        });
    }

    private void registerPackageWatcher() {
        try {
            packageReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    OsCorePlugin.invalidateIconCache(MainActivity.this);
                    runOnUiThread(() -> {
                        try {
                            if (!isFinishing() && !isDestroyed() && getBridge() != null && getBridge().getWebView() != null) {
                                getBridge().getWebView().evaluateJavascript(
                                    "(function(){try{if(typeof window.__coreOnPackagesChanged==='function')window.__coreOnPackagesChanged();}catch(e){}})();",
                                    null
                                );
                            }
                        } catch (Exception ignored) {}
                    });
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_PACKAGE_ADDED);
            filter.addAction(Intent.ACTION_PACKAGE_REMOVED);
            filter.addAction(Intent.ACTION_PACKAGE_REPLACED);
            filter.addAction(Intent.ACTION_PACKAGE_CHANGED);
            filter.addDataScheme("package");
            ContextCompat.registerReceiver(this, packageReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        } catch (Exception e) {
            OsCorePlugin.logNativeError(this, "MainActivity.pkgReceiver", e);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // Pressing Home button from anywhere smoothly returns Core OS to Home Page 0
        runOnUiThread(() -> {
            try {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(
                        "(function(){try{if(typeof window.__coreOnHomePress==='function')window.__coreOnHomePress();}catch(e){}})();",
                        null
                    );
                }
            } catch (Exception ignored) {}
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        isLauncherForeground = true;
        applyTransparentWebView();
    }

    @Override
    public void onPause() {
        isLauncherForeground = false;
        super.onPause();
    }

    @Override
    public void onDestroy() {
        if (packageReceiver != null) {
            try { unregisterReceiver(packageReceiver); } catch (Exception ignored) {}
            packageReceiver = null;
        }
        super.onDestroy();
    }
}
