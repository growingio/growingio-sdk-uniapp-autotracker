#import "WXModuleProtocol.h"

@interface GrowingIOUniMPBridge : NSObject <WXModuleProtocol>
@property(nonatomic, weak) WXSDKInstance *weexInstance;
@end
