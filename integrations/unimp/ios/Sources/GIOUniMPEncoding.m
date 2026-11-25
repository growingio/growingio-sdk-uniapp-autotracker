#import "GIOUniMPEncoding.h"
#import "Modules/DefaultServices/GrowingEventRequestProtobufAdapter.h"

BOOL GIOUniMPNeedsJSON(NSArray<id<GrowingEventPersistenceProtocol>> *events) {
    for (id<GrowingEventPersistenceProtocol> row in events) {
        // Historical Protobuf rows cannot carry this reserved field. Avoid
        // decoding unrelated rows on the native uploader's hot path.
        if ([row.data isKindOfClass:NSString.class] && [row.data containsString:@"\"pageShowTimestamp\""] &&
            [row.toJSONObject objectForKey:@"pageShowTimestamp"] != nil)
            return YES;
    }
    return NO;
}

@implementation GIOUniMPJSONRequest
- (NSArray<id<GrowingRequestAdapter>> *)adapters {
    NSMutableArray *result = [NSMutableArray array];
    for (id<GrowingRequestAdapter> adapter in [super adapters]) {
        if (![adapter isKindOfClass:GrowingEventRequestProtobufAdapter.class])
            [result addObject:adapter];
    }
    return result;
}
@end
