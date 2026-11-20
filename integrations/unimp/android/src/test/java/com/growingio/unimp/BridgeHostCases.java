package com.growingio.unimp;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

public final class BridgeHostCases {
    private static final String APP = "__UNI__TEST";

    private static final class Analytics implements HostAnalytics {
        int admitted;
        String userId;
        String userKey;
        String eventUser;
        String domain;
        Long pageTimestamp;
        boolean sourceVisible;
        boolean collecting = true;
        boolean permitQueue = true;
        boolean uncertain = false;

        public boolean ready() { return true; }
        public String accountId() { return "account"; }
        public String dataSourceId() { return "source"; }
        public boolean idMapping() { return true; }
        public String sdkVersion() { return "4.5.4"; }
        public boolean dataCollect() { return collecting; }
        public boolean post(Runnable task) { task.run(); return true; }
        public void setIdentity(String id, String key) { userId = id; userKey = key; }
        public boolean enqueue(String appId, JSONObject draft, Long pageTime, boolean sourceVisible) {
            if (uncertain) throw new IllegalStateException();
            if (!permitQueue) return false;
            domain = appId;
            pageTimestamp = pageTime;
            this.sourceVisible = sourceVisible;
            eventUser = userId;
            admitted++;
            return true;
        }
    }

    private static final class Guest implements BridgeHost.Source {
        final Object container;
        int state = 3;
        Runnable death;
        Guest() { this(new Object()); }
        Guest(Object container) { this.container = container; }
        public int state() { return state; }
        public boolean same(BridgeHost.Source other) { return this == other; }
        public boolean sameContainer(BridgeHost.Source other) {
            return other instanceof Guest && ((Guest) other).container == container;
        }
        public boolean watch(Runnable callback) { death = callback; return true; }
        public void unlink() { death = null; }
        void die() { state = 0; if (death != null) death.run(); }
    }

    private static String wire(String operation, long id, long generation, String connection, String payload) {
        return "{\"version\":1,\"requestId\":" + id + ",\"instanceId\":\"renderer\",\"generation\":" + generation
                + ",\"method\":\"" + operation + "\""
                + (connection == null ? "" : ",\"connectionId\":\"" + connection + "\"")
                + ",\"payload\":" + payload + "}";
    }

    private static JSONObject send(BridgeHost host, Guest guest, String opening, String request) throws Exception {
        return host.execute(APP, opening, guest, BridgeWire.read(request));
    }

    private static String helloRequest(long id, long generation) {
        return wire("hello", id, generation, null, "{\"appId\":\"" + APP
                + "\",\"accountId\":\"account\",\"dataSourceId\":\"source\",\"idMapping\":true,\"sdkVersion\":\"1.0.0\"}");
    }

    private static String hello(BridgeHost host, Guest guest, String opening, long id, long generation) throws Exception {
        JSONObject reply = send(host, guest, opening, helloRequest(id, generation));
        equal("ok", reply.opt("status"));
        equal(5, reply.getJSONObject("payload").getJSONArray("events").length());
        return reply.getString("connectionId");
    }

    private static void equal(Object expected, Object actual) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError("expected " + expected + ", received " + actual);
        }
    }

    private static String identityPayload(String userId, String userKey) throws Exception {
        JSONObject payload = new JSONObject().put("userId", userId);
        if (userKey != null) payload.put("userKey", userKey);
        return payload.toString();
    }

    private static void checkIdentityLimits() throws Exception {
        Analytics analytics = new Analytics();
        BridgeHost host = new BridgeHost(analytics, Collections.singletonMap(APP, true));
        Guest guest = new Guest();
        String opening = host.open(APP);
        String connection = hello(host, guest, opening, 1, 1);
        equal("ok", send(host, guest, opening,
                wire("setUserId", 2, 1, connection, identityPayload("user", "key"))).opt("status"));
        equal("ok", send(host, guest, opening,
                wire("setUserId", 3, 1, connection, identityPayload("user", ""))).opt("status"));
        equal(null, analytics.userKey);

        String limit = new String(new char[996]).replace('\0', 'a');
        String largestKey = new String(new char[335]).replace('\0', '中');
        equal("ok", send(host, guest, opening,
                wire("setUserId", 4, 1, connection, identityPayload(limit, largestKey))).opt("status"));
        equal("invalid_payload", send(host, guest, opening,
                wire("setUserId", 5, 1, connection, identityPayload(limit + "a", null))).opt("code"));
        equal("invalid_payload", send(host, guest, opening,
                wire("setUserId", 6, 1, connection, identityPayload("other", largestKey + "a"))).opt("code"));
        equal("invalid_payload", send(host, guest, opening,
                wire("setUserId", 7, 1, connection, "{\"userId\":\"\\ud800\"}")).opt("code"));
        equal(limit, analytics.userId);
        equal(largestKey, analytics.userKey);
    }

    private static void checkWireEncoding() throws Exception {
        String value = new String(new char[1000]).replace("\0", "\\u2028");
        StringBuilder attributes = new StringBuilder("{\"\":\"\"");
        for (int index = 0; index < 46; index++) {
            attributes.append(",\"").append(index).append("\":\"").append(value).append('"');
        }
        attributes.append('}');
        String expanded = wire("dispatchEvent", 2, 1, "connection", "{\"event\":{\"eventType\":\"CUSTOM\","
                + "\"timestamp\":0,\"eventName\":\"test\",\"attributes\":" + attributes + "}}");
        equal("payload_too_large", BridgeWire.read(expanded).error);
        BridgeWire compact = BridgeWire.read(BridgeWire.compact(expanded));
        equal(null, compact.error);
        equal(null, compact.eventError(compact.payload.getJSONObject("event"), null));
        equal(new JSONObject(expanded).toString(), new JSONObject(BridgeWire.compact(expanded)).toString());
        String literal = "{\"text\":\"\\\\u2028\\\"\\u0085\\/path\"}";
        equal(new JSONObject(literal).getString("text"),
                new JSONObject(BridgeWire.compact(literal)).getString("text"));

        Map<String, Object> envelope = new HashMap<>();
        envelope.put("requestId", 2);
        envelope.put("generation", 1);
        envelope.put("instanceId", "renderer");
        envelope.put("method", "dispatchEvent");
        envelope.put("connectionId", "connection");
        JSONObject reply = BridgeWire.rejectEnvelope(envelope, "payload_too_large");
        equal(2L, reply.getLong("requestId"));
        equal("connection", reply.getString("connectionId"));
    }

    private static void checkRendererReplacement() throws Exception {
        Analytics analytics = new Analytics();
        BridgeHost host = new BridgeHost(analytics, Collections.singletonMap(APP, true));
        Guest first = new Guest();
        Guest next = new Guest(first.container);
        String opening = host.open(APP);
        String oldConnection = hello(host, first, opening, 1, 1);
        equal("source_closed", send(host, next, opening, helloRequest(1, 1)).opt("code"));
        first.state = 0;
        equal("source_closed", send(host, new Guest(), opening, helloRequest(1, 1)).opt("code"));
        String connection = hello(host, next, opening, 1, 1);
        host.retire(APP, opening, first);
        equal("source_closed", send(host, first, opening,
                wire("setUserId", 2, 1, oldConnection, identityPayload("stale", null))).opt("code"));
        equal("ok", send(host, next, opening, wire("clearUserId", 2, 1, connection, "{}")).opt("status"));
    }

    public static void main(String[] args) throws Exception {
        checkIdentityLimits();
        checkWireEncoding();
        checkRendererReplacement();
        Analytics analytics = new Analytics();
        BridgeHost host = new BridgeHost(analytics, Collections.singletonMap(APP, true));
        Guest a = new Guest();
        String first = host.open(APP);
        String connection = hello(host, a, first, 1, 1);
        equal(null, host.open(APP));

        String page = wire("dispatchEvent", 2, 1, connection, "{\"pageViewId\":\"view\",\"event\":{\"eventType\":\"PAGE\",\"timestamp\":0,\"path\":\"/home\"}}");
        analytics.permitQueue = false;
        equal("queue_full", send(host, a, first, page).opt("code"));
        String badView = wire("dispatchEvent", 3, 1, connection, "{\"pageViewId\":\"view\",\"event\":{\"eventType\":\"VIEW_CLICK\",\"timestamp\":2,\"path\":\"/home\",\"xpath\":\"/button\"}}");
        equal("page_unavailable", send(host, a, first, badView).opt("code"));
        analytics.permitQueue = true;
        equal("accepted", send(host, a, first, page.replace("\"requestId\":2", "\"requestId\":4")).opt("status"));
        equal("duplicate_request", send(host, a, first, page.replace("\"requestId\":2", "\"requestId\":4")).opt("code"));
        equal(APP, analytics.domain);
        equal("invalid_payload", send(host, a, first, badView.replace("\"requestId\":3", "\"requestId\":5")
                .replace("\"xpath\"", "\"extra\":true,\"xpath\"")).opt("code"));
        equal("accepted", send(host, a, first, badView.replace("\"requestId\":3", "\"requestId\":6")).opt("status"));
        equal(0L, analytics.pageTimestamp);
        equal(true, analytics.sourceVisible);

        equal("ok", send(host, a, first, wire("setUserId", 7, 1, connection, "{\"userId\":\"A\",\"userKey\":\"key\"}")).opt("status"));
        a.state = BridgeHost.ALIVE;
        equal("accepted", send(host, a, first, wire("dispatchEvent", 8, 1, connection, "{\"event\":{\"eventType\":\"CUSTOM\",\"timestamp\":3,\"eventName\":\"test\"}}")).opt("status"));
        equal(false, analytics.sourceVisible);
        a.state = BridgeHost.ALIVE | BridgeHost.VISIBLE;
        equal("A", analytics.eventUser);
        equal("ok", send(host, a, first, wire("clearUserId", 9, 1, connection, "{}")).opt("status"));
        equal(null, analytics.userKey);
        equal(null, analytics.userId);

        host.permission(APP, false);
        equal("identity_not_allowed", send(host, a, first, wire("setUserId", 10, 1, connection, "{\"userId\":\"wrong\"}")).opt("code"));
        host.permission(APP, true);
        analytics.collecting = false;
        JSONObject disabled = send(host, a, first, wire("clearUserId", 11, 1, connection, "{}"));
        equal("collection_disabled", disabled.opt("code"));
        equal(false, disabled.getJSONObject("host").getBoolean("dataCollect"));
        analytics.collecting = true;
        analytics.uncertain = true;
        JSONObject unknown = send(host, a, first, wire("dispatchEvent", 12, 1, connection, "{\"event\":{\"eventType\":\"CUSTOM\",\"timestamp\":3,\"eventName\":\"test\"}}"));
        equal("unknown", unknown.opt("status"));
        analytics.uncertain = false;

        equal(true, host.close(APP, first));
        equal("source_closed", send(host, a, first, wire("setUserId", 13, 1, connection, "{\"userId\":\"stale\"}")).opt("code"));
        equal("source_closed", send(host, a, first, helloRequest(14, 2)).opt("code"));
        equal(null, host.open(APP));
        a.state = 0; // A live guest process may miss the retire message from the destroyed module.
        Guest b = new Guest();
        String second = host.open(APP);
        equal(null, a.death);
        String newConnection = hello(host, b, second, 1, 1);
        equal("source_closed", send(host, a, first, wire("setUserId", 13, 1, connection, "{\"userId\":\"stale\"}")).opt("code"));
        equal("source_closed", send(host, a, first, helloRequest(14, 2)).opt("code"));
        equal("source_closed", send(host, new Guest(), second, wire("clearUserId", 2, 1, newConnection, "{}")).opt("code"));
        equal(null, analytics.userId);
        equal(3, analytics.admitted);
        // Module destruction may close the Binder token without delivering retire.
        b.state = 0;
        Guest c = new Guest();
        String third = host.open(APP);
        equal(false, third == null);
        equal(null, b.death);
        String thirdConnection = hello(host, c, third, 1, 1);
        host.retire(APP, second, b);
        equal("ok", send(host, c, third, wire("clearUserId", 2, 1, thirdConnection, "{}")).opt("status"));
        c.die();
        hello(host, new Guest(), host.open(APP), 1, 1);
        System.out.println("Android UniMP bridge contract passed");
    }
}
