#import "GIOUniMPConnection.h"
#import "GIOUniMPWire.h"

@implementation GIOUniMPOpening
@end

NSDictionary *GIOUniMPExecute(GIOUniMPOpening *o, WXSDKInstance *source, NSDictionary *r, BOOL (^visible)(void),
                              NSNumber *permission, BOOL (^live)(WXSDKInstance *), GIOUniMPAdmission admit) {
    NSDictionary * (^reject)(NSString *) = ^(NSString *code) {
        NSDictionary *gate = [code isEqual:@"collection_disabled"]
                                 ? @{@"dataCollect" : @NO, @"containerVisible" : @(visible())}
                                 : nil;
        return GIOUniMPReply(r, @"rejected", code, gate);
    };
    if (!o || !o.container || !o.controller || !live(source))
        return reject(@"source_closed");
    if (!permission)
        return reject(@"app_not_allowed");
    NSDictionary *config = GIOUniMPConfiguration();
    if (!config)
        return reject(@"host_not_ready");
    NSDictionary *(^gate)(void) = ^NSDictionary *{
        return @{@"dataCollect" : @(GIOUniMPCollecting()), @"containerVisible" : @(visible())};
    };
    NSString *method = r[@"method"];
    NSDictionary *p = r[@"payload"];
    long long generation = [r[@"generation"] longLongValue];
    long long requestId = [r[@"requestId"] longLongValue];
    if ([method isEqual:@"hello"]) {
        if (![o.appId isEqual:p[@"appId"]] || ![config[@"accountId"] isEqual:p[@"accountId"]] ||
            ![config[@"dataSourceId"] isEqual:p[@"dataSourceId"]] ||
            ![config[@"idMapping"] isEqual:p[@"idMapping"]])
            return reject(@"configuration_mismatch");
        if (o.renderer != source && live(o.renderer))
            return reject(@"source_closed");
        if (o.renderer == source && (![o.instanceId isEqual:r[@"instanceId"]] || generation <= o.generation ||
                                     requestId <= o.highestRequest))
            return reject(@"stale_connection");
        // A visible opening can send hello before UIKit finishes foreground activation.
        if (o.hostVisible && !visible())
            return reject(@"host_not_ready");
        o.renderer = source;
        o.instanceId = r[@"instanceId"];
        o.generation = generation;
        o.highestRequest = requestId;
        o.page = nil;
        o.pageId = nil;
        o.connection = NSUUID.UUID.UUIDString;
        NSMutableDictionary *payload = [config mutableCopy];
        [payload addEntriesFromDictionary:@{
            @"platform" : @"iOS",
            @"hostType" : @"native",
            @"appId" : o.appId,
            @"identityWrite" : @(permission.boolValue),
            @"events" : GIOUniMPEvents(),
            @"host" : gate()
        }];
        NSMutableDictionary *reply = [GIOUniMPReply(r, @"ok", nil, nil) mutableCopy];
        reply[@"connectionId"] = o.connection;
        reply[@"payload"] = payload;
        return reply;
    }
    if (source != o.renderer || ![o.connection isEqual:r[@"connectionId"]] ||
        ![o.instanceId isEqual:r[@"instanceId"]] || generation != o.generation)
        return reject(@"stale_connection");
    if (requestId <= o.highestRequest)
        return reject(@"duplicate_request");
    o.highestRequest = requestId;
    if (!GIOUniMPCollecting())
        return reject(@"collection_disabled");
    BOOL dispatch = [method isEqual:@"dispatchEvent"];
    NSDictionary *e = p[@"event"];
    BOOL needsIdentity = !dispatch || [e[@"eventType"] isEqual:@"LOGIN_USER_ATTRIBUTES"];
    if (needsIdentity && !permission.boolValue)
        return reject(@"identity_not_allowed");
    if (!dispatch) {
        NSString *error = admit(YES, nil);
        if (error)
            return reject(error);
        BOOL ok = GIOUniMPIdentify(p[@"userId"], p[@"userKey"]);
        return GIOUniMPReply(r, ok ? @"ok" : @"unknown", ok ? nil : @"native_result_unknown", gate());
    }
    NSString *pageId = p[@"pageViewId"];
    BOOL page = [e[@"eventType"] isEqual:@"PAGE"];
    if (page && [o.pageId isEqual:pageId])
        return reject(@"invalid_payload");
    if (!page && pageId &&
        (![o.pageId isEqual:pageId] || ![o.page[@"path"] isEqual:e[@"path"]] ||
         (o.page[@"query"] != e[@"query"] && ![o.page[@"query"] isEqual:e[@"query"]])))
        return reject(@"page_unavailable");
    NSString *error = GIOUniMPEnqueue(o.appId, e, !page && pageId ? o.page[@"timestamp"] : nil,
                                      ^NSString *(GIOUniMPMutation insert) {
                                          return admit(needsIdentity, insert);
                                      });
    if (error) {
        if ([error isEqual:@"native_result_unknown"])
            return GIOUniMPReply(r, @"unknown", error, gate());
        return reject(error);
    }
    if (page) {
        o.page = e;
        o.pageId = pageId;
    }
    return GIOUniMPReply(r, @"accepted", nil, gate());
}
