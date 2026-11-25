#import "GIOUniMPDemoHost.h"
#import "DCUniMP.h"
#import "GIOUniMPHost.h"
#import "GrowingTracker/GrowingTracker.h"
#import "GrowingTrackerCore/Manager/GrowingSession.h"
#import "GrowingTrackerCore/Thread/GrowingDispatchManager.h"

static NSString *const GuestAppID = @"__UNI__834057E";
static NSString *const GuestResource = @"gio-unimp-mobile";
static NSString *const LogPrefix = @"[GIO-UNIMP-DEMO] ios";
static NSString *const HostFixture = @"fixture-host";

@interface GIOUniMPDemoHost () <DCUniMPSDKEngineDelegate>
@property (nonatomic) BOOL ready;
@property (nonatomic) BOOL collecting;
@property (nonatomic) BOOL identityWrite;
@property (nonatomic) BOOL closing;
@property (nonatomic) BOOL closeRequested;
@property (nonatomic) BOOL changingVisibility;
@property (nonatomic) BOOL hidden;
@property (nonatomic, copy) NSString *openingID;
@property (nonatomic, strong) DCUniMPInstance *instance;
@end

@implementation GIOUniMPDemoHost

+ (instancetype)sharedHost {
    static GIOUniMPDemoHost *host;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        host = [self new];
        host.collecting = YES;
    });
    return host;
}

- (void)reply:(GIOUniMPDemoReply)reply code:(NSString *)code fields:(NSDictionary *)fields {
    NSMutableDictionary *result = [@{
        @"code": code, @"ready": @(self.ready), @"collect": @(self.collecting),
        @"identityWrite": @(self.identityWrite), @"guestOpen": @(self.openingID != nil),
        @"guestHidden": @(self.hidden)
    } mutableCopy];
    [result addEntriesFromDictionary:fields ?: @{}];
    NSLog(@"%@ %@", LogPrefix, code);
    reply(result);
}

- (void)start:(GIOUniMPDemoReply)reply {
    if (!self.ready) {
        GrowingTrackConfiguration *configuration =
            [GrowingTrackConfiguration configurationWithProjectId:@"gio-unimp-android"];
        configuration.dataSourceId = @"unimp-android";
        configuration.dataCollectionServerHost =
            [NSBundle.mainBundle objectForInfoDictionaryKey:@"GIOUniMPDemoCollector"] ?: @"http://127.0.0.1:18799";
        configuration.idMappingEnabled = YES;
        configuration.dataCollectionEnabled = self.collecting;
        configuration.dataUploadInterval = 1;
        configuration.debugEnabled = NO;
        configuration.useProtobuf = NO;
        configuration.compressEnabled = NO;
        configuration.encryptEnabled = NO;
        [GrowingTracker startWithConfiguration:configuration launchOptions:@{}];
        self.ready = [GrowingTracker isInitializedSuccessfully];
        if (self.ready) {
            [GIOUniMPHost configureWithPermissions:@{GuestAppID: @(self.identityWrite)}];
            [DCUniMPSDKEngine setDelegate:self];
        }
    }
    [self reply:reply code:(self.ready ? @"ready" : @"host-init-failed") fields:nil];
}

- (void)install:(GIOUniMPDemoReply)reply {
    if (self.openingID) {
        [self reply:reply code:@"open-busy" fields:nil];
        return;
    }
    NSString *resource = [NSBundle.mainBundle pathForResource:GuestResource ofType:@"wgt"];
    NSError *error = nil;
    BOOL installed = resource && [DCUniMPSDKEngine installUniMPResourceWithAppid:GuestAppID
                                                            resourceFilePath:resource password:nil error:&error];
    NSDictionary *version = installed ? [DCUniMPSDKEngine getUniMPVersionInfoWithAppid:GuestAppID] : nil;
    if (error) NSLog(@"%@ install-error=%ld", LogPrefix, (long) error.code);
    [self reply:reply code:(installed ? @"installed" : @"install-failed") fields:(version ? @{@"version": version} : nil)];
}

- (void)releaseOpening {
    [GIOUniMPHost closeOpening:self.openingID];
    self.openingID = nil;
    self.instance = nil;
    self.closing = NO;
    self.closeRequested = NO;
    self.changingVisibility = NO;
    self.hidden = NO;
}

- (void)openWithFollowUp:(NSString *)followUp reply:(GIOUniMPDemoReply)reply {
    if (self.openingID) {
        [self reply:reply code:@"open-busy" fields:nil];
        return;
    }
    if (![DCUniMPSDKEngine isExistsUniMP:GuestAppID]) {
        [self reply:reply code:@"install-required" fields:nil];
        return;
    }
    NSString *openingID = [GIOUniMPHost beginOpening:GuestAppID];
    if (!openingID) {
        [self reply:reply code:@"open-busy" fields:nil];
        return;
    }
    self.openingID = openingID;
    DCUniMPConfiguration *configuration = [DCUniMPConfiguration new];
    configuration.openMode = DCUniMPOpenModePresent;
    configuration.enableBackground = YES;
    configuration.enableGestureClose = NO;
    configuration.extraData = @{@"growingioUniMP": @{@"openingId": openingID}};
    [DCUniMPSDKEngine openUniMP:GuestAppID configuration:configuration
                     completed:^(DCUniMPInstance *instance, NSError *error) {
        if (![self.openingID isEqualToString:openingID]) {
            [self reply:reply code:@"opening-ended" fields:nil];
            return;
        }
        self.instance = instance;
        UIViewController *controller = [[DCUniMPSDKEngine getActiveUniMPAppid] isEqualToString:GuestAppID]
            ? [DCUniMPSDKEngine getUniMPViewController] : nil;
        if (error || !instance || !controller ||
            ![GIOUniMPHost attachOpening:openingID instance:instance controller:controller]) {
            if (instance) {
                [self close:^(NSDictionary *result) {}];
            } else {
                [self releaseOpening];
            }
            [self reply:reply code:@"open-failed" fields:nil];
            return;
        }
        [self reply:reply code:@"opened" fields:nil];
        if (followUp) {
            NSTimeInterval delay = [followUp isEqualToString:@"hide"] ? 8 : 15;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{
                if ([self.openingID isEqualToString:openingID]) {
                    [self control:followUp options:@{} reply:^(NSDictionary *result) {}];
                }
            });
        }
    }];
}

- (void)close:(GIOUniMPDemoReply)reply {
    if (!self.instance) {
        [self reply:reply code:@"no-opening" fields:nil];
        return;
    }
    if (self.closeRequested) {
        [self reply:reply code:@"close-pending" fields:nil];
        return;
    }
    NSString *openingID = self.openingID;
    self.closing = YES;
    self.closeRequested = YES;
    [GIOUniMPHost closeOpening:openingID];
    [self.instance closeWithCompletion:^(BOOL success, NSError *error) {
        // Wait for the framework's app-close delegate before allowing a new open.
        NSString *code = success ? @"close-requested" : @"close-failed";
        if (![self.openingID isEqualToString:openingID]) {
            code = @"closed";
        } else if (!success) {
            self.closeRequested = NO; // Keep execution revoked while allowing the host to retry.
        }
        [self reply:reply code:code fields:nil];
    }];
}

- (void)setGuestHidden:(BOOL)hide reply:(GIOUniMPDemoReply)reply {
    if (!self.instance || self.closing || self.changingVisibility || self.hidden == hide) {
        [self reply:reply code:@"visibility-unavailable" fields:nil];
        return;
    }
    self.changingVisibility = YES;
    NSString *openingID = self.openingID;
    DCUniMPResultBlock completion = ^(BOOL success, NSError *error) {
        if (![self.openingID isEqualToString:openingID] || self.closing) {
            [self reply:reply code:@"opening-ended" fields:nil];
            return;
        }
        self.changingVisibility = NO;
        if (success) self.hidden = hide;
        if (!self.hidden) [GIOUniMPHost setOpening:openingID visible:YES];
        [self reply:reply code:(success ? (hide ? @"hidden" : @"shown") : @"visibility-failed") fields:nil];
    };
    if (hide) {
        [GIOUniMPHost setOpening:openingID visible:NO];
        [self.instance hideWithCompletion:completion];
    } else {
        [self.instance showWithCompletion:completion];
    }
}

- (void)hookCapsuleCloseButtonClicked:(NSString *)appid {
    if ([appid isEqualToString:GuestAppID]) [self close:^(NSDictionary *result) {}];
}

- (void)uniMPOnClose:(NSString *)appid {
    if ([appid isEqualToString:GuestAppID] && self.openingID) {
        [self releaseOpening];
        NSLog(@"%@ closed", LogPrefix);
    }
}

- (void)status:(GIOUniMPDemoReply)reply {
    [GrowingDispatchManager dispatchInGrowingThread:^{
        GrowingSession *session = [GrowingSession currentSession];
        NSString *identity = @{
            @"fixture-host": @"host", @"unimp-user-a": @"A", @"unimp-user-b": @"B"
        }[session.loginUserId ?: @""] ?: (session.loginUserId.length ? @"other" : @"anonymous");
        NSString *identityKey = @{
            @"fixture-key": @"host", @"unimp-user-key-a": @"A", @"unimp-user-key-b": @"B"
        }[session.loginUserKey ?: @""] ?: (session.loginUserKey.length ? @"other" : @"none");
        NSDictionary *fields = @{
            @"identity": identity, @"identityKey": identityKey,
            @"sessionReady": @(session.sessionId.length > 0),
            @"deviceReady": @([[GrowingTracker sharedInstance] getDeviceId].length > 0)
        };
        dispatch_async(dispatch_get_main_queue(), ^{
            [self reply:reply code:@"status" fields:fields];
        });
    }];
}

- (void)control:(NSString *)operation options:(NSDictionary *)options reply:(GIOUniMPDemoReply)reply {
    NSAssert(NSThread.isMainThread, @"Host UI controls require the main thread");
    if ([operation isEqualToString:@"init"]) {
        [self start:reply];
        return;
    }
    if (!self.ready) {
        [self reply:reply code:@"host-not-ready" fields:nil];
        return;
    }
    GrowingTracker *tracker = [GrowingTracker sharedInstance];
    NSNumber *enabled = [options[@"enabled"] isKindOfClass:NSNumber.class] ? options[@"enabled"] : nil;
    if ([operation isEqualToString:@"install"]) {
        [self install:reply];
    } else if ([operation isEqualToString:@"open"]) {
        [self openWithFollowUp:nil reply:reply];
    } else if ([operation isEqualToString:@"open-hide"]) {
        [self openWithFollowUp:@"hide" reply:reply];
    } else if ([operation isEqualToString:@"open-close"]) {
        [self openWithFollowUp:@"close" reply:reply];
    } else if ([operation isEqualToString:@"close"]) {
        [self close:reply];
    } else if ([operation isEqualToString:@"show"] || [operation isEqualToString:@"hide"]) {
        [self setGuestHidden:[operation isEqualToString:@"hide"] reply:reply];
    } else if ([operation isEqualToString:@"status"]) {
        [self status:reply];
    } else if ([operation isEqualToString:@"collect"] && enabled) {
        [tracker setDataCollectionEnabled:enabled.boolValue];
        self.collecting = enabled.boolValue;
        [self reply:reply code:@"collect-changed" fields:nil];
    } else if ([operation isEqualToString:@"identity"] && enabled) {
        [GIOUniMPHost setIdentityWrite:enabled.boolValue forAppId:GuestAppID];
        self.identityWrite = enabled.boolValue;
        [self reply:reply code:@"permission-changed" fields:nil];
    } else if ([operation isEqualToString:@"host-login"] && enabled) {
        if (enabled.boolValue) {
            [tracker setLoginUserId:HostFixture userKey:@"fixture-key"];
        } else {
            [tracker cleanLoginUserId];
        }
        [self status:reply];
    } else if ([operation isEqualToString:@"track"]) {
        NSString *fixture = [NSBundle.mainBundle objectForInfoDictionaryKey:@"GIOUniMPDemoFixture"] ?: @"native";
        [tracker trackCustomEvent:@"uni_mp_host_control" withAttributes:@{@"fixture": fixture}];
        [self reply:reply code:@"submitted" fields:nil];
    } else if ([operation isEqualToString:@"flush"]) {
        [tracker flushEvents];
        [self reply:reply code:@"flush-requested" fields:nil];
    } else {
        [self reply:reply code:@"invalid-operation" fields:nil];
    }
}

@end
