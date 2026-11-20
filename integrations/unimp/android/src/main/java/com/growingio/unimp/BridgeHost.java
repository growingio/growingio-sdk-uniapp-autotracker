package com.growingio.unimp;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.json.JSONObject;

final class BridgeHost {
    static final int ALIVE = 1;
    static final int VISIBLE = 2;

    /** Identity and lifecycle come from the native caller, outside the wire packet. */
    interface Source {
        int state();
        boolean same(Source other);
        boolean sameContainer(Source other);
        boolean watch(Runnable death);
        void unlink();
    }

    final HostAnalytics analytics;
    private final Map<String, Boolean> permissions;
    private final Map<String, Opening> openings = new HashMap<>();
    private boolean disposed;

    BridgeHost(HostAnalytics analytics, Map<String, Boolean> permissions) {
        this.analytics = analytics;
        this.permissions = new HashMap<>(permissions);
    }

    private static final class Opening {
        final String id = UUID.randomUUID().toString();
        boolean closing;
        Source source;
        String instanceId;
        String connectionId;
        long generation;
        long highestRequest;
        Page page;
    }

    private static final class Page {
        final String viewId;
        final Object path;
        final Object query;
        final long timestamp;

        Page(String viewId, JSONObject event) {
            this.viewId = viewId;
            path = event.opt("path");
            query = event.opt("query");
            timestamp = event.optLong("timestamp");
        }

        boolean matches(String candidate, JSONObject event) {
            return viewId.equals(candidate) && Objects.equals(path, event.opt("path"))
                    && Objects.equals(query, event.opt("query"));
        }
    }

    synchronized String open(String appId) {
        if (disposed || !permissions.containsKey(appId)) return null;
        Opening previous = openings.get(appId);
        if (previous != null) {
            if (previous.source == null || (previous.source.state() & ALIVE) != 0) return null;
            remove(appId, previous);
        }
        Opening opening = new Opening();
        openings.put(appId, opening);
        return opening.id;
    }

    synchronized boolean close(String appId, String id) {
        Opening opening = lookup(appId, id);
        if (opening == null) return false;
        opening.closing = true;
        opening.connectionId = null;
        opening.page = null;
        return true;
    }

    synchronized void closed(String appId, String id) {
        Opening opening = lookup(appId, id);
        if (opening == null || !opening.closing) return;
        if (opening.source == null || (opening.source.state() & ALIVE) == 0) remove(appId, opening);
    }

    synchronized void retire(String appId, String id, Source source) {
        Opening opening = lookup(appId, id);
        if (opening != null && opening.source != null && opening.source.same(source)) remove(appId, opening);
    }

    synchronized void permission(String appId, boolean identityWrite) {
        if (permissions.containsKey(appId)) permissions.put(appId, identityWrite);
    }

    synchronized void revoke(String appId) {
        permissions.remove(appId);
        Opening opening = openings.get(appId);
        if (opening != null) close(appId, opening.id);
    }

    synchronized void dispose() {
        disposed = true;
        for (Opening opening : openings.values()) if (opening.source != null) opening.source.unlink();
        openings.clear();
    }

    private Opening lookup(String appId, String id) {
        Opening opening = openings.get(appId);
        return opening != null && opening.id.equals(id) ? opening : null;
    }

    private void remove(String appId, Opening opening) {
        openings.remove(appId);
        if (opening.source != null) opening.source.unlink();
    }

    /** Called on the SDK thread. Closing and committing a side effect are ordered by this lock. */
    synchronized JSONObject execute(String appId, String id, Source source, BridgeWire request) {
        if (request.error != null) return request.reject(request.error);
        if (disposed) return request.reject("host_not_ready");
        Boolean identityWrite = permissions.get(appId);
        if (identityWrite == null) return request.reject("app_not_allowed");
        Opening opening = lookup(appId, id);
        if (opening == null || opening.closing) return request.reject("source_closed");
        int state = source.state();
        if ((state & ALIVE) == 0) return request.reject("source_closed");
        if (request.hello() && !request.validHello()) return request.reject("invalid_payload");
        if (opening.source != null && !opening.source.same(source)) {
            if (!request.hello() || !opening.source.sameContainer(source) || (opening.source.state() & ALIVE) != 0) {
                return request.reject("source_closed");
            }
            opening.source.unlink();
            opening.source = null;
            opening.instanceId = null;
            opening.connectionId = null;
            opening.generation = 0;
            opening.highestRequest = 0;
            opening.page = null;
        }
        if (request.hello() && opening.source == null) {
            opening.source = source;
            if (!source.watch(() -> retire(appId, id, source))) {
                remove(appId, opening);
                return request.reject("source_closed");
            }
        }
        if (!analytics.ready()) return request.reject("host_not_ready");
        if (request.hello()) return hello(appId, opening, request, state, identityWrite);
        if (opening.source == null || !request.instanceId.equals(opening.instanceId)
                || request.generation != opening.generation || !request.connectionId.equals(opening.connectionId)) {
            return request.reject("stale_connection");
        }
        if (request.requestId <= opening.highestRequest) return request.reject("duplicate_request");
        opening.highestRequest = request.requestId;
        if (!analytics.dataCollect()) return request.reply("rejected", "collection_disabled", gate(state));

        try {
            switch (request.method) {
                case "dispatchEvent":
                    return dispatch(appId, opening, request, identityWrite);
                case "setUserId":
                case "clearUserId":
                    return identity(opening, request, identityWrite);
                default:
                    return request.reject("invalid_payload");
            }
        } catch (RuntimeException error) {
            return request.transportFailure();
        }
    }

    private JSONObject hello(String appId, Opening opening, BridgeWire request, int state, boolean identityWrite) {
        JSONObject payload = request.payload;
        if (!appId.equals(payload.opt("appId")) || !Objects.equals(analytics.accountId(), payload.opt("accountId"))
                || !Objects.equals(analytics.dataSourceId(), payload.opt("dataSourceId"))
                || analytics.idMapping() != (Boolean) payload.opt("idMapping")) return request.reject("configuration_mismatch");
        if ((opening.instanceId != null && !opening.instanceId.equals(request.instanceId))
                || request.generation <= opening.generation || request.requestId <= opening.highestRequest) {
            return request.reject("stale_connection");
        }
        opening.instanceId = request.instanceId;
        opening.generation = request.generation;
        opening.highestRequest = request.requestId;
        opening.connectionId = UUID.randomUUID().toString();
        opening.page = null;
        return request.helloReply(appId, opening.connectionId, analytics, gate(state), identityWrite);
    }

    private JSONObject dispatch(String appId, Opening opening, BridgeWire request, boolean identityWrite) {
        JSONObject draft = request.payload.optJSONObject("event");
        String pageId = BridgeWire.id(request.payload.opt("pageViewId"));
        String error = request.eventError(draft, pageId);
        if (error != null) return request.reject(error);
        String type = draft.optString("eventType");
        if ("LOGIN_USER_ATTRIBUTES".equals(type) && !identityWrite) return request.reject("identity_not_allowed");
        boolean page = "PAGE".equals(type);
        if (page && opening.page != null && opening.page.viewId.equals(pageId)) return request.reject("invalid_payload");
        if (!page && pageId != null && (opening.page == null || !opening.page.matches(pageId, draft))) {
            return request.reject("page_unavailable");
        }
        int state = opening.source.state();
        if ((state & ALIVE) == 0) return request.reject("source_closed");
        if (!analytics.dataCollect()) return request.reply("rejected", "collection_disabled", gate(state));
        Long pageTimestamp = !page && pageId != null ? opening.page.timestamp : null;
        if (!analytics.enqueue(appId, draft, pageTimestamp, (state & VISIBLE) != 0)) return request.reject("queue_full");
        if (page) opening.page = new Page(pageId, draft);
        return request.reply("accepted", null, gate(opening.source.state()));
    }

    private JSONObject identity(Opening opening, BridgeWire request, boolean identityWrite) {
        if (!identityWrite) return request.reject("identity_not_allowed");
        JSONObject payload = request.payload;
        String userId = null;
        String userKey = null;
        if ("clearUserId".equals(request.method)) {
            if (payload.length() != 0) return request.reject("invalid_payload");
        } else {
            if (!BridgeWire.keys(payload, "userId", "userKey") || !BridgeWire.userId(payload.opt("userId"))
                    || (payload.has("userKey") && !BridgeWire.userKey(payload.opt("userKey")))) {
                return request.reject("invalid_payload");
            }
            userId = payload.optString("userId");
            if (analytics.idMapping() && payload.has("userKey")) {
                String key = payload.optString("userKey");
                if (!key.isEmpty()) userKey = key;
            }
        }
        int state = opening.source.state();
        if ((state & ALIVE) == 0) return request.reject("source_closed");
        if (!analytics.dataCollect()) return request.reply("rejected", "collection_disabled", gate(state));
        analytics.setIdentity(userId, userKey);
        return request.reply("ok", null, gate(opening.source.state()));
    }

    private JSONObject gate(int state) {
        JSONObject gate = new JSONObject();
        BridgeWire.put(gate, "dataCollect", analytics.dataCollect());
        BridgeWire.put(gate, "containerVisible", (state & VISIBLE) != 0);
        return gate;
    }
}
