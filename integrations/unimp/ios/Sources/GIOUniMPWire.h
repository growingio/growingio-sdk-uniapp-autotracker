#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSArray<NSString *> *GIOUniMPEvents(void);
/// Returns a correlated v1 header, or a minimal header for malformed IDs.
FOUNDATION_EXPORT NSDictionary *GIOUniMPHeader(id request);
FOUNDATION_EXPORT NSDictionary *GIOUniMPSnapshot(id request, NSString **error);
FOUNDATION_EXPORT NSString *GIOUniMPValidate(id request);
FOUNDATION_EXPORT NSDictionary *GIOUniMPReply(NSDictionary *request, NSString *status, NSString *code,
                                              NSDictionary *gate);
