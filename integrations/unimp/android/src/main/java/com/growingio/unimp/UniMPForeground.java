package com.growingio.unimp;

import android.app.Activity;
import android.app.Application;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.SystemClock;
import com.growingio.android.sdk.LibraryGioModule;
import com.growingio.android.sdk.TrackerContext;
import com.growingio.android.sdk.UniMPTrackerAccess;
import com.growingio.android.sdk.track.providers.SessionProvider;
import com.growingio.android.sdk.track.providers.TrackerLifecycleProvider;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.WeakHashMap;

/** Connects real UniMP Activity visibility to the single host tracker. */
public final class UniMPForeground {
    private static final String CONTAINER = "io.dcloud.feature.sdk.DCUniMPActivity";
    private static final Map<Activity, Container> containers = new WeakHashMap<>();
    private static final Map<IBinder, GuestStart> pendingStarts = new LinkedHashMap<>();
    private static boolean installed;
    private static boolean trackerReady;
    private static volatile UniMPSessionProvider session;

    private UniMPForeground() {}

    /** Install from Application startup in each UniMP process, before its first Activity. */
    public static synchronized void install(Application application) {
        if (installed) return;
        application.registerActivityLifecycleCallbacks(new GuestActivities(application));
        installed = true;
    }

    /** Add this component to the host tracker configuration before initializing the SDK. */
    public static LibraryGioModule trackerModule() {
        return new LibraryGioModule() {
            @Override protected void setupProviders(
                    Map<Class<? extends TrackerLifecycleProvider>, TrackerLifecycleProvider> providers) {
                if (UniMPTrackerAccess.supported()) providers.put(SessionProvider.class, new UniMPSessionProvider());
            }
        };
    }

    static synchronized void attach(UniMPSessionProvider provider) {
        session = provider;
        trackerReady = false;
    }

    static synchronized void detach(UniMPSessionProvider provider) {
        if (session == provider) {
            session = null;
            trackerReady = false;
        }
    }

    static synchronized void activate(TrackerContext context) {
        if (session == null || trackerReady || context.getProvider(SessionProvider.class) != session) return;
        trackerReady = true;
        for (Map.Entry<IBinder, GuestStart> entry : pendingStarts.entrySet()) {
            GuestStart start = entry.getValue();
            session.guestActivity(entry.getKey(), start.pid, true, start.elapsed, start.wallTime);
        }
        pendingStarts.clear();
    }

    static synchronized void report(IBinder token, int pid, boolean started) {
        long elapsed = SystemClock.elapsedRealtime();
        long wallTime = System.currentTimeMillis();
        if (trackerReady) {
            session.guestActivity(token, pid, started, elapsed, wallTime);
            return;
        }
        // Android can route a Provider call before Application.onCreate initializes the tracker.
        if (started) {
            Iterator<IBinder> pending = pendingStarts.keySet().iterator();
            while (pending.hasNext()) if (!pending.next().isBinderAlive()) pending.remove();
            if (!pendingStarts.containsKey(token)) pendingStarts.put(token, new GuestStart(pid, elapsed, wallTime));
        } else {
            GuestStart previous = pendingStarts.get(token);
            if (previous != null && previous.pid == pid) pendingStarts.remove(token);
        }
    }

    static boolean isContainer(Activity activity) {
        for (Class<?> type = activity.getClass(); type != null; type = type.getSuperclass()) {
            if (CONTAINER.equals(type.getName())) return true;
        }
        return false;
    }

    static synchronized IBinder containerToken(Activity activity) {
        Container container = containers.get(activity);
        if (container == null) {
            container = new Container();
            containers.put(activity, container);
        }
        return container.token;
    }

    static synchronized String knownOpening(Activity activity) {
        Container container = containers.get(activity);
        return container == null ? null : container.openingId;
    }

    static synchronized void rememberOpening(Activity activity, String openingId) {
        Container container = containers.get(activity);
        if (container != null && container.openingId == null) container.openingId = openingId;
    }

    private static final class Container {
        final IBinder token = new Binder();
        String openingId;
    }

    private static final class GuestStart {
        final int pid;
        final long elapsed;
        final long wallTime;

        GuestStart(int pid, long elapsed, long wallTime) {
            this.pid = pid;
            this.elapsed = elapsed;
            this.wallTime = wallTime;
        }
    }

    private static final class GuestActivities implements Application.ActivityLifecycleCallbacks {
        private final Application application;
        private final Uri uri;
        private final Map<Activity, IBinder> started = new IdentityHashMap<>();

        GuestActivities(Application application) {
            this.application = application;
            uri = Uri.parse("content://" + application.getPackageName() + BridgeProvider.SUFFIX);
        }

        @Override public void onActivityStarted(Activity activity) {
            if (session != null || !isContainer(activity) || started.containsKey(activity)) return;
            IBinder token = new Binder();
            started.put(activity, token);
            report(token, true);
        }

        @Override public void onActivityStopped(Activity activity) {
            IBinder token = started.remove(activity);
            if (token != null) report(token, false);
        }

        @Override public void onActivityDestroyed(Activity activity) { onActivityStopped(activity); }
        @Override public void onActivityCreated(Activity activity, Bundle state) {}
        @Override public void onActivityResumed(Activity activity) {}
        @Override public void onActivityPaused(Activity activity) {}
        @Override public void onActivitySaveInstanceState(Activity activity, Bundle state) {}

        private void report(IBinder token, boolean visible) {
            Bundle state = new Bundle();
            state.putBinder("source", token);
            state.putBoolean("started", visible);
            // Queue the receipt before JS resumes. This Provider call does not await SDK work.
            try { application.getContentResolver().call(uri, "foreground", null, state); }
            catch (RuntimeException hostUnavailable) { /* A dead host has no retained Activity count. */ }
        }
    }
}
