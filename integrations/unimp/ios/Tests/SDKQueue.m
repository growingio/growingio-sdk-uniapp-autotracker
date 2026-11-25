#import <sqlite3.h>
#import <objc/runtime.h>
#import "GrowingTrackerCore/FileStorage/GrowingFileStorage.h"
#import "GrowingTrackerCore/Network/Request/Adapter/GrowingEventRequestAdapters.h"
#import "Modules/DefaultServices/GrowingEventRequestJSONAdapter.h"
#import "Modules/DefaultServices/GrowingEventRequestProtobufAdapter.h"
#import "Modules/DefaultServices/GrowingEventRequestCompressionAdapter.h"
#import "Services/Network/GrowingNetworkManager.h"
#import "Services/Protobuf/Proto/GrowingEvent.pbobjc.h"
#import "GIOUniMPAnalytics.h"
#import "GIOUniMPWire.h"
#import "GrowingTrackerCore/Event/GrowingEventManager.h"
#import "GrowingTrackerCore/Event/GrowingCustomEvent.h"
#import "GrowingTrackerCore/Event/Tools/GrowingPersistenceDataProvider.h"
#import "GrowingTrackerCore/Manager/GrowingConfigurationManager.h"
#import "GrowingTrackerCore/Manager/GrowingSession.h"
#import "GrowingTrackerCore/Thread/GrowingDispatchManager.h"
#import "GrowingTrackerCore/Utils/GrowingDeviceInfo.h"
#import "GrowingTrackerCore/Public/GrowingServiceManager.h"
#import "Services/JSON/GrowingEventJSONDatabase.h"
#import "Services/Protobuf/GrowingEventProtobufDatabase.h"

#define CHECK(...)                                                                                             \
    do {                                                                                                       \
        if (!(__VA_ARGS__)) {                                                                                  \
            fprintf(stderr, "failure %d\n", __LINE__);                                                         \
            exit(1);                                                                                           \
        }                                                                                                      \
    } while (0)
@interface GrowingPersistenceDataProvider (TestStorage)
- (void)setGrowingUserdefault:(id)value;
@end

@interface MemoryDefaults : NSObject
@property(nonatomic, strong) NSMutableDictionary *store;
@end
@implementation MemoryDefaults
- (instancetype)init {
    if ((self = [super init]))
        _store = [NSMutableDictionary dictionary];
    return self;
}
- (void)setValue:(id)value forKey:(NSString *)key {
    self.store[key] = value;
}
- (id)valueForKey:(NSString *)key {
    return self.store[key];
}
- (BOOL)synchronize {
    return YES;
}
@end

@interface GrowingNetworkManager (RequestInspection)
- (NSURLRequest *)createRequest:(id<GrowingRequestProtocol>)request;
@end

@interface TestWriteObserver : NSObject <GrowingEventInterceptor>
@property(nonatomic) NSUInteger notifications;
@end
@implementation TestWriteObserver
- (void)growingEventManagerEventDidWrite:(GrowingBaseEvent *)event {
    self.notifications++;
    [NSException raise:@"ObserverFailure" format:@"Simulated failure after successful insert"];
}
@end

@interface GrowingEventManager (UploadTest)
- (GrowingEventChannel *)gioUniMPJSONChannelForEvent:(NSString *)eventType;
@property(nonatomic, readonly) NSDictionary<NSString *, GrowingEventChannel *> *currentEventChannelMap;
- (void)sendEventsOfChannel_unsafe:(GrowingEventChannel *)channel;
@end

static NSURLRequest *captured;
@interface CaptureNetwork : NSObject <GrowingEventNetworkService>
@end
@implementation CaptureNetwork
- (void)sendRequest:(id<GrowingRequestProtocol>)request
         completion:(void (^)(NSHTTPURLResponse *, NSData *, NSError *))completion {
    captured = [GrowingNetworkManager.sharedInstance createRequest:request];
}
@end

static NSURLRequest *outgoing(GrowingEventChannel *channel) {
    captured = nil;
    [GrowingEventManager.sharedInstance sendEventsOfChannel_unsafe:channel];
    CHECK(captured.HTTPBody.length);
    channel.isUploading = NO;
    return captured;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        BOOL pb = argc > 2;
        GrowingTrackConfiguration *c = [GrowingTrackConfiguration configurationWithAccountId:@"project"];
        c.dataSourceId = @"data";
        c.useProtobuf = pb;
        c.idMappingEnabled = YES;
        c.customEventWithPath = YES;
        c.dataCollectionServerHost = @"http://127.0.0.1";
        c.encryptEnabled = NO;
        c.compressEnabled = NO;
        GrowingConfigurationManager.sharedInstance.trackConfiguration = c;
        [GrowingDeviceInfo.currentDeviceInfo setValue:@"test-device" forKey:@"deviceIDString"];
        [GrowingDeviceInfo.currentDeviceInfo setValue:@"host.app" forKey:@"bundleID"];
        [GrowingPersistenceDataProvider.sharedInstance setGrowingUserdefault:[MemoryDefaults new]];
        [GrowingSession startSession];
        [GrowingSession.currentSession setValue:@YES forKey:@"sentVisitAfterRefreshSessionId"];
        [GrowingServiceManager.sharedInstance registerService:@protocol(GrowingEventDatabaseService)
                                                    implClass:GrowingEventJSONDatabase.class];
        [GrowingServiceManager.sharedInstance registerService:@protocol(GrowingPBEventDatabaseService)
                                                    implClass:GrowingEventProtobufDatabase.class];
        NSString *dbpath = [NSString stringWithUTF8String:argv[1]];
        [GrowingServiceManager.sharedInstance registerService:@protocol(GrowingEventNetworkService)
                                                    implClass:CaptureNetwork.class];
        for (Class adapter in @[
                 GrowingEventRequestJSONAdapter.class, GrowingEventRequestProtobufAdapter.class,
                 GrowingEventRequestCompressionAdapter.class
             ]) {
            [GrowingEventRequestAdapters.sharedInstance addAdapter:adapter];
        }
        NSString *tracking = [dbpath stringByAppendingString:@".tracking"];
        method_setImplementation(
            class_getClassMethod(GrowingFileStorage.class, @selector(getTimingDatabasePath)),
            imp_implementationWithBlock(^(id self) {
                return dbpath;
            }));
        method_setImplementation(
            class_getClassMethod(GrowingFileStorage.class, @selector(getRealtimeDatabasePath)),
            imp_implementationWithBlock(^(id self) {
                return tracking;
            }));
        [GrowingDispatchManager
            dispatchInGrowingThread:^{
                GrowingEventManager *manager = GrowingEventManager.sharedInstance;
                [manager configManager];
                GrowingEventChannel *hostActions = manager.currentEventChannelMap[@"VISIT"];
                GrowingEventChannel *hostCustom = manager.currentEventChannelMap[@"CUSTOM"];
                GrowingEventChannel *actions = [manager gioUniMPJSONChannelForEvent:@"PAGE"];
                GrowingEventChannel *custom = [manager gioUniMPJSONChannelForEvent:@"CUSTOM"];
                CHECK(actions.persistenceType == GrowingEventPersistenceTypeJSON &&
                      custom.persistenceType == GrowingEventPersistenceTypeJSON);
                CHECK(hostCustom.persistenceType ==
                      (pb ? GrowingEventPersistenceTypeProtobuf : GrowingEventPersistenceTypeJSON));
                CHECK(GIOUniMPConfiguration() && GIOUniMPCollecting());
                CHECK(GIOUniMPIdentify(@"account", @"key"));
                if (pb) {
                    CHECK(hostActions.persistenceType == GrowingEventPersistenceTypeProtobuf);
                    GrowingVisitBuilder *visit = [GrowingVisitEvent builder];
                    visit.setExtraSdk(@{@"host-lib" : @"3.1"});
                    captured = nil;
                    [manager postEventBuilder:visit];
                    CHECK([[captured valueForHTTPHeaderField:@"Content-Type"] isEqual:@"application/protobuf"]);
                    GrowingPBEventV3List *visits = [GrowingPBEventV3List parseFromData:captured.HTTPBody
                                                                                 error:NULL];
                    CHECK(visits.valuesArray.count == 1 &&
                          [visits.valuesArray.firstObject.extraSdk[@"host-lib"] isEqual:@"3.1"]);
                    hostActions.isUploading = NO;
                }
                GrowingCustomBuilder *host = [GrowingCustomEvent builder];
                host.setEventName(@"host");
                [manager postEventBuilder:host];
                NSURLRequest *hostOnly = outgoing(hostCustom);
                if (pb) {
                    CHECK([[hostOnly valueForHTTPHeaderField:@"Content-Type"] isEqual:@"application/protobuf"]);
                    GrowingPBEventV3List *list = [GrowingPBEventV3List parseFromData:hostOnly.HTTPBody
                                                                               error:NULL];
                    CHECK(list.valuesArray.count == 1 &&
                          [list.valuesArray.firstObject.eventName isEqual:@"host"]);
                } else {
                    CHECK([[hostOnly valueForHTTPHeaderField:@"Content-Type"] isEqual:@"application/json"]);
                }
                NSArray *drafts = @[
                    @{
                        @"eventType" : @"PAGE",
                        @"path" : @"p",
                        @"query" : @"q",
                        @"title" : @"title",
                        @"referralPage" : @"previous",
                        @"timestamp" : @0
                    },
                    @{
                        @"eventType" : @"VIEW_CLICK",
                        @"path" : @"p",
                        @"query" : @"q",
                        @"xpath" : @"button",
                        @"index" : @1,
                        @"hyperlink" : @"url",
                        @"timestamp" : @999
                    },
                    @{
                        @"eventType" : @"VIEW_CHANGE",
                        @"path" : @"p",
                        @"query" : @"q",
                        @"xpath" : @"input",
                        @"textValue" : @"text",
                        @"timestamp" : @998
                    },
                    @{
                        @"eventType" : @"CUSTOM",
                        @"eventName" : @"custom",
                        @"attributes" : @{@"literal" : @"false"},
                        @"timestamp" : @997
                    },
                    @{
                        @"eventType" : @"LOGIN_USER_ATTRIBUTES",
                        @"attributes" : @{@"empty" : @""},
                        @"timestamp" : @996
                    }
                ];
                // First PAGE occurs at the epoch; the two following views must carry an explicit zero.
                NSMutableArray *all = [drafts mutableCopy];
                [all addObject:@{
                    @"eventType" : @"PAGE",
                    @"timestamp" : @552,
                    @"path" : @"p2",
                    @"query" : @"q2"
                }];
                [all addObject:@{
                    @"eventType" : @"CUSTOM",
                    @"timestamp" : @554,
                    @"path" : @"p2",
                    @"query" : @"q2",
                    @"eventName" : @"linked"
                }];
                TestWriteObserver *observer = [TestWriteObserver new];
                [manager addInterceptor:observer];
                for (NSUInteger i = 0; i < all.count; i++) {
                    NSNumber *pageTime = (i == 1 || i == 2) ? @0 : (i == 6 ? @552 : nil);
                    CHECK(!GIOUniMPEnqueue(@"guest", all[i], pageTime, nil));
                }
                CHECK(observer.notifications == all.count);
                [manager removeInterceptor:observer];
                CHECK(GIOUniMPIdentify(nil, nil));
                NSUInteger guestTrackingRows = pb ? 3 : 4;
                CHECK([actions.db countOfEvents] == 4 && [custom.db countOfEvents] == guestTrackingRows);
                // Reopen the actual SDK databases so encoding depends solely on stored rows.
                GrowingEventDatabase *timingReader = [GrowingEventDatabase databaseWithPath:dbpath
                                                                                 isProtobuf:NO];
                GrowingEventDatabase *trackingReader = [GrowingEventDatabase databaseWithPath:tracking
                                                                                   isProtobuf:NO];
                actions.db = timingReader;
                custom.db = trackingReader;
                NSMutableArray *sent = [NSMutableArray array];
                for (GrowingEventChannel *channel in @[ actions, custom ]) {
                    NSURLRequest *request = outgoing(channel);
                    CHECK([[request valueForHTTPHeaderField:@"Content-Type"] isEqual:@"application/json"]);
                    NSArray *batch = [NSJSONSerialization JSONObjectWithData:request.HTTPBody
                                                                     options:0
                                                                       error:NULL];
                    CHECK(batch.count == (channel == actions ? 4 : guestTrackingRows));
                    [sent addObjectsFromArray:batch];
                }
                NSMutableDictionary *byTime = [NSMutableDictionary dictionary];
                for (NSDictionary *event in sent) {
                    CHECK([event[@"sessionId"] isEqual:GrowingSession.currentSession.sessionId]);
                    CHECK([event[@"userId"] isEqual:@"account"] && [event[@"userKey"] isEqual:@"key"]);
                    CHECK([event[@"deviceId"] isEqual:@"test-device"]);
                    byTime[event[@"timestamp"]] = event;
                }
                NSInteger previous = 0;
                for (NSDictionary *draft in all) {
                    NSDictionary *event = byTime[draft[@"timestamp"]];
                    for (NSString *key in draft)
                        CHECK([event[key] isEqual:draft[key]]);
                    CHECK([event[@"domain"] isEqual:@"guest"]);
                    if (![event[@"eventType"] isEqual:@"LOGIN_USER_ATTRIBUTES"]) {
                        NSInteger seq = [event[@"eventSequenceId"] integerValue];
                        CHECK(seq > previous);
                        previous = seq;
                    }
                }
                CHECK([byTime[@999][@"pageShowTimestamp"] isEqual:@0]);
                CHECK([byTime[@998][@"pageShowTimestamp"] isEqual:@0]);
                CHECK([byTime[@554][@"pageShowTimestamp"] isEqual:@552]);
                CHECK(![byTime[@997][@"path"] length] && !byTime[@997][@"pageShowTimestamp"]);
                CHECK(![byTime[@996][@"eventSequenceId"] integerValue] && !byTime[@996][@"pageShowTimestamp"]);
                // An INSERT failure is never acknowledged as accepted.
                sqlite3 *handle = NULL;
                CHECK(sqlite3_open(tracking.fileSystemRepresentation, &handle) == SQLITE_OK);
                CHECK(sqlite3_exec(handle,
                                   "CREATE TRIGGER reject_row BEFORE INSERT ON namedcachetable "
                                   "BEGIN SELECT RAISE(ABORT, 'test failure'); END;",
                                   NULL, NULL, NULL) == SQLITE_OK);
                sqlite3_close(handle);
                CHECK([GIOUniMPEnqueue(@"guest", drafts[3], nil, nil) isEqual:@"native_result_unknown"]);
                CHECK([trackingReader countOfEvents] == guestTrackingRows);
                printf("%s preference: verified original host queues, guest SQLite/HTTP linkage (0/552) and "
                       "post-insert observer failure\n",
                       pb ? "Protobuf" : "JSON");
            }
                      waitUntilDone:YES];
    }
}
