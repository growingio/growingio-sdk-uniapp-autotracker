-keep class com.growingio.unimp.GrowingIOUniMPBridge { *; }
-keep class com.growingio.unimp.BridgeProvider { public <init>(); }
-keepnames class io.dcloud.feature.sdk.DCUniMPActivity
-keepclassmembers class com.growingio.android.database.DatabaseDataLoader {
    com.growingio.android.database.EventDataManager client;
}
-keepclassmembers class com.growingio.android.sdk.track.providers.EventSenderProvider {
    com.growingio.android.sdk.track.providers.EventSenderProvider$SendHandler sendHandler;
}
-keepclassmembers class com.growingio.android.sdk.track.providers.EventSenderProvider$SendHandler {
    void uploadUninstantEvent();
}
-keepclassmembers class com.growingio.android.sdk.track.SDKConfig {
    public static final java.lang.String SDK_VERSION;
}
