package com.growingio.unimp;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import java.util.NoSuchElementException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONObject;

/** Private Binder hop between the UniMP process and the application's tracker process. */
public final class BridgeProvider extends ContentProvider {
    static final String SUFFIX = ".growingio.unimp";
    static final String TOKEN_DESCRIPTOR = "com.growingio.unimp.NativeSource";
    static final int QUERY_STATE = IBinder.FIRST_CALL_TRANSACTION;
    private final Semaphore capacity = new Semaphore(32);

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return null; }
    @Override public Cursor query(Uri uri, String[] columns, String selection, String[] args, String sort) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }

    @Override
    public Bundle call(String method, String arg, Bundle extras) {
        int pid = Binder.getCallingPid();
        if (Binder.getCallingUid() != Process.myUid() || pid <= 0 || extras == null) return null;
        IBinder binder = extras.getBinder("source");
        if ("foreground".equals(method)) {
            if (pid != Process.myPid() && binder != null && extras.containsKey("started")) {
                UniMPForeground.report(binder, pid, extras.getBoolean("started"));
            }
            return Bundle.EMPTY;
        }
        String appId = extras.getString("appId");
        String opening = extras.getString("openingId");
        IBinder container = extras.getBinder("container");
        if (appId == null || opening == null || binder == null || container == null) return null;

        BridgeHost host = UniMPHost.current();
        RemoteSource source = new RemoteSource(binder, container, pid);
        if ("retire".equals(method)) {
            if (host != null) host.retire(appId, opening, source);
            return Bundle.EMPTY;
        }
        if (!"invoke".equals(method)) return null;
        BridgeWire request = BridgeWire.read(extras.getString("wire"));
        if (request.error != null) return reply(request.reject(request.error));
        if (host == null) return reply(request.reject("host_not_ready"));
        if (!capacity.tryAcquire()) return reply(request.reject("queue_full"));
        FutureTask<JSONObject> execution = new FutureTask<>(() -> host.execute(appId, opening, source, request));
        try {
            if (!host.analytics.post(() -> {
                try { execution.run(); }
                finally { capacity.release(); }
            })) {
                capacity.release();
                return reply(request.reject("host_not_ready"));
            }
        } catch (RuntimeException e) {
            capacity.release();
            execution.cancel(false);
            return reply(request.transportFailure());
        }
        try {
            return reply(execution.get(4, TimeUnit.SECONDS));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException | TimeoutException ignored) {
            // The request may already have reached the tracker. Leave retry policy to the caller.
        }
        execution.cancel(false);
        return reply(request.transportFailure());
    }

    private static Bundle reply(JSONObject json) {
        Bundle bundle = new Bundle();
        bundle.putString("reply", json.toString());
        return bundle;
    }

    private static final class RemoteSource implements BridgeHost.Source {
        private final IBinder binder;
        private final IBinder container;
        private final int pid;
        private IBinder.DeathRecipient death;

        RemoteSource(IBinder binder, IBinder container, int pid) {
            this.binder = binder;
            this.container = container;
            this.pid = pid;
        }

        @Override public int state() {
            Parcel data = Parcel.obtain();
            Parcel response = Parcel.obtain();
            try {
                data.writeInterfaceToken(TOKEN_DESCRIPTOR);
                if (!binder.transact(QUERY_STATE, data, response, 0)) return 0;
                response.readException();
                return response.readInt();
            } catch (RemoteException | RuntimeException ignored) {
                return 0;
            } finally {
                response.recycle();
                data.recycle();
            }
        }

        @Override public boolean same(BridgeHost.Source other) {
            if (!(other instanceof RemoteSource)) return false;
            RemoteSource source = (RemoteSource) other;
            return pid == source.pid && binder.equals(source.binder);
        }

        @Override public boolean sameContainer(BridgeHost.Source other) {
            if (!(other instanceof RemoteSource)) return false;
            RemoteSource source = (RemoteSource) other;
            return pid == source.pid && container.equals(source.container);
        }

        @Override public boolean watch(Runnable callback) {
            death = callback::run;
            try {
                binder.linkToDeath(death, 0);
                return true;
            } catch (RemoteException ignored) {
                death = null;
                return false;
            }
        }

        @Override public void unlink() {
            if (death == null) return;
            try { binder.unlinkToDeath(death, 0); }
            catch (NoSuchElementException ignored) { /* The process already exited. */ }
            death = null;
        }
    }
}
