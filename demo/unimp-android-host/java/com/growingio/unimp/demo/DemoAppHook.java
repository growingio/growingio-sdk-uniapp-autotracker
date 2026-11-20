package com.growingio.unimp.demo;

import android.app.Application;

import com.growingio.unimp.UniMPForeground;

import io.dcloud.feature.uniapp.UniAppHookProxy;

/** Installs the guest Activity observer when DCloud creates each application process. */
public final class DemoAppHook implements UniAppHookProxy {
    @Override
    public void onCreate(Application application) {
        UniMPForeground.install(application);
        DemoAnalytics.initialize(application);
    }

    @Override
    public void onSubProcessCreate(Application application) {
        UniMPForeground.install(application);
    }
}
