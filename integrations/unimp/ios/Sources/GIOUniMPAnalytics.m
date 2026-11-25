#import "GIOUniMPAnalytics.h"
#import "GIOUniMPWire.h"
#import "GrowingTrackerCore/Event/GrowingEventManager.h"
#import "GrowingTrackerCore/Event/GrowingLoginUserAttributesEvent.h"
#import "GrowingTrackerCore/Manager/GrowingConfigurationManager.h"
#import "GrowingTrackerCore/Manager/GrowingSession.h"
#import "GrowingTrackerCore/Public/GrowingEventFilter.h"
#import "GrowingTrackerCore/Public/GrowingTrackConfiguration.h"
#import "GrowingTrackerCore/GrowingRealTracker.h"
#import "Modules/Hybrid/Events/GrowingHybridCustomEvent.h"
#import "Modules/Hybrid/Events/GrowingHybridPageEvent.h"
#import "Modules/Hybrid/Events/GrowingHybridViewElementEvent.h"

// These accessors belong to GrowingAnalytics 4.13.0. The public postEventBuilder:
// returns void even if conversion or insertion fails. Use the manager's actual
// selected channel and database service to obtain the result of this event's INSERT.
@interface GrowingEventManager (GIOUniMPAdmission)
- (GrowingEventChannel *)gioUniMPJSONChannelForEvent:(NSString *)eventType;
@property(nonatomic, readonly) NSDictionary<NSString *, GrowingEventChannel *> *currentEventChannelMap;
@property(nonatomic, readonly) NSHashTable<NSObject<GrowingEventInterceptor> *> *allInterceptor;
@end
@interface GrowingEventDatabase (GIOUniMPAdmission)
@property(nonatomic, readonly) id<GrowingEventDatabaseService> db;
@end

NSDictionary *GIOUniMPConfiguration(void) {
    GrowingTrackConfiguration *c = GrowingConfigurationManager.sharedInstance.trackConfiguration;
    GrowingEventManager *manager = GrowingEventManager.sharedInstance;
    if (![GrowingTrackerVersionName isEqual:@"4.13.0"] || !c.accountId.length || !c.dataSourceId.length ||
        ![manager respondsToSelector:@selector(gioUniMPJSONChannelForEvent:)] ||
        ![manager respondsToSelector:@selector(currentEventChannelMap)] ||
        ![manager respondsToSelector:@selector(allInterceptor)])
        return nil;
    for (NSString *type in GIOUniMPEvents()) {
        GrowingEventChannel *channel = [manager gioUniMPJSONChannelForEvent:type];
        if (channel.persistenceType != GrowingEventPersistenceTypeJSON)
            return nil;
        GrowingEventDatabase *database = channel.db;
        if (![database respondsToSelector:@selector(db)] || !database.db)
            return nil;
    }
    return @{
        @"accountId" : c.accountId,
        @"dataSourceId" : c.dataSourceId,
        @"idMapping" : @(c.idMappingEnabled),
        @"nativeSdkVersion" : GrowingTrackerVersionName
    };
}

BOOL GIOUniMPCollecting(void) {
    return GrowingConfigurationManager.sharedInstance.trackConfiguration.dataCollectionEnabled;
}

BOOL GIOUniMPIdentify(NSString *userId, NSString *userKey) {
    GrowingSession *session = GrowingSession.currentSession;
    NSString *key =
        GrowingConfigurationManager.sharedInstance.trackConfiguration.idMappingEnabled && userKey.length
            ? userKey
            : nil;
    [session setLoginUserId:userId userKey:key];
    return session && (session.loginUserId == userId || [session.loginUserId isEqual:userId]) &&
           (session.loginUserKey == key || [session.loginUserKey isEqual:key]);
}

static GrowingBaseBuilder *builderFor(NSDictionary *e) {
    NSString *type = e[@"eventType"];
    if ([type isEqual:@"PAGE"]) {
        GrowingHybridPageBuilder *b = [GrowingHybridPageEvent builder];
        b.setPath(e[@"path"]);
        b.setQuery(e[@"query"]);
        b.setTitle(e[@"title"]);
        b.setReferralPage(e[@"referralPage"]);
        return b;
    }
    if ([type isEqual:@"CUSTOM"]) {
        GrowingHybridCustomBuilder *b = [GrowingHybridCustomEvent builder];
        b.setEventName(e[@"eventName"]);
        b.setPath(e[@"path"]);
        b.setQuery(e[@"query"]);
        return b;
    }
    if ([type isEqual:@"LOGIN_USER_ATTRIBUTES"])
        return [GrowingLoginUserAttributesEvent builder];
    GrowingHybridViewElementBuilder *b = [GrowingHybridViewElementEvent builder];
    b.setEventType(type);
    b.setPath(e[@"path"]);
    b.setQuery(e[@"query"]);
    b.setXpath(e[@"xpath"]);
    b.setTextValue(e[@"textValue"]);
    b.setIndex([e[@"index"] intValue]);
    b.setHyperlink(e[@"hyperlink"]);
    return b;
}

NSString *GIOUniMPEnqueue(NSString *appId, NSDictionary *e, NSNumber *pageTimestamp, GIOUniMPInsertGate gate) {
    GrowingEventManager *manager = GrowingEventManager.sharedInstance;
    NSString *type = e[@"eventType"];
    GrowingEventDatabase *queue = [manager gioUniMPJSONChannelForEvent:type].db;
    if (!queue.db)
        return @"host_not_ready";
    if ([GrowingEventFilter isFilterEvent:type])
        return @"unsupported_event";
    NSArray *observers = manager.allInterceptor.allObjects;
    GrowingBaseBuilder *b = builderFor(e);
    b.setDomain(appId);
    b.setScene(GrowingEventSceneUniApp);
    b.setAttributes(e[@"attributes"]);
    for (id<GrowingEventInterceptor> o in observers) {
        if ([o respondsToSelector:@selector(growingEventManagerEventTriggered:)])
            [o growingEventManagerEventTriggered:type];
    }
    if (!GIOUniMPCollecting())
        return @"collection_disabled";
    GrowingSession *session = GrowingSession.currentSession;
    if (!session.isSentVisitAfterRefreshSessionId)
        [session generateVisit];
    [b readPropertyInTrackThread];
    for (id<GrowingEventInterceptor> o in observers) {
        if ([o respondsToSelector:@selector(growingEventManagerEventWillBuild:)])
            [o growingEventManagerEventWillBuild:b];
    }
    // Host customEventWithPath can inject "/" even for a page-free guest event.
    if ([b isKindOfClass:GrowingHybridCustomBuilder.class])
        ((GrowingHybridCustomBuilder *)b).setPath(e[@"path"]);
    b.setTimestamp([e[@"timestamp"] longLongValue]);
    b.setDomain(appId);
    if (pageTimestamp) {
        NSMutableDictionary *extra = [b.extraParams mutableCopy] ?: [NSMutableDictionary dictionary];
        extra[@"pageShowTimestamp"] = pageTimestamp;
        b.setExtraParams(extra);
    }
    GrowingBaseEvent *event = [b build];
    if (!event.sessionId.length || !event.deviceId.length ||
        ([type isEqual:@"PAGE"] && !((GrowingHybridPageEvent *)event).orientation.length))
        return @"host_not_ready";
    for (id<GrowingEventInterceptor> o in observers) {
        if ([o respondsToSelector:@selector(growingEventManagerEventDidBuild:)])
            [o growingEventManagerEventDidBuild:event];
    }
    NSString *uuid = NSUUID.UUID.UUIDString;
    id<GrowingEventPersistenceProtocol> row = [queue persistenceEventWithEvent:event uuid:uuid];
    if (![row.data length] || ![row.eventUUID isEqual:uuid] || ![queue flush])
        return @"queue_full";
    GIOUniMPMutation insert = ^NSString *{
        if (!GIOUniMPCollecting())
            return @"collection_disabled";
        return [queue.db insertEvent:row] ? nil : @"native_result_unknown";
    };
    NSString *error = gate ? gate(insert) : insert();
    if (error)
        return error;
    for (id<GrowingEventInterceptor> o in observers) {
        @try {
            if ([o respondsToSelector:@selector(growingEventManagerEventDidWrite:)])
                [o growingEventManagerEventDidWrite:event];
        } @catch (NSException *observerError) {
            // Admission is already certain. A notification failure cannot undo a committed insert.
        }
    }
    return nil;
}
