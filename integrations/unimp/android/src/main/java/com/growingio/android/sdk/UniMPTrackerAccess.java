package com.growingio.android.sdk;

import com.growingio.android.sdk.track.SDKConfig;

/** Accesses the injected tracker's own initialization state. */
public final class UniMPTrackerAccess {
    private static final String VERSION = readVersion();

    private UniMPTrackerAccess() {}

    public static String sdkVersion() { return VERSION; }

    public static boolean supported() { return "4.5.4".equals(VERSION); }

    public static TrackerContext activeContext(Tracker tracker) {
        return supported() && tracker.isInited && TrackerContext.initializedSuccessfully() ? tracker.getContext() : null;
    }

    private static String readVersion() {
        try {
            // A direct reference would inline the build-time constant and miss mismatched runtimes.
            return (String) SDKConfig.class.getField("SDK_VERSION").get(null);
        } catch (ReflectiveOperationException | SecurityException ignored) {
            return "";
        }
    }
}
