#import "GIOUniMPAnalytics.h"
@class WXSDKInstance, DCUniMPInstance, UIViewController, UIWindowScene;

NS_ASSUME_NONNULL_BEGIN

typedef NSString * _Nullable (^GIOUniMPAdmission)(BOOL needsIdentity, GIOUniMPMutation _Nullable insert);

@interface GIOUniMPOpening : NSObject
@property(nonatomic, copy) NSString *appId;
@property(nonatomic, copy) NSString *token;
@property(nonatomic, weak, nullable) DCUniMPInstance *container;
@property(nonatomic, weak, nullable) UIViewController *controller;
@property(nonatomic, weak, nullable) UIWindowScene *windowScene;
@property(nonatomic, weak, nullable) WXSDKInstance *renderer;
@property(nonatomic, copy, nullable) NSString *instanceId;
@property(nonatomic, copy, nullable) NSString *connection;
@property(atomic) BOOL hostVisible;
@property(nonatomic) BOOL sceneActive;
@property(nonatomic) long long generation;
@property(nonatomic) long long highestRequest;
@property(nonatomic, copy, nullable) NSString *pageId;
@property(nonatomic, copy, nullable) NSDictionary *page;
@end

FOUNDATION_EXPORT NSDictionary *GIOUniMPExecute(GIOUniMPOpening * _Nullable opening,
                                                WXSDKInstance * _Nullable source, NSDictionary *request,
                                                BOOL (^visible)(void), NSNumber * _Nullable permission,
                                                BOOL (^live)(WXSDKInstance * _Nullable), GIOUniMPAdmission admit);

NS_ASSUME_NONNULL_END
