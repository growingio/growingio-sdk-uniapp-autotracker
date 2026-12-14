package com.growingio.unimp.demo;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.Application;
import android.content.Context;
import android.os.Build;
import android.os.Process;

import com.growingio.android.database.DatabaseLibraryModule;
import com.growingio.android.json.JsonLibraryModule;
import com.growingio.android.sdk.CoreConfiguration;
import com.growingio.android.sdk.Tracker;
import com.growingio.android.sdk.TrackerContext;
import com.growingio.android.sdk.track.providers.TrackerLifecycleProviderFactory;
import com.growingio.android.uniapp.GrowingUniAppPlugin;
import com.growingio.android.uniapp.UniAppLibraryGioModule;
import com.growingio.android.urlconnection.UrlConnectionGioModule;

import java.util.Collections;
import java.util.List;

/** Uses the host Android Tracker together with GrowingUniAppPlugin (:growingio-uniapp). */
public final class DemoAnalytics {
    public static final String GUEST_APP_ID = "__UNI__834057E";
    public static final String WGT_FILE = "gio-unimp-android.wgt";
    private static final String ACCOUNT_ID = "gio-unimp-android";
    private static final String DATA_SOURCE_ID = "unimp-android";
    private static final String COLLECTOR = "http://127.0.0.1:18799";
    private static Tracker tracker;
    private static boolean collecting = true;
    private static boolean identityWrite = true;

    private DemoAnalytics() {}

    public static boolean isMainProcess(Context context) {
        if (Build.VERSION.SDK_INT >= 28) {
            return context.getPackageName().equals(Application.getProcessName());
        }
        ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        List<ActivityManager.RunningAppProcessInfo> processes =
                manager == null ? null : manager.getRunningAppProcesses();
        if (processes == null) return false;
        for (ActivityManager.RunningAppProcessInfo process : processes) {
            if (process.pid == Process.myPid()) {
                return context.getPackageName().equals(process.processName);
            }
        }
        return false;
    }

    public static boolean initialize(Context context) {
        if (!isMainProcess(context)) return false;
        if (tracker != null) return true;

        // Precompiled AAR hosts that need guest identity writes must register UniAppLibraryGioModule.
        CoreConfiguration config = new CoreConfiguration(ACCOUNT_ID, ACCOUNT_ID)
                .setDataSourceId(DATA_SOURCE_ID)
                .setDataCollectionServerHost(COLLECTOR)
                .setDataCollectionEnabled(collecting)
                .setDataUploadInterval(1)
                .setIdMappingEnabled(true)
                .setDebugEnabled(false)
                .addPreloadComponent(new DatabaseLibraryModule())
                .addPreloadComponent(new JsonLibraryModule())
                .addPreloadComponent(new UrlConnectionGioModule())
                .addPreloadComponent(new UniAppLibraryGioModule());
        TrackerLifecycleProviderFactory.create().createConfigurationProviderWithConfig(config, Collections.emptyMap());
        Tracker host = new Tracker(context instanceof Activity ? context : context.getApplicationContext());
        if (!TrackerContext.initializedSuccessfully()) return false;
        GrowingUniAppPlugin.configure(Collections.singletonMap(GUEST_APP_ID, identityWrite));
        tracker = host;
        return true;
    }

    public static boolean isReady() {
        return tracker != null;
    }

    public static boolean isCollecting() {
        return collecting;
    }

    public static boolean isIdentityWriteEnabled() {
        return identityWrite;
    }

    public static void setDataCollection(boolean enabled) {
        tracker.setDataCollectionEnabled(enabled);
        collecting = enabled;
    }

    public static void setIdentityWrite(boolean enabled) {
        identityWrite = enabled;
        GrowingUniAppPlugin.configure(Collections.singletonMap(GUEST_APP_ID, enabled));
    }

    public static void setHostIdentity(boolean enabled) {
        if (enabled) {
            tracker.setLoginUserId("fixture-host", "fixture-key");
        } else {
            tracker.cleanLoginUserId();
        }
    }

    public static void trackHostEvent(String fixture) {
        tracker.trackCustomEvent("uni_mp_host_control", Collections.singletonMap("fixture", fixture));
    }

    public static void flush() {
        tracker.flushEvents();
    }
}
