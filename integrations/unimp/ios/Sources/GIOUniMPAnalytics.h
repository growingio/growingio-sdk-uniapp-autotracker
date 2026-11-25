#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NSString * _Nullable (^GIOUniMPMutation)(void);
typedef NSString * _Nullable (^GIOUniMPInsertGate)(GIOUniMPMutation insert);

/// Call on GrowingDispatchManager's tracker thread.
FOUNDATION_EXPORT NSDictionary * _Nullable GIOUniMPConfiguration(void);
FOUNDATION_EXPORT BOOL GIOUniMPCollecting(void);
FOUNDATION_EXPORT NSString * _Nullable GIOUniMPEnqueue(NSString *appId, NSDictionary *event,
                                                      NSNumber * _Nullable pageTimestamp,
                                                      GIOUniMPInsertGate _Nullable gate);
FOUNDATION_EXPORT BOOL GIOUniMPIdentify(NSString * _Nullable userId, NSString * _Nullable userKey);

NS_ASSUME_NONNULL_END
