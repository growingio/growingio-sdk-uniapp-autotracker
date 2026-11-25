#import "GrowingTrackerCore/Network/Request/GrowingEventRequest.h"
#import "GrowingTrackerCore/Public/GrowingEventPersistenceProtocol.h"

FOUNDATION_EXPORT BOOL GIOUniMPNeedsJSON(NSArray<id<GrowingEventPersistenceProtocol>> *events);
@interface GIOUniMPJSONRequest : GrowingEventRequest
@end
