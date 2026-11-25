#import "GIOUniMPWire.h"
#import "GIOUniMPConnection.h"
#import "GIOUniMPAnalytics.h"

// Real protocol/connection code runs against a deterministic host adapter.
static BOOL collecting = YES;
static NSString *failure;
static NSUInteger writes;
static NSNumber *lastPageTimestamp;
static NSString *identity;
static NSUInteger checks;

NSDictionary *GIOUniMPConfiguration(void) {
    return @{@"accountId" : @"a", @"dataSourceId" : @"d", @"idMapping" : @NO, @"nativeSdkVersion" : @"4.13.0"};
}
BOOL GIOUniMPCollecting(void) { return collecting; }
NSString *GIOUniMPEnqueue(NSString *app, NSDictionary *event, NSNumber *pageTimestamp, GIOUniMPInsertGate gate) {
    lastPageTimestamp = pageTimestamp;
    return gate(^NSString *{
        if (!failure)
            writes++;
        return failure;
    });
}
BOOL GIOUniMPIdentify(NSString *user, NSString *key) {
    identity = user;
    return YES;
}

static void check(BOOL condition, int line) {
    if (!condition) {
        fprintf(stderr, "contract failure at line %d\n", line);
        exit(1);
    }
    checks++;
}
#define EXPECT(...) check((__VA_ARGS__), __LINE__)

static NSMutableDictionary *request(NSString *method, NSDictionary *payload, NSUInteger rid, NSUInteger gen,
                                    NSString *connection) {
    NSMutableDictionary *r = [@{
        @"version" : @1,
        @"requestId" : @(rid),
        @"instanceId" : @"js-A",
        @"generation" : @(gen),
        @"method" : method,
        @"payload" : payload
    } mutableCopy];
    r[@"connectionId"] = connection;
    return r;
}

int main(void) {
    @autoreleasepool {
        NSString *error;
        NSDictionary *p = @{
            @"appId" : @"guest",
            @"accountId" : @"a",
            @"dataSourceId" : @"d",
            @"idMapping" : @NO,
            @"sdkVersion" : @"1"
        };
        NSMutableDictionary *hello = request(@"hello", p, 1, 1, nil);
        EXPECT(GIOUniMPSnapshot(hello, &error) && !error);
        for (id v in @[ @NO, @0, @1.5, @"1", @9007199254740992LL ]) {
            NSMutableDictionary *bad = hello.mutableCopy;
            bad[@"requestId"] = v;
            EXPECT([GIOUniMPValidate(bad) isEqual:@"invalid_payload"]);
            EXPECT(GIOUniMPHeader(bad).count == 1);
        }
        NSDictionary *page = @{@"eventType" : @"PAGE", @"path" : @"path", @"query" : @"q", @"timestamp" : @0};
        NSDictionary *pagePayload = @{@"event" : page, @"pageViewId" : @"page"};
        NSMutableDictionary *event = request(@"dispatchEvent", pagePayload, 2, 1, @"conn");
        EXPECT(!GIOUniMPValidate(event));
        NSMutableDictionary *badPage = page.mutableCopy;
        for (NSString *field in
             @[ @"domain", @"platform", @"userId", @"sessionId", @"deviceId", @"eventSequenceId" ]) {
            badPage[field] = @"x";
            event[@"payload"] = @{@"event" : badPage, @"pageViewId" : @"page"};
            EXPECT([GIOUniMPValidate(event) isEqual:@"invalid_payload"]);
            [badPage removeObjectForKey:field];
        }
        // Match the guest's unescaped '/' and UTF-8 byte cap exactly.
        badPage[@"path"] = @"";
        event[@"payload"] = @{@"event" : badPage, @"pageViewId" : @"page"};
        NSUInteger base = [NSJSONSerialization dataWithJSONObject:event
                                                          options:NSJSONWritingWithoutEscapingSlashes
                                                            error:NULL]
                              .length;
        badPage[@"path"] = [@"" stringByPaddingToLength:256 * 1024 - base withString:@"/" startingAtIndex:0];
        EXPECT(GIOUniMPSnapshot(event, &error) != nil);
        badPage[@"path"] = [badPage[@"path"] stringByAppendingString:@"界"];
        EXPECT(!GIOUniMPSnapshot(event, &error) && [error isEqual:@"payload_too_large"]);
        NSMutableDictionary *click = [@{
            @"eventType" : @"VIEW_CLICK",
            @"path" : @"path",
            @"query" : @"q",
            @"timestamp" : @9,
            @"xpath" : @"root/button",
            @"index" : @1,
            @"hyperlink" : @"url"
        } mutableCopy];
        event[@"payload"] = @{@"event" : click, @"pageViewId" : @"page"};
        EXPECT(!GIOUniMPValidate(event));
        click[@"eventType"] = @"VIEW_CHANGE";
        EXPECT([GIOUniMPValidate(event) isEqual:@"invalid_payload"]);
        [click removeObjectsForKeys:@[ @"hyperlink", @"index" ]];
        EXPECT(!GIOUniMPValidate(event));
        NSDictionary *custom = @{
            @"eventType" : @"CUSTOM",
            @"eventName" : @"_e1",
            @"timestamp" : @0,
            @"attributes" : @{@"x" : @"false"}
        };
        event[@"payload"] = @{@"event" : custom};
        EXPECT(!GIOUniMPValidate(event));
        event[@"payload"] = @{@"event" : custom, @"pageViewId" : @"page"};
        EXPECT([GIOUniMPValidate(event) isEqual:@"invalid_payload"]);
        NSDictionary *attrs =
            @{@"eventType" : @"LOGIN_USER_ATTRIBUTES",
              @"attributes" : @{@"a" : @""},
              @"timestamp" : @1};
        event[@"payload"] = @{@"event" : attrs};
        EXPECT(!GIOUniMPValidate(event));
        NSObject *container = [NSObject new], *renderer = [NSObject new], *foreign = [NSObject new];
        GIOUniMPOpening *o = [GIOUniMPOpening new];
        o.appId = @"guest";
        o.container = (id)container;
        o.controller = (id)container;
        BOOL (^live)(WXSDKInstance *) = ^BOOL(WXSDKInstance *s) {
            return s != nil;
        };
        __block NSString *admissionError;
        __block BOOL visible = NO;
        __block BOOL pauseAfterInsert = NO;
        BOOL (^isVisible)(void) = ^BOOL { return visible; };
        GIOUniMPAdmission admit = ^NSString *(BOOL needsIdentity, GIOUniMPMutation insert) {
            if (admissionError)
                return admissionError;
            NSString *error = insert ? insert() : nil;
            if (insert && pauseAfterInsert) {
                collecting = NO;
                visible = NO;
            }
            return error;
        };
        NSDictionary * (^run)(NSDictionary *, NSNumber *) = ^(NSDictionary *r, NSNumber *permission) {
            return GIOUniMPExecute(o, (id)renderer, r, isVisible, permission, live, admit);
        };
        // The guest can send hello before UIKit has made the host active again.
        o.hostVisible = YES;
        EXPECT([run(hello, @YES)[@"code"] isEqual:@"host_not_ready"]);
        EXPECT(!o.connection && !o.renderer);
        o.hostVisible = NO;
        NSDictionary *reply = run(hello, @1);
        EXPECT([reply[@"status"] isEqual:@"ok"] && [reply[@"payload"][@"platform"] isEqual:@"iOS"]);
        EXPECT((__bridge CFTypeRef)reply[@"payload"][@"identityWrite"] == kCFBooleanTrue);
        EXPECT(![reply[@"payload"][@"host"][@"containerVisible"] boolValue]);
        EXPECT([[run(hello, @YES) objectForKey:@"code"] isEqual:@"stale_connection"]);
        EXPECT([GIOUniMPExecute(o, (id)foreign, hello, isVisible, @YES, live, admit)[@"code"] isEqual:@"source_closed"]);
        NSString *conn = reply[@"connectionId"];
        event = request(@"dispatchEvent", @{@"event" : click, @"pageViewId" : @"page"}, 2, 1, conn);
        EXPECT([run(event, @YES)[@"code"] isEqual:@"page_unavailable"]);
        event[@"payload"] = pagePayload;
        event[@"requestId"] = @3;
        failure = @"queue_full";
        EXPECT([run(event, @YES)[@"code"] isEqual:@"queue_full"] && !o.page);
        failure = nil;
        event[@"requestId"] = @4;
        EXPECT([run(event, @YES)[@"status"] isEqual:@"accepted"] && o.page && writes == 1);
        EXPECT([run(event, @YES)[@"code"] isEqual:@"duplicate_request"] && writes == 1);
        event[@"payload"] = @{@"event" : click, @"pageViewId" : @"page"};
        event[@"requestId"] = @5;
        EXPECT([run(event, @YES)[@"status"] isEqual:@"accepted"] && writes == 2 &&
               [lastPageTimestamp isEqual:@0]);
        click[@"query"] = @"wrong";
        event[@"requestId"] = @6;
        EXPECT([run(event, @YES)[@"code"] isEqual:@"page_unavailable"] && writes == 2);
        event[@"payload"] = @{@"event" : attrs};
        event[@"requestId"] = @7;
        EXPECT([run(event, @NO)[@"code"] isEqual:@"identity_not_allowed"]);
        collecting = NO;
        event[@"requestId"] = @8;
        reply = run(event, @YES);
        EXPECT([reply[@"code"] isEqual:@"collection_disabled"] && [reply[@"host"][@"dataCollect"] isEqual:@NO]);
        collecting = YES;
        event[@"requestId"] = @9;
        failure = @"native_result_unknown";
        EXPECT([run(event, @YES)[@"status"] isEqual:@"unknown"]);
        failure = nil;
        NSMutableDictionary *set = request(@"setUserId", @{@"userId" : @"u"}, 10, 1, conn);
        EXPECT([run(set, @NO)[@"code"] isEqual:@"identity_not_allowed"] && !identity);
        set[@"requestId"] = @11;
        EXPECT([run(set, @YES)[@"status"] isEqual:@"ok"] && [identity isEqual:@"u"]);
        hello[@"generation"] = @2;
        hello[@"requestId"] = @12;
        reply = run(hello, @0);
        EXPECT([reply[@"status"] isEqual:@"ok"] && ![conn isEqual:reply[@"connectionId"]] && !o.page);
        EXPECT((__bridge CFTypeRef)reply[@"payload"][@"identityWrite"] == kCFBooleanFalse);
        EXPECT([run(set, @YES)[@"code"] isEqual:@"stale_connection"]);
        EXPECT([GIOUniMPExecute(nil, (id)renderer, hello, isVisible, @YES, live, admit)[@"code"] isEqual:@"source_closed"]);
        EXPECT([run(hello, nil)[@"code"] isEqual:@"app_not_allowed"]);
        conn = reply[@"connectionId"];
        NSUInteger priorWrites = writes;
        admissionError = @"source_closed";
        event = request(@"dispatchEvent", pagePayload, 13, 2, conn);
        EXPECT([run(event, @YES)[@"code"] isEqual:@"source_closed"] && writes == priorWrites && !o.page);
        admissionError = @"collection_disabled";
        set = request(@"clearUserId", @{}, 14, 2, conn);
        reply = run(set, @YES);
        EXPECT([reply[@"code"] isEqual:@"collection_disabled"] &&
               [reply[@"host"][@"dataCollect"] isEqual:@NO] && [identity isEqual:@"u"]);
        admissionError = nil;
        visible = YES;
        pauseAfterInsert = YES;
        event[@"requestId"] = @15;
        reply = run(event, @YES);
        EXPECT([reply[@"status"] isEqual:@"accepted"] && writes == priorWrites + 1 &&
               [reply[@"host"][@"dataCollect"] isEqual:@NO] &&
               [reply[@"host"][@"containerVisible"] isEqual:@NO]);
        (void)container.description; // retain the actual native owner through the assertions
        printf("%lu native contract assertions passed\n", (unsigned long)checks);
    }
}
