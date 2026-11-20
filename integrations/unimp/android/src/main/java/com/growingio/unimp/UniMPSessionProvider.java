package com.growingio.unimp;

import android.app.Activity;
import android.os.Handler;
import android.os.IBinder;
import android.os.RemoteException;
import android.os.SystemClock;
import com.growingio.android.sdk.TrackerContext;
import com.growingio.android.sdk.track.TrackMainThread;
import com.growingio.android.sdk.track.events.TrackEventGenerator;
import com.growingio.android.sdk.track.listener.event.ActivityLifecycleEvent;
import com.growingio.android.sdk.track.providers.EventSenderProvider;
import com.growingio.android.sdk.track.providers.PersistentDataProvider;
import com.growingio.android.sdk.track.providers.SessionProvider;
import com.growingio.android.sdk.track.providers.TimingEventProvider;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;

/** Supplies the native session provider with application visibility across UniMP processes. */
final class UniMPSessionProvider extends SessionProvider {
    private static final long HANDOFF_DELAY_MS = 500;
    private final Set<Activity> hostActivities = Collections.newSetFromMap(new IdentityHashMap<>());
    private final Map<IBinder, GuestActivity> guestActivities = new HashMap<>();
    private final Runnable enterBackground = this::confirmBackground;
    private Handler track;
    private PersistentDataProvider persistence;
    private EventSenderProvider sender;
    private TimingEventProvider timing;
    private volatile boolean attached;
    private boolean foreground;
    private long lastStopAt;
    private long lastStopElapsed = -1;
    private long sessionIntervalMs;

    @Override public void setup(TrackerContext context) {
        super.setup(context);
        sessionIntervalMs = context.getConfigurationProvider().core().getSessionInterval() * 1000L;
        track = TrackMainThread.trackMain().getMainHandler();
        persistence = context.getProvider(PersistentDataProvider.class);
        sender = context.getProvider(EventSenderProvider.class);
        timing = context.getTimingEventProvider();
        attached = true;
        UniMPForeground.attach(this);
    }

    @Override public void shutdown() {
        attached = false;
        UniMPForeground.detach(this);
        track.removeCallbacks(enterBackground);
        track.post(() -> {
            for (GuestActivity guest : guestActivities.values()) guest.unlink();
            guestActivities.clear();
            hostActivities.clear();
        });
        super.shutdown();
    }

    @Override public void onActivityLifecycle(ActivityLifecycleEvent event) {
        Activity activity = event.getActivity();
        if (activity == null) return;
        long elapsed = SystemClock.elapsedRealtime();
        long wallTime = System.currentTimeMillis();
        switch (event.eventType) {
            case ON_STARTED:
                track.post(() -> {
                    if (active() && hostActivities.add(activity)) reconcile(elapsed, wallTime);
                });
                break;
            case ON_STOPPED:
            case ON_DESTROYED:
                track.post(() -> {
                    if (active() && hostActivities.remove(activity)) reconcile(elapsed, wallTime);
                });
                break;
            default:
                break;
        }
    }

    void guestActivity(IBinder token, int pid, boolean started, long elapsed, long wallTime) {
        track.post(() -> {
            if (!active()) return;
            GuestActivity guest = guestActivities.get(token);
            if (!started) {
                if (guest != null && pid == guest.pid) removeGuest(guest, elapsed, wallTime);
                return;
            }
            if (guest != null) return;
            GuestActivity incoming = new GuestActivity(token, pid);
            try { token.linkToDeath(incoming, 0); }
            catch (RemoteException alreadyDead) { return; }
            guestActivities.put(token, incoming);
            reconcile(elapsed, wallTime);
        });
    }

    private void removeGuest(GuestActivity guest, long elapsed, long wallTime) {
        if (!active() || guestActivities.get(guest.token) != guest) return;
        guestActivities.remove(guest.token);
        guest.unlink();
        reconcile(elapsed, wallTime);
    }

    private void reconcile(long elapsed, long wallTime) {
        int count = hostActivities.size() + guestActivities.size();
        if (count == 0) {
            if (foreground) {
                lastStopAt = wallTime;
                lastStopElapsed = elapsed;
                long remaining = HANDOFF_DELAY_MS - (SystemClock.elapsedRealtime() - elapsed);
                track.postDelayed(enterBackground, Math.max(0, remaining));
            }
            return;
        }
        track.removeCallbacks(enterBackground);
        if (foreground && lastStopElapsed >= 0 && elapsed - lastStopElapsed >= HANDOFF_DELAY_MS) markBackground();
        boolean returned = !foreground;
        if (returned) {
            if (lastStopElapsed < 0) {
                checkSessionIntervalAndSendVisit();
            } else if (elapsed - lastStopElapsed >= sessionIntervalMs) {
                refreshSessionId();
                generateVisit();
                persistence.setLatestPauseTime(wallTime);
            }
        }
        lastStopElapsed = -1;
        foreground = true;
        persistence.setActivityCount(count);
        if (returned) updateTimers(true);
    }

    private void confirmBackground() {
        if (!active() || !foreground || !hostActivities.isEmpty() || !guestActivities.isEmpty()) return;
        markBackground();
    }

    private void markBackground() {
        foreground = false;
        persistence.setActivityCount(0);
        persistence.setLatestPauseTime(lastStopAt);
        updateTimers(false);
        TrackEventGenerator.generateAppClosedEvent();
        sender.flush();
    }

    private boolean active() { return attached && TrackerContext.initializedSuccessfully(); }

    private void updateTimers(boolean visible) {
        if (timing == null) return;
        TrackMainThread.trackMain().runOnUiThread(() -> {
            if (!active()) return;
            timing.onActivityLifecycle(visible ? ActivityLifecycleEvent.createOnStartedEvent(null)
                    : ActivityLifecycleEvent.createOnStoppedEvent(null));
        });
    }

    private final class GuestActivity implements IBinder.DeathRecipient {
        final IBinder token;
        final int pid;

        GuestActivity(IBinder token, int pid) {
            this.token = token;
            this.pid = pid;
        }

        @Override public void binderDied() {
            long elapsed = SystemClock.elapsedRealtime();
            long wallTime = System.currentTimeMillis();
            track.post(() -> removeGuest(this, elapsed, wallTime));
        }

        void unlink() {
            try { token.unlinkToDeath(this, 0); }
            catch (NoSuchElementException ignored) { /* The process already exited. */ }
        }
    }
}
