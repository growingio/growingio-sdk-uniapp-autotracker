package com.growingio.unimp;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Iterator;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class BridgeWire {
    static final int MAX_BYTES = 256 * 1024;
    static final String[] EVENTS = {"PAGE", "CUSTOM", "VIEW_CLICK", "VIEW_CHANGE", "LOGIN_USER_ATTRIBUTES"};
    private static final long MAX_SAFE_INTEGER = 9007199254740991L;
    // GrowingIO 4.5.4 shares fixed-size slots with a key header and a 3-byte value header.
    // userId must also fit in the longer LATEST_NON_NULL_USER_ID slot.
    private static final int MAX_USER_ID_BYTES = 1024 - 2 - "LATEST_NON_NULL_USER_ID".length() - 3;
    private static final int MAX_USER_KEY_BYTES = 1024 - 2 - "LOGIN_USER_KEY".length() - 3;
    private static final Pattern EVENT_NAME = Pattern.compile("[A-Za-z_][A-Za-z0-9_]{0,99}");
    private static final Pattern JSON_ESCAPE = Pattern.compile("\\\\(?:u([0-9a-fA-F]{4})|.)");
    final long requestId;
    final long generation;
    final String instanceId;
    final String method;
    final String connectionId;
    final JSONObject payload;
    final String error;

    private BridgeWire(long requestId, long generation, String instanceId, String method, String connectionId,
                       JSONObject payload, String error) {
        this.requestId = requestId;
        this.generation = generation;
        this.instanceId = instanceId;
        this.method = method;
        this.connectionId = connectionId;
        this.payload = payload;
        this.error = error;
    }

    // Match the guest's JSON.stringify budget when Fastjson adds optional escapes.
    static String compact(String serialized) {
        Matcher escapes = JSON_ESCAPE.matcher(serialized);
        if (!escapes.find()) return serialized;
        StringBuffer compact = new StringBuffer(serialized.length());
        do {
            String code = escapes.group(1);
            if (code != null) {
                char ch = (char) Integer.parseInt(code, 16);
                if (ch >= ' ' && ch != '"' && ch != '\\' && !Character.isSurrogate(ch)) {
                    escapes.appendReplacement(compact, Matcher.quoteReplacement(String.valueOf(ch)));
                }
            } else if ("\\/".equals(escapes.group())) {
                escapes.appendReplacement(compact, "/");
            }
        } while (escapes.find());
        return escapes.appendTail(compact).toString();
    }

    static BridgeWire read(String wire) {
        if (wire == null) return malformed("invalid_payload");
        if (wire.length() > MAX_BYTES || wire.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            return malformed("payload_too_large");
        }
        try {
            JSONObject input = new JSONObject(wire);
            Object method = input.opt("method");
            boolean hello = "hello".equals(method);
            JSONObject payload = input.optJSONObject("payload");
            String error = null;
            if (integer(input.opt("version"), 1, MAX_SAFE_INTEGER) != 1) {
                error = input.opt("version") instanceof Number ? "unsupported_version" : "invalid_payload";
            } else if (payload == null || (hello
                    ? !keys(input, "version", "requestId", "instanceId", "generation", "method", "payload")
                    : !keys(input, "version", "requestId", "instanceId", "generation", "method", "connectionId", "payload"))) {
                error = "invalid_payload";
            }
            return envelope(input.opt("requestId"), input.opt("generation"), input.opt("instanceId"),
                    method, input.opt("connectionId"), payload, error);
        } catch (JSONException | RuntimeException ignored) {
            return malformed("invalid_payload");
        }
    }

    static JSONObject rejectEnvelope(Map<String, ?> input, String code) {
        return envelope(input.get("requestId"), input.get("generation"), input.get("instanceId"),
                input.get("method"), input.get("connectionId"), null, code).reject(code);
    }

    private static BridgeWire envelope(Object request, Object revision, Object renderer, Object method,
                                       Object connection, JSONObject payload, String error) {
        long requestId = integer(request, 1, MAX_SAFE_INTEGER);
        long generation = integer(revision, 1, MAX_SAFE_INTEGER);
        String instanceId = id(renderer);
        boolean hello = "hello".equals(method);
        String connectionId = hello ? null : id(connection);
        if (requestId < 0 || generation < 0 || instanceId == null || !(method instanceof String)
                || (!hello && connectionId == null)) return malformed("invalid_payload");
        return new BridgeWire(requestId, generation, instanceId, (String) method, connectionId, payload, error);
    }

    private static BridgeWire malformed(String code) {
        return new BridgeWire(0, 0, null, null, null, null, code);
    }

    boolean hello() { return "hello".equals(method); }

    JSONObject reply(String status, String code, JSONObject host) {
        JSONObject reply = new JSONObject();
        put(reply, "version", 1);
        put(reply, "status", status);
        put(reply, "code", code);
        if (instanceId != null) {
            put(reply, "requestId", requestId);
            put(reply, "instanceId", instanceId);
            put(reply, "generation", generation);
            put(reply, "connectionId", connectionId);
            put(reply, "host", host);
        }
        return reply;
    }

    JSONObject reject(String code) { return reply("rejected", code, null); }

    JSONObject transportFailure() {
        return connectionId == null ? reject("host_not_ready") : reply("unknown", "native_result_unknown", null);
    }

    JSONObject helloReply(String appId, String connection, HostAnalytics analytics, JSONObject gate,
                          boolean identityWrite) {
        JSONObject body = new JSONObject();
        put(body, "hostType", "native");
        put(body, "platform", "Android");
        put(body, "appId", appId);
        put(body, "accountId", analytics.accountId());
        put(body, "dataSourceId", analytics.dataSourceId());
        put(body, "idMapping", analytics.idMapping());
        put(body, "nativeSdkVersion", analytics.sdkVersion());
        put(body, "identityWrite", identityWrite);
        put(body, "events", new JSONArray(Arrays.asList(EVENTS)));
        put(body, "host", gate);
        JSONObject result = reply("ok", null, null);
        put(result, "connectionId", connection);
        put(result, "payload", body);
        return result;
    }

    boolean validHello() {
        return keys(payload, "appId", "accountId", "dataSourceId", "idMapping", "sdkVersion")
                && nonempty(payload.opt("appId")) && nonempty(payload.opt("accountId"))
                && nonempty(payload.opt("dataSourceId")) && payload.opt("idMapping") instanceof Boolean
                && nonempty(payload.opt("sdkVersion")) && characters((String) payload.opt("sdkVersion")) <= 64;
    }

    String eventError(JSONObject event, String pageId) {
        if (!keys(payload, "event", "pageViewId") || event == null
                || (payload.has("pageViewId") && pageId == null)
                || integer(event.opt("timestamp"), 0, MAX_SAFE_INTEGER) < 0) return "invalid_payload";
        String type = event.optString("eventType", "");
        if (!Arrays.asList(EVENTS).contains(type)) return "unsupported_event";
        boolean valid;
        switch (type) {
            case "PAGE":
                valid = pageId != null && nonempty(event.opt("path"))
                        && keys(event, "eventType", "timestamp", "path", "query", "title", "referralPage")
                        && optionalText(event, "query") && optionalText(event, "title") && optionalText(event, "referralPage");
                break;
            case "CUSTOM":
                valid = event.opt("eventName") instanceof String && EVENT_NAME.matcher(event.optString("eventName")).matches()
                        && keys(event, "eventType", "timestamp", "eventName", "attributes", "path", "query")
                        && (pageId == null ? !event.has("path") && !event.has("query") : nonempty(event.opt("path")) && optionalText(event, "query"))
                        && (!event.has("attributes") || attributes(event.optJSONObject("attributes"), false));
                break;
            case "LOGIN_USER_ATTRIBUTES":
                valid = pageId == null && keys(event, "eventType", "timestamp", "attributes")
                        && attributes(event.optJSONObject("attributes"), true);
                break;
            default:
                boolean click = "VIEW_CLICK".equals(type);
                valid = pageId != null && nonempty(event.opt("path")) && nonempty(event.opt("xpath"))
                        && (click ? keys(event, "eventType", "timestamp", "path", "query", "xpath", "textValue", "index", "hyperlink")
                                  : keys(event, "eventType", "timestamp", "path", "query", "xpath", "textValue"))
                        && optionalText(event, "query") && shortText(event, "textValue") && shortText(event, "hyperlink")
                        && (!event.has("index") || integer(event.opt("index"), 1, Integer.MAX_VALUE - 1L) > 0);
                break;
        }
        return valid ? null : "invalid_payload";
    }

    static boolean keys(JSONObject object, String... allowed) {
        Iterator<String> keys = object.keys();
        while (keys.hasNext()) if (!Arrays.asList(allowed).contains(keys.next())) return false;
        return true;
    }

    static String id(Object value) {
        if (!(value instanceof String)) return null;
        String id = (String) value;
        if (id.isEmpty() || id.length() > 128) return null;
        for (int index = 0; index < id.length(); index++) if (id.charAt(index) > 127) return null;
        return id;
    }

    static long integer(Object value, long min, long max) {
        if (!(value instanceof Number)) return -1;
        double number = ((Number) value).doubleValue();
        return number >= min && number <= max && number == Math.rint(number) ? (long) number : -1;
    }

    static boolean userId(Object value) { return nonempty(value) && identityBytes((String) value, MAX_USER_ID_BYTES); }
    static boolean userKey(Object value) { return value instanceof String && identityBytes((String) value, MAX_USER_KEY_BYTES); }

    private static boolean identityBytes(String value, int limit) {
        if (value.length() > 1000) return false;
        for (int index = 0; index < value.length();) {
            int point = value.codePointAt(index);
            if (point >= Character.MIN_SURROGATE && point <= Character.MAX_SURROGATE) return false;
            index += Character.charCount(point);
        }
        return value.getBytes(StandardCharsets.UTF_8).length <= limit;
    }

    private static boolean attributes(JSONObject value, boolean required) {
        if (value == null || (required && value.length() == 0)) return false;
        Iterator<String> keys = value.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            Object text = value.opt(key);
            if (characters(key) > 100 || !(text instanceof String)
                    || characters((String) text) > 1000) return false;
        }
        return true;
    }

    private static boolean optionalText(JSONObject value, String key) {
        return !value.has(key) || value.opt(key) instanceof String;
    }

    private static boolean shortText(JSONObject value, String key) {
        if (!value.has(key)) return true;
        Object text = value.opt(key);
        return text instanceof String && ((String) text).length() <= 100;
    }

    private static boolean nonempty(Object value) { return value instanceof String && !((String) value).isEmpty(); }
    private static int characters(String value) { return value.codePointCount(0, value.length()); }

    static void put(JSONObject json, String key, Object value) {
        try {
            json.put(key, value);
        } catch (JSONException error) {
            throw new IllegalArgumentException(key, error);
        }
    }
}
