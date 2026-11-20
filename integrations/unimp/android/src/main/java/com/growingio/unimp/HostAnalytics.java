package com.growingio.unimp;

import org.json.JSONObject;

/** The existing Android tracker and its serial execution context. */
public interface HostAnalytics {
    boolean ready();
    String accountId();
    String dataSourceId();
    boolean idMapping();
    String sdkVersion();
    boolean dataCollect();
    boolean post(Runnable task);

    /** Called on the tracker thread. A null userId clears both identity fields. */
    void setIdentity(String userId, String userKey);

    /** Returns true after admission to the SDK queue. Exceptions leave the result unknown. */
    boolean enqueue(String trustedAppId, JSONObject draft, Long sourcePageTimestamp, boolean sourceVisible);
}
