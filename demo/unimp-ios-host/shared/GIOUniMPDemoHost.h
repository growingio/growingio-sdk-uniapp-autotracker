#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^GIOUniMPDemoReply)(NSDictionary *reply);

@interface GIOUniMPDemoHost : NSObject

+ (instancetype)sharedHost;
- (void)control:(NSString *)operation options:(NSDictionary *)options reply:(GIOUniMPDemoReply)reply;

@end

NS_ASSUME_NONNULL_END
