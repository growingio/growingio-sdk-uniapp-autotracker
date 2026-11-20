package com.growingio.unimp;

import android.os.Handler;
import android.os.Looper;
import com.growingio.android.database.UniMPEventAdmission;
import com.growingio.android.sdk.CoreConfiguration;
import com.growingio.android.sdk.Tracker;
import com.growingio.android.sdk.TrackerContext;
import com.growingio.android.sdk.UniMPTrackerAccess;
import com.growingio.android.sdk.track.TrackMainThread;
import com.growingio.android.sdk.track.events.AutotrackEventType;
import com.growingio.android.sdk.track.events.CustomEvent;
import com.growingio.android.sdk.track.events.LoginUserAttributesEvent;
import com.growingio.android.sdk.track.events.PageEvent;
import com.growingio.android.sdk.track.events.PageLevelCustomEvent;
import com.growingio.android.sdk.track.events.TrackEventType;
import com.growingio.android.sdk.track.events.ViewElementEvent;
import com.growingio.android.sdk.track.events.base.BaseEvent;
import com.growingio.android.sdk.track.events.base.UniMPEventFields;
import com.growingio.android.sdk.track.events.hybrid.HybridCustomEvent;
import com.growingio.android.sdk.track.events.hybrid.HybridPageEvent;
import com.growingio.android.sdk.track.events.hybrid.HybridViewElementEvent;
import com.growingio.android.sdk.track.middleware.format.EventByteArray;
import com.growingio.android.sdk.track.middleware.format.EventFormatData;
import com.growingio.android.sdk.track.providers.EventBuilderProvider;
import com.growingio.android.sdk.track.providers.PersistentDataProvider;
import com.growingio.android.sdk.track.providers.SessionProvider;
import com.growingio.android.sdk.track.providers.UserInfoProvider;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.Objects;
import org.json.JSONException;
import org.json.JSONObject;

/** Adapts an initialized GrowingIO Android SDK 4.5.4 tracker to the UniMP host bridge. */
public final class GrowingIoAnalytics implements HostAnalytics {
    private final Tracker tracker;

    public GrowingIoAnalytics(Tracker tracker) {
        this.tracker = Objects.requireNonNull(tracker);
        TrackerContext context = UniMPTrackerAccess.activeContext(tracker);
        if (context != null) UniMPForeground.activate(context);
    }

    @Override public boolean ready() {
        TrackerContext context = UniMPTrackerAccess.activeContext(tracker);
        if (context == null) return false;
        try {
            return UniMPEventAdmission.from(context) != null && context.getRegistry()
                    .getModelLoader(EventFormatData.class, EventByteArray.class) != null;
        } catch (LinkageError missingModule) {
            return false;
        }
    }

    @Override public String accountId() { return configuration().getProjectId(); }
    @Override public String dataSourceId() { return configuration().getDataSourceId(); }
    @Override public boolean idMapping() { return configuration().isIdMappingEnabled(); }
    @Override public String sdkVersion() { return UniMPTrackerAccess.sdkVersion(); }

    @Override public boolean dataCollect() {
        TrackerContext context = UniMPTrackerAccess.activeContext(tracker);
        return context != null && context.getConfigurationProvider().core().isDataCollectionEnabled();
    }

    @Override public boolean post(Runnable task) {
        return UniMPTrackerAccess.supported() && trackHandler().post(task);
    }

    @Override public void setIdentity(String userId, String userKey) {
        requireTrackerThread();
        TrackerContext context = requireContext();
        CoreConfiguration core = context.getConfigurationProvider().core();
        if (!core.isDataCollectionEnabled()) throw new IllegalStateException("GrowingIO collection disabled");
        String key = userId == null || !core.isIdMappingEnabled() ? null : userKey;
        UserInfoProvider identity = context.getUserInfoProvider();
        identity.setLoginUserId(userId, key);
        if (!sameIdentity(userId, identity.getLoginUserId()) || !sameIdentity(key, identity.getLoginUserKey())) {
            throw new IllegalStateException("GrowingIO identity update could not be verified");
        }
    }

    @Override public boolean enqueue(String trustedAppId, JSONObject draft, Long sourcePageTimestamp,
                                     boolean sourceVisible) {
        requireTrackerThread();
        TrackerContext context = requireContext();
        CoreConfiguration core = context.getConfigurationProvider().core();
        if (!core.isDataCollectionEnabled()) return false;
        UniMPEventAdmission admission = UniMPEventAdmission.from(context);
        if (admission == null) return false;

        PersistentDataProvider persistent = context.getProvider(PersistentDataProvider.class);
        BaseEvent event = buildEvent(context.getEventBuilderProvider(), core.isCustomEventWithPath(),
                trustedAppId, draft, sourcePageTimestamp, sourceVisible || persistent.getActivityCount() > 0);
        if (event == null) return false;
        if (!persistent.isSendVisitAfterRefreshSessionId()) {
            SessionProvider session = context.getProvider(SessionProvider.class);
            session.generateVisit();
        }

        return admission.insert(event);
    }

    static BaseEvent buildEvent(EventBuilderProvider provider, boolean hostAddsCustomPage, String appId,
                                JSONObject draft, Long pageTimestamp, boolean foreground) {
        try {
            String type = draft.getString("eventType");
            BaseEvent.BaseBuilder<?> builder;
            switch (type) {
                case AutotrackEventType.PAGE:
                    builder = pageBuilder(draft);
                    break;
                case TrackEventType.CUSTOM:
                    builder = customBuilder(draft, pageTimestamp, hostAddsCustomPage);
                    break;
                case AutotrackEventType.VIEW_CLICK:
                case AutotrackEventType.VIEW_CHANGE:
                    builder = viewBuilder(type, draft, pageTimestamp);
                    break;
                case TrackEventType.LOGIN_USER_ATTRIBUTES:
                    builder = new LoginUserAttributesEvent.Builder().setAttributes(attributes(draft));
                    break;
                default:
                    return null;
            }
            boolean pageFreeCustom = TrackEventType.CUSTOM.equals(type) && pageTimestamp == null;
            return UniMPEventFields.build(provider, builder, appId, draft.getLong("timestamp"), pageFreeCustom, foreground);
        } catch (JSONException ignored) {
            return null;
        }
    }

    private static PageEvent.Builder pageBuilder(JSONObject draft) throws JSONException {
        PageEvent.Builder builder = draft.has("query")
                ? new HybridPageEvent.Builder().setQuery(draft.getString("query")) : new PageEvent.Builder();
        return builder.setPath(draft.getString("path"))
                .setTitle(draft.optString("title", null))
                .setReferralPage(draft.optString("referralPage", null));
    }

    private static CustomEvent.Builder customBuilder(JSONObject draft, Long pageTimestamp, boolean hostAddsCustomPage)
            throws JSONException {
        CustomEvent.Builder builder;
        if (pageTimestamp != null) {
            PageLevelCustomEvent.Builder page = draft.has("query")
                    ? new HybridCustomEvent.Builder().setQuery(draft.getString("query"))
                    : new PageLevelCustomEvent.Builder();
            builder = page.setPath(draft.getString("path")).setPageShowTimestamp(pageTimestamp);
        } else {
            // Use an empty native path when the SDK would otherwise attach the host's current page.
            builder = hostAddsCustomPage ? new PageLevelCustomEvent.Builder() : new CustomEvent.Builder();
        }
        builder.setEventName(draft.getString("eventName"));
        builder.setAttributes(attributes(draft));
        return builder;
    }

    private static ViewElementEvent.Builder viewBuilder(String type, JSONObject draft, Long pageTimestamp)
            throws JSONException {
        if (pageTimestamp == null) throw new JSONException("Missing accepted PAGE");
        ViewElementEvent.Builder builder = draft.has("query") || draft.has("hyperlink")
                ? new HybridViewElementEvent.Builder(type).setQuery(draft.optString("query", null))
                        .setHyperlink(draft.optString("hyperlink", null))
                : new ViewElementEvent.Builder(type);
        return builder.setPath(draft.getString("path"))
                .setXpath(draft.getString("xpath"))
                .setTextValue(draft.optString("textValue", null))
                .setIndex(draft.optInt("index", -1))
                .setPageShowTimestamp(pageTimestamp);
    }

    private static Map<String, String> attributes(JSONObject draft) throws JSONException {
        JSONObject data = draft.optJSONObject("attributes");
        if (data == null) return null;
        Map<String, String> attributes = new HashMap<>();
        Iterator<?> keys = data.keys();
        while (keys.hasNext()) {
            String key = (String) keys.next();
            attributes.put(key, data.getString(key));
        }
        return attributes;
    }

    private TrackerContext requireContext() {
        TrackerContext context = UniMPTrackerAccess.activeContext(tracker);
        if (context == null) throw new IllegalStateException("GrowingIO tracker is inactive");
        return context;
    }

    private CoreConfiguration configuration() {
        return requireContext().getConfigurationProvider().core();
    }

    private static Handler trackHandler() {
        return TrackMainThread.trackMain().getMainHandler();
    }

    private static void requireTrackerThread() {
        if (Looper.myLooper() != trackHandler().getLooper()) {
            throw new IllegalStateException("GrowingIO tracker thread required");
        }
    }

    private static boolean sameIdentity(String expected, String actual) {
        return expected == null ? actual == null || actual.isEmpty() : expected.equals(actual);
    }
}
