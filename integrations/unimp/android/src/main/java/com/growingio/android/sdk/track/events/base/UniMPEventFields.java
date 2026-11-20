package com.growingio.android.sdk.track.events.base;

import com.growingio.android.sdk.track.events.CustomEvent;
import com.growingio.android.sdk.track.events.PageLevelCustomEvent;
import com.growingio.android.sdk.track.providers.EventBuilderProvider;

/** Applies the trusted container domain and observed time to the native SDK builder. */
public final class UniMPEventFields {
    private UniMPEventFields() {}

    public static BaseEvent build(EventBuilderProvider provider, BaseEvent.BaseBuilder<?> builder,
                                  String appId, long observedAt, boolean pageFreeCustom, boolean foreground) {
        builder.domain = appId;
        builder.timestamp = observedAt;
        BaseEvent event = provider.onGenerateGEvent(builder);
        if (event == null) return null;
        String appState = foreground ? "FOREGROUND" : "BACKGROUND";
        boolean correctAppState = !event.getAppState().isEmpty() && !appState.equals(event.getAppState());
        if (pageFreeCustom && event instanceof PageLevelCustomEvent) {
            // Use the native event snapshot to serialize the draft without a fabricated page field.
            builder = new CustomEvent.Builder();
            EventBuilderProvider.parseFrom(builder, EventBuilderProvider.toJson(event));
        } else if (event.getTimestamp() == observedAt && appId.equals(event.getDomain()) && !correctAppState) {
            return event;
        }
        // The SDK replaces zero with the current time. Restore the observation without rereading
        // provider state, so identity, session, and the allocated sequence are kept as one snapshot.
        builder.timestamp = observedAt;
        builder.domain = appId;
        if (correctAppState) builder.appState = appState;
        return builder.build();
    }
}
