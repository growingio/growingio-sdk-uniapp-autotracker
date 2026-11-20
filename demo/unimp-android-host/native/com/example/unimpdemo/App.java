package com.example.unimpdemo;

import android.app.Application;
import android.content.Context;
import android.util.Log;

import androidx.multidex.MultiDex;

import com.growingio.unimp.GrowingIOUniMPBridge;
import com.growingio.unimp.UniMPForeground;
import com.growingio.unimp.demo.DemoAnalytics;
import com.taobao.weex.WXSDKEngine;

import io.dcloud.feature.sdk.DCSDKInitConfig;
import io.dcloud.feature.sdk.DCUniMPSDK;

public final class App extends Application {
    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(base);
        MultiDex.install(this);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        UniMPForeground.install(this);
        if (!WXSDKEngine.registerModule("GrowingIOUniMPBridge", GrowingIOUniMPBridge.class)) {
            Log.e("GIO-UNIMP-DEMO", "guest-module-registration-failed");
        }
        DemoAnalytics.initialize(this);

        DCSDKInitConfig config = new DCSDKInitConfig.Builder()
                .setCapsule(true)
                .setEnableBackground(false)
                .setUniMPFromRecents(true)
                .build();
        DCUniMPSDK.getInstance().initialize(this, config);
    }
}
