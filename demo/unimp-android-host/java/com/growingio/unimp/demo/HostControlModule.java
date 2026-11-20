package com.growingio.unimp.demo;

import android.app.Activity;
import android.content.Context;
import android.os.Process;
import android.util.Log;

import com.alibaba.fastjson.JSONObject;
import com.growingio.unimp.UniMPHost;

import io.dcloud.feature.uniapp.annotation.UniJSMethod;
import io.dcloud.feature.uniapp.bridge.UniJSCallback;
import io.dcloud.feature.uniapp.common.UniModule;

/** This demo module is registered in the cloud test app alongside the production guest module. */
public final class HostControlModule extends UniModule {
    private static final String HOST_PACKAGE = "com.example.giounimpm0host";
    private static final String HOST_ACTIVITY = "io.dcloud.PandoraEntryActivity";
    private static final String TAG = "GIO-UNIMP-DEMO";

    @UniJSMethod(uiThread = true)
    public void control(String operation, JSONObject options, UniJSCallback done) {
        if (done == null) return;
        Context context = mUniSDKInstance == null ? null : mUniSDKInstance.getContext();
        if (!isCloudHostActivity(context)) {
            done.invoke(result("host-context-required"));
            return;
        }

        JSONObject reply;
        try {
            reply = execute(context, operation, options == null ? new JSONObject() : options);
        } catch (RuntimeException | LinkageError error) {
            Log.w(TAG, "host-control-failed " + error.getClass().getSimpleName());
            reply = result("host-control-failed");
        }
        done.invoke(reply);
    }

    private static boolean isCloudHostActivity(Context context) {
        if (!(context instanceof Activity)) return false;
        Activity activity = (Activity) context;
        return HOST_PACKAGE.equals(activity.getPackageName())
                && HOST_ACTIVITY.equals(activity.getClass().getName())
                && !activity.isFinishing() && !activity.isDestroyed()
                && DemoAnalytics.isMainProcess(activity);
    }

    private static JSONObject execute(Context context, String operation, JSONObject options) {
        if ("init".equals(operation)) {
            return result(DemoAnalytics.initialize(context) ? "ready" : "unavailable");
        }
        if (operation == null || !DemoAnalytics.isReady()) return result("unavailable");
        switch (operation) {
            case "open": {
                String openingId = UniMPHost.open(DemoAnalytics.GUEST_APP_ID);
                JSONObject reply = result(openingId == null ? "busy" : "armed");
                if (openingId != null) reply.put("openingId", openingId);
                return reply;
            }
            case "close":
                return result(UniMPHost.close(DemoAnalytics.GUEST_APP_ID, options.getString("openingId"))
                        ? "revoked" : "opening-ended");
            case "closed":
                UniMPHost.closed(DemoAnalytics.GUEST_APP_ID, options.getString("openingId"));
                return result("closed");
            case "collect":
                DemoAnalytics.setDataCollection(Boolean.TRUE.equals(options.get("enabled")));
                return result("ok");
            case "identity":
                DemoAnalytics.setIdentityWrite(Boolean.TRUE.equals(options.get("enabled")));
                return result("ok");
            case "host-login":
                DemoAnalytics.setHostIdentity(Boolean.TRUE.equals(options.get("enabled")));
                return result("ok");
            case "track":
                DemoAnalytics.trackHostEvent("uniapp");
                return result("submitted");
            case "flush":
                DemoAnalytics.flush();
                return result("requested");
            case "status":
                return result("ok");
            default:
                return result("unsupported");
        }
    }

    private static JSONObject result(String code) {
        JSONObject reply = new JSONObject();
        reply.put("code", code);
        reply.put("ready", DemoAnalytics.isReady());
        reply.put("collect", DemoAnalytics.isCollecting());
        reply.put("identityWrite", DemoAnalytics.isIdentityWriteEnabled());
        reply.put("hostPid", Process.myPid());
        return reply;
    }
}
