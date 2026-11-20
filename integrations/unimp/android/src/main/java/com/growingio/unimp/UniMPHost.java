package com.growingio.unimp;

import java.util.Map;
import java.util.Objects;

/** Install in the host process after the application's existing tracker is ready. */
public final class UniMPHost {
    private static volatile BridgeHost host;

    private UniMPHost() {}

    public static synchronized void configure(HostAnalytics analytics, Map<String, Boolean> guests) {
        BridgeHost next = new BridgeHost(Objects.requireNonNull(analytics), Objects.requireNonNull(guests));
        if (host != null) host.dispose();
        host = next;
    }

    /** Reserve the opening and put the returned token in extraData.growingioUniMP.openingId. */
    public static String open(String appId) {
        BridgeHost current = host;
        return current == null ? null : current.open(appId);
    }

    /** Revoke the connection before asking the UniMP SDK to close the container. */
    public static boolean close(String appId, String openingId) {
        BridgeHost current = host;
        return current != null && current.close(appId, openingId);
    }

    /** Report a definitive close or an open failure. A live bound source still has to retire. */
    public static void closed(String appId, String openingId) {
        BridgeHost current = host;
        if (current != null) current.closed(appId, openingId);
    }

    public static void setIdentityWrite(String appId, boolean allowed) {
        BridgeHost current = host;
        if (current != null) current.permission(appId, allowed);
    }

    public static void revokeGuest(String appId) {
        BridgeHost current = host;
        if (current != null) current.revoke(appId);
    }

    static BridgeHost current() { return host; }
}
