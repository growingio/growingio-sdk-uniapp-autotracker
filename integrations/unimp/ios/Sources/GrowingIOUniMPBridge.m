#import "GrowingIOUniMPBridge.h"
#import "GIOUniMPHost.h"
#import "GIOUniMPWire.h"
#import "GIOUniMPConnection.h"
#import "DCUniMPSDKEngine.h"
#import "WXSDKManager.h"
#import "GrowingTrackerCore/Thread/GrowingDispatchManager.h"
#import "GrowingAutotrackerCore/Public/GrowingAutotrackConfiguration.h"

// The host may use the manual tracker, where this public autotracker category is absent.
@interface UIView (GIOUniMPShellExclusion)
- (void)setGrowingViewIgnorePolicy:(GrowingIgnorePolicy)policy;
@end

// UniMP 5.24 keeps the app-service Weex root under its offscreen control page.
@protocol GIOUniMPControlPageOwner <NSObject>
- (UIView *)uniControlPage;
@end

@interface DCUniMPInstance (GIOUniMPControlPage)
- (id<GIOUniMPControlPageOwner>)unimp;
@end

static NSMutableDictionary<NSString *, NSNumber *> *permissions;
static NSMutableDictionary<NSString *, GIOUniMPOpening *> *openings;
static NSHashTable<UIViewController *> *attachedControllers;
static BOOL applicationActive;

@implementation GIOUniMPHost
+ (void)configureWithPermissions:(NSDictionary *)allowed {
    NSAssert(NSThread.isMainThread, @"Configure the UniMP host on the main thread");
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        [center addObserver:self
                   selector:@selector(applicationStateChanged:)
                       name:UIApplicationWillResignActiveNotification
                     object:nil];
        [center addObserver:self
                   selector:@selector(applicationStateChanged:)
                       name:UIApplicationDidBecomeActiveNotification
                     object:nil];
        if (@available(iOS 13.0, *)) {
            for (NSNotificationName name in @[ UISceneDidActivateNotification, UISceneWillDeactivateNotification,
                                               UISceneDidDisconnectNotification ]) {
                [center addObserver:self selector:@selector(sceneStateChanged:) name:name object:nil];
            }
        }
    });
    @synchronized(self) {
        applicationActive = UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
        permissions = [allowed mutableCopy];
        openings = [NSMutableDictionary dictionary];
        if (!attachedControllers)
            attachedControllers = [NSHashTable weakObjectsHashTable];
    }
}
+ (void)applicationStateChanged:(NSNotification *)notification {
    @synchronized(self) {
        applicationActive = [notification.name isEqual:UIApplicationDidBecomeActiveNotification];
    }
}
+ (void)sceneStateChanged:(NSNotification *)notification API_AVAILABLE(ios(13.0)) {
    @synchronized(self) {
        for (GIOUniMPOpening *o in openings.allValues) {
            if (o.windowScene == notification.object)
                o.sceneActive = [notification.name isEqual:UISceneDidActivateNotification];
        }
    }
}
+ (void)setOpening:(NSString *)openingId visible:(BOOL)visible {
    @synchronized(self) {
        if (openingId)
            openings[openingId].hostVisible = visible;
    }
}
+ (NSString *)beginOpening:(NSString *)appId {
    @synchronized(self) {
        if (!appId.length || !permissions[appId])
            return nil;
        for (GIOUniMPOpening *o in openings.allValues)
            if ([o.appId isEqual:appId])
                return nil;
        GIOUniMPOpening *o = [GIOUniMPOpening new];
        o.appId = appId;
        o.token = NSUUID.UUID.UUIDString;
        openings[o.token] = o;
        return o.token;
    }
}
+ (BOOL)attachOpening:(NSString *)openingId
             instance:(DCUniMPInstance *)instance
           controller:(UIViewController *)controller {
    if (!NSThread.isMainThread || !openingId || !controller || !instance)
        return NO;
    @synchronized(self) {
        GIOUniMPOpening *o = openings[openingId];
        if (!o || ![instance.appid isEqual:o.appId] ||
            ![[DCUniMPSDKEngine getActiveUniMPAppid] isEqual:o.appId] ||
            [DCUniMPSDKEngine getUniMPViewController] != controller)
            return NO;
        if (o.controller == controller && o.container == instance)
            return YES;
        if (o.controller || [attachedControllers containsObject:controller])
            return NO;
        UIView *shell = controller.view;
        if ([shell respondsToSelector:@selector(setGrowingViewIgnorePolicy:)]) {
            [shell setGrowingViewIgnorePolicy:GrowingIgnoreAll];
        }
        o.hostVisible = YES;
        o.container = instance;
        o.controller = controller;
        [attachedControllers addObject:controller];
        return YES;
    }
}
+ (void)closeOpening:(NSString *)openingId {
    @synchronized(self) {
        if (openingId)
            [openings removeObjectForKey:openingId];
    }
}
+ (void)setIdentityWrite:(BOOL)allowed forAppId:(NSString *)appId {
    @synchronized(self) {
        if (appId && permissions[appId])
            permissions[appId] = @(allowed);
    }
}
+ (void)revokeAppId:(NSString *)appId {
    @synchronized(self) {
        if (!appId)
            return;
        [permissions removeObjectForKey:appId];
        for (GIOUniMPOpening *o in openings.allValues)
            if ([o.appId isEqual:appId])
                [openings removeObjectForKey:o.token];
    }
}
@end

static BOOL rendererIsLive(WXSDKInstance *source) {
    return source.instanceId.length && source.state != WeexInstanceDestroy &&
           [WXSDKManager instanceForID:source.instanceId] == source;
}

// Main-thread only. The launch token alone never identifies the renderer.
static BOOL belongs(WXSDKInstance *source, GIOUniMPOpening *opening) {
    UIViewController *owner = opening.controller;
    if (!owner || !source)
        return NO;
    for (UIViewController *vc = source.viewController; vc; vc = vc.parentViewController) {
        if (vc == owner)
            return YES;
    }
    UIView *root = source.rootView;
    UIView *shell = owner.viewIfLoaded;
    if (shell && [root isDescendantOfView:shell])
        return YES;
    DCUniMPInstance *container = opening.container;
    if (![container respondsToSelector:@selector(unimp)])
        return NO;
    id<GIOUniMPControlPageOwner> app = [container unimp];
    if (![app respondsToSelector:@selector(uniControlPage)])
        return NO;
    UIView *controlPage = [app uniControlPage];
    return [controlPage isKindOfClass:UIView.class] && [root isDescendantOfView:controlPage];
}

@implementation GrowingIOUniMPBridge {
    NSString *_openingId;
}
WX_EXPORT_METHOD_SYNC(@selector(bindOpening:))
WX_EXPORT_METHOD(@selector(invoke:callback:))

- (NSDictionary *)bindOpening:(id)value {
    @synchronized(GIOUniMPHost.class) {
        if (value && value != NSNull.null) {
            if (![value isKindOfClass:NSString.class] || !openings[value] ||
                (_openingId && ![_openingId isEqual:value]))
                return @{@"bound" : @NO};
            _openingId = [value copy];
            return @{@"bound" : @YES};
        }
        // Resolve a missing launch argument from actual controller membership at invoke time.
        return @{
            @"bound" :
                @(self.weexInstance != nil && (_openingId ? openings[_openingId] != nil : openings.count > 0))
        };
    }
}
- (void)invoke:(id)input callback:(WXModuleKeepAliveCallback)callback {
    if (!callback)
        return;
    if (!NSThread.isMainThread) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self invoke:input callback:callback];
        });
        return;
    }
    // Weex decodes JS values to Foundation values. Snapshot before crossing threads.
    NSString *error = nil;
    NSDictionary *r = GIOUniMPSnapshot(input, &error);
    if (!r) {
        callback(GIOUniMPReply(input, @"rejected", error, nil), NO);
        return;
    }
    WXSDKInstance *source = self.weexInstance;
    GIOUniMPOpening *opening = nil;
    BOOL visible = NO;
    static NSUInteger pending;
    @synchronized(GIOUniMPHost.class) {
        NSArray *candidates =
            _openingId ? (openings[_openingId] ? @[ openings[_openingId] ] : @[]) : openings.allValues;
        for (GIOUniMPOpening *o in candidates) {
            if (belongs(source, o)) {
                if (opening) {
                    opening = nil;
                    break;
                }
                opening = o;
            }
        }
        if (opening) {
            _openingId = opening.token;
            UIWindow *window = opening.controller.viewIfLoaded.window;
            UIWindowScene *scene = nil;
            BOOL foreground = UIApplication.sharedApplication.applicationState == UIApplicationStateActive;
            if (@available(iOS 13.0, *)) {
                scene = window.windowScene;
                if (scene)
                    foreground = scene.activationState == UISceneActivationStateForegroundActive;
            }
            opening.windowScene = scene;
            opening.sceneActive = !scene || foreground;
            visible = foreground && window && [[DCUniMPSDKEngine getActiveUniMPAppid] isEqual:opening.appId];
        }
        if (opening && pending < 16)
            pending++;
        else
            error = opening ? @"queue_full"
                            : (_openingId && !openings[_openingId] ? @"source_closed" : @"host_not_ready");
    }
    if (error) {
        callback(GIOUniMPReply(r, @"rejected", error, nil), NO);
        return;
    }
    [GrowingDispatchManager dispatchInGrowingThread:^{
        NSDictionary *reply;
        @try {
            GIOUniMPOpening *current;
            NSNumber *permission;
            @synchronized(GIOUniMPHost.class) {
                BOOL sameRuntime = self.weexInstance == source && [opening.container.appid isEqual:opening.appId];
                current = openings[opening.token] == opening && sameRuntime ? opening : nil;
                permission = permissions[opening.appId];
            }
            BOOL (^stillVisible)(void) = ^BOOL {
                @synchronized(GIOUniMPHost.class) {
                    return visible && openings[opening.token] == opening && opening.hostVisible &&
                           opening.sceneActive && (opening.windowScene || applicationActive);
                }
            };
            reply = GIOUniMPExecute(current, source, r, stillVisible, permission, ^BOOL(WXSDKInstance *renderer) {
                return rendererIsLive(renderer);
            }, ^NSString *(BOOL needsIdentity, GIOUniMPMutation insert) {
                // Event construction can call host code. Only the final permission check and INSERT share the lifecycle lock.
                @synchronized(GIOUniMPHost.class) {
                    NSNumber *allowed = permissions[opening.appId];
                    if (!allowed)
                        return @"app_not_allowed";
                    if (openings[opening.token] != opening || self.weexInstance != source ||
                        ![opening.container.appid isEqual:opening.appId] || !rendererIsLive(source))
                        return @"source_closed";
                    if (needsIdentity && !allowed.boolValue)
                        return @"identity_not_allowed";
                    if (!GIOUniMPCollecting())
                        return @"collection_disabled";
                    return insert ? insert() : nil;
                }
            });
        } @catch (NSException *exception) {
            reply = [r[@"method"] isEqual:@"hello"]
                        ? GIOUniMPReply(r, @"rejected", @"host_not_ready", nil)
                        : GIOUniMPReply(r, @"unknown", @"native_result_unknown", nil);
        } @finally {
            @synchronized(GIOUniMPHost.class) {
                pending--;
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            callback(reply, NO);
        });
    }];
}
@end
