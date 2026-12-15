package com.example.unimpdemo;

import android.app.Application;
import android.content.Context;

import androidx.multidex.MultiDex;

import com.growingio.android.uniapp.GrowingUniAppPlugin;
import com.growingio.unimp.demo.DemoAnalytics;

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
        DemoAnalytics.initialize(this);

        DCSDKInitConfig config = new DCSDKInitConfig.Builder()
                .setCapsule(true)
                .setEnableBackground(false)
                .setUniMPFromRecents(true)
                .build();
        DCUniMPSDK.getInstance().initialize(this, config);
        DCUniMPSDK.getInstance().setOnUniMPEventCallBack((appid, event, data, cb) ->
                GrowingUniAppPlugin.onUniMPEvent(appid, event, data));
    }
}
