#import <UIKit/UIKit.h>
@class DCUniMPInstance;

NS_ASSUME_NONNULL_BEGIN
/// Call from the host main thread. One reservation per appId until revoked.
@interface GIOUniMPHost : NSObject
+ (void)configureWithPermissions:(NSDictionary<NSString *, NSNumber *> *)permissions;
+ (nullable NSString *)beginOpening:(NSString *)appId;
+ (BOOL)attachOpening:(NSString *)openingId
             instance:(DCUniMPInstance *)instance
           controller:(UIViewController *)controller;
/// Notify before hiding and on a successful show of an attached container.
+ (void)setOpening:(NSString *)openingId visible:(BOOL)visible;
+ (void)closeOpening:(NSString *)openingId;
+ (void)setIdentityWrite:(BOOL)allowed forAppId:(NSString *)appId;
+ (void)revokeAppId:(NSString *)appId;
@end
NS_ASSUME_NONNULL_END
