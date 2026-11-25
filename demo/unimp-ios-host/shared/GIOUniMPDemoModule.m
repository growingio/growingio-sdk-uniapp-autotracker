#import "GIOUniMPDemoHost.h"
#import "WXModuleProtocol.h"
#import "WXSDKInstance.h"
#import "WXSDKManager.h"

@interface GIOUniMPDemoModule : NSObject <WXModuleProtocol>
@property (nonatomic, weak) WXSDKInstance *weexInstance;
@end

@implementation GIOUniMPDemoModule

WX_EXPORT_METHOD(@selector(control:options:callback:))

static BOOL IsPackagedHost(WXSDKInstance *source) {
    if (!source.instanceId.length || source.state == WeexInstanceDestroy ||
        [WXSDKManager instanceForID:source.instanceId] != source || !source.scriptURL.isFileURL) return NO;

    NSString *bundleRoot = [NSBundle.mainBundle.bundlePath stringByResolvingSymlinksInPath];
    NSString *scriptPath = [source.scriptURL.path stringByResolvingSymlinksInPath];
    NSArray *hostRoots = @[@"Pandora/apps/__UNI__B16E180/www", @"apps/__UNI__B16E180/www"];
    for (NSString *relativePath in hostRoots) {
        NSString *hostRoot = [bundleRoot stringByAppendingPathComponent:relativePath];
        if ([scriptPath hasPrefix:[hostRoot stringByAppendingString:@"/"]]) return YES;
    }
    return NO;
}

- (void)control:(NSString *)operation options:(NSDictionary *)options callback:(WXModuleKeepAliveCallback)callback {
    if (!callback) return;
    dispatch_block_t invoke = ^{
        if (!IsPackagedHost(self.weexInstance)) {
            NSLog(@"[GIO-UNIMP-DEMO] ios cloud-host-origin-rejected");
            callback(@{@"code": @"host-origin-rejected"}, NO);
            return;
        }
        if (![operation isKindOfClass:NSString.class] || ![options isKindOfClass:NSDictionary.class]) {
            callback(@{@"code": @"invalid-operation"}, NO);
            return;
        }
        [[GIOUniMPDemoHost sharedHost] control:operation options:options reply:^(NSDictionary *reply) {
            callback(reply, NO);
        }];
    };
    if (NSThread.isMainThread) {
        invoke();
    } else {
        dispatch_async(dispatch_get_main_queue(), invoke);
    }
}

@end
