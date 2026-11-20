package com.growingio.unimp;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import android.view.View;
import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.alibaba.fastjson.serializer.SerializerFeature;
import com.taobao.weex.WXSDKInstance;
import io.dcloud.common.DHInterface.IApp;
import io.dcloud.common.DHInterface.IWebview;
import io.dcloud.feature.uniapp.annotation.UniJSMethod;
import io.dcloud.feature.uniapp.bridge.UniJSCallback;
import io.dcloud.feature.uniapp.common.UniDestroyableModule;
import io.dcloud.feature.weex.WeexInstanceMgr;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** DCloud module instantiated per guest renderer. The tracker lives in the host process. */
public final class GrowingIOUniMPBridge extends UniDestroyableModule {
    private static final Handler UI = new Handler(Looper.getMainLooper());
    private static final ThreadPoolExecutor IPC = createExecutor();
    private volatile String openingId;
    private volatile boolean destroyed;
    private GuestSource source;

    @UniJSMethod(uiThread = false)
    public synchronized boolean bindOpening(String id) {
        if (destroyed) return false;
        Activity activity = containerActivity();
        String known = activity == null ? null : UniMPForeground.knownOpening(activity);
        if (id == null) id = known;
        if (id == null || id.length() != 36 || (known != null && !known.equals(id))) return false;
        try {
            if (!UUID.fromString(id).toString().equals(id)) return false;
        } catch (IllegalArgumentException error) {
            return false;
        }
        if (openingId == null) openingId = id;
        return openingId.equals(id);
    }

    @UniJSMethod(uiThread = true)
    public void invoke(JSONObject input, UniJSCallback callback) {
        if (callback == null) return;
        String wire;
        try {
            wire = input == null ? null : BridgeWire.compact(JSON.toJSONString(input, SerializerFeature.WriteMapNullValue));
        }
        catch (RuntimeException error) { wire = null; }
        BridgeWire request = BridgeWire.read(wire);
        if (request.error != null) {
            org.json.JSONObject reply = input == null ? request.reject(request.error)
                    : BridgeWire.rejectEnvelope(input, request.error);
            deliver(callback, reply.toString());
            return;
        }
        GuestSource owner;
        try { owner = source(); }
        catch (RuntimeException error) { owner = null; }
        if (owner == null) {
            deliver(callback, request.reject(destroyed ? "source_closed" : "host_not_ready").toString());
            return;
        }

        final GuestSource caller = owner;
        final String packet = wire;
        try {
            IPC.execute(() -> {
                String response = request.reject("source_closed").toString();
                if (caller.token.state() != 0) {
                    Bundle args = caller.arguments();
                    args.putString("wire", packet);
                    try {
                        Bundle result = caller.context.getContentResolver().call(caller.uri, "invoke", null, args);
                        response = result == null ? null : result.getString("reply");
                    } catch (RuntimeException ignored) {
                        response = null;
                    }
                    if (response == null) response = request.transportFailure().toString();
                }
                String reply = response;
                UI.post(() -> {
                    if (destroyed) return;
                    JSONObject result = JSON.parseObject(reply);
                    if (request.hello() && "ok".equals(result.getString("status")) && caller.token.state() != 0) {
                        UniMPForeground.rememberOpening(caller.activity, caller.opening);
                    }
                    callback.invoke(result);
                });
            });
        } catch (RejectedExecutionException e) {
            deliver(callback, request.reject("queue_full").toString());
        }
    }

    private Activity containerActivity() {
        if (mUniSDKInstance == null) return null;
        Context context = mUniSDKInstance.getContext();
        if (!(context instanceof Activity)) return null;
        Activity activity = (Activity) context;
        return UniMPForeground.isContainer(activity) ? activity : null;
    }

    private synchronized GuestSource source() {
        if (destroyed) return null;
        Activity activity = containerActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return null;
        String known = UniMPForeground.knownOpening(activity);
        if (openingId == null) openingId = known;
        if (openingId == null || (known != null && !known.equals(openingId))) return null;
        if (source != null) return source.activity == activity ? source : null;
        WXSDKInstance renderer = mWXSDKInstance;
        if (renderer == null && mUniSDKInstance instanceof WXSDKInstance) renderer = (WXSDKInstance) mUniSDKInstance;
        if (renderer == null) return null;
        IWebview view = WeexInstanceMgr.self().findWebview(renderer);
        IApp app = view == null ? null : view.obtainApp();
        if (app == null || app.obtainAppId() == null || app.obtainAppId().isEmpty()) return null;
        source = new GuestSource(activity, app.obtainAppId(), openingId);
        return source;
    }

    @Override
    public synchronized void destroy() {
        destroyed = true;
        GuestSource owner = source;
        if (owner != null) owner.detach();
    }

    private void deliver(UniJSCallback callback, String reply) {
        if (!destroyed) callback.invoke(JSON.parseObject(reply));
    }

    private static ThreadPoolExecutor createExecutor() {
        ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(16), task -> new Thread(task, "GrowingIO-UniMP"));
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }

    private static final class GuestSource implements Application.ActivityLifecycleCallbacks {
        final Activity activity;
        final Context context;
        final Uri uri;
        final NativeSource token;
        final IBinder container;
        private final String appId;
        private final String opening;

        GuestSource(Activity activity, String appId, String opening) {
            this.activity = activity;
            this.context = activity.getApplicationContext();
            this.appId = appId;
            this.opening = opening;
            uri = Uri.parse("content://" + context.getPackageName() + BridgeProvider.SUFFIX);
            View decor = activity.getWindow().getDecorView();
            token = new NativeSource(decor.getWindowVisibility() == View.VISIBLE);
            container = UniMPForeground.containerToken(activity);
            activity.getApplication().registerActivityLifecycleCallbacks(this);
        }

        Bundle arguments() {
            Bundle bundle = new Bundle();
            bundle.putBinder("source", token);
            bundle.putBinder("container", container);
            bundle.putString("appId", appId);
            bundle.putString("openingId", opening);
            return bundle;
        }

        boolean detach() {
            if (!token.close()) return false;
            activity.getApplication().unregisterActivityLifecycleCallbacks(this);
            return true;
        }

        void retire() {
            if (!detach()) return;
            try {
                IPC.execute(() -> {
                    try { context.getContentResolver().call(uri, "retire", null, arguments()); }
                    catch (RuntimeException ignored) { /* The source token is already closed. */ }
                });
            } catch (RejectedExecutionException ignored) { /* The closed token still fences requests. */ }
        }

        @Override public void onActivityCreated(Activity target, Bundle state) {}
        @Override public void onActivityStarted(Activity target) {}
        @Override public void onActivitySaveInstanceState(Activity target, Bundle state) {}
        @Override public void onActivityResumed(Activity target) { if (target == activity) token.visibility(true); }
        @Override public void onActivityPaused(Activity target) { if (target == activity) token.visibility(false); }
        @Override public void onActivityStopped(Activity target) { if (target == activity) token.visibility(false); }
        @Override public void onActivityDestroyed(Activity target) { if (target == activity) retire(); }
    }

    private static final class NativeSource extends Binder {
        private int state;

        NativeSource(boolean visible) { state = BridgeHost.ALIVE | (visible ? BridgeHost.VISIBLE : 0); }
        synchronized int state() { return state; }
        synchronized boolean close() {
            if (state == 0) return false;
            state = 0;
            return true;
        }
        synchronized void visibility(boolean shown) {
            if (state != 0) state = BridgeHost.ALIVE | (shown ? BridgeHost.VISIBLE : 0);
        }

        @Override protected boolean onTransact(int code, Parcel request, Parcel response, int flags) throws RemoteException {
            if (code != BridgeProvider.QUERY_STATE) return super.onTransact(code, request, response, flags);
            request.enforceInterface(BridgeProvider.TOKEN_DESCRIPTOR);
            if (Binder.getCallingUid() != Process.myUid() || response == null) return false;
            response.writeNoException();
            response.writeInt(state());
            return true;
        }
    }
}
