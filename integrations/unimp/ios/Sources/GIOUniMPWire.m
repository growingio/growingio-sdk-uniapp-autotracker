#import "GIOUniMPWire.h"
#import <math.h>

NSArray<NSString *> *GIOUniMPEvents(void) {
    return @[ @"PAGE", @"CUSTOM", @"VIEW_CLICK", @"VIEW_CHANGE", @"LOGIN_USER_ATTRIBUTES" ];
}

static BOOL text(id v) { return [v isKindOfClass:NSString.class]; }
static BOOL nonempty(id v) { return text(v) && [v length] > 0; }
static BOOL dict(id v) { return [v isKindOfClass:NSDictionary.class]; }
static BOOL boolean(id v) { return v && CFGetTypeID((__bridge CFTypeRef)v) == CFBooleanGetTypeID(); }
static BOOL integer(id v, double low, double high) {
    if (![v isKindOfClass:NSNumber.class] || boolean(v))
        return NO;
    double n = [v doubleValue];
    return n >= low && n <= high && floor(n) == n;
}
static BOOL token(id v) {
    return nonempty(v) && [v length] <= 128 && [v canBeConvertedToEncoding:NSASCIIStringEncoding];
}
static BOOL keys(NSDictionary *d, NSString *allowed) {
    if (!dict(d))
        return NO;
    NSArray *names = [allowed componentsSeparatedByString:@" "];
    for (id key in d)
        if (![names containsObject:key])
            return NO;
    return YES;
}
static NSUInteger scalars(NSString *s) {
    return [s lengthOfBytesUsingEncoding:NSUTF32LittleEndianStringEncoding] / 4;
}
static BOOL attributes(id v) {
    if (!dict(v))
        return NO;
    for (id k in v)
        if (!text(k) || scalars(k) > 100 || !text(v[k]) || scalars(v[k]) > 1000)
            return NO;
    return YES;
}
NSDictionary *GIOUniMPHeader(id r) {
    if (!dict(r) || !integer(r[@"requestId"], 1, 9007199254740991.) ||
        !integer(r[@"generation"], 1, 9007199254740991.) || !token(r[@"instanceId"]))
        return @{@"version" : @1};
    BOOL hello = [r[@"method"] isEqual:@"hello"];
    if (!hello && !token(r[@"connectionId"]))
        return @{@"version" : @1};
    NSMutableDictionary *header = [@{
        @"version" : @1,
        @"requestId" : r[@"requestId"],
        @"instanceId" : r[@"instanceId"],
        @"generation" : r[@"generation"]
    } mutableCopy];
    if (!hello)
        header[@"connectionId"] = r[@"connectionId"];
    return header;
}

NSDictionary *GIOUniMPReply(NSDictionary *r, NSString *status, NSString *code, NSDictionary *gate) {
    NSMutableDictionary *reply = [GIOUniMPHeader(r) mutableCopy];
    reply[@"status"] = status;
    reply[@"code"] = code;
    reply[@"host"] = gate;
    return reply;
}

static NSString *eventError(NSDictionary *p) {
    NSDictionary *e = p[@"event"];
    NSString *view = p[@"pageViewId"];
    if (!keys(p, @"event pageViewId") || !dict(e) || (view && !token(view)) ||
        !integer(e[@"timestamp"], 0, 9007199254740991.))
        return @"invalid_payload";
    NSString *type = e[@"eventType"];
    if (![GIOUniMPEvents() containsObject:type])
        return @"unsupported_event";
    for (NSString *field in
         @[ @"path", @"query", @"title", @"referralPage", @"xpath", @"textValue", @"hyperlink" ]) {
        if (e[field] && !text(e[field]))
            return @"invalid_payload";
    }
    if (e[@"attributes"] && !attributes(e[@"attributes"]))
        return @"invalid_payload";
    BOOL valid;
    if ([type isEqual:@"PAGE"]) {
        valid = view && nonempty(e[@"path"]) && keys(e, @"eventType timestamp path query title referralPage");
    } else if ([type isEqual:@"CUSTOM"]) {
        NSString *name = e[@"eventName"];
        valid =
            keys(e, @"eventType timestamp eventName path query attributes") &&
            (view ? nonempty(e[@"path"]) : !e[@"path"] && !e[@"query"]) && nonempty(name) &&
            name.length <= 100 &&
            [name rangeOfString:@"\\A[A-Za-z_][A-Za-z0-9_]*\\z" options:NSRegularExpressionSearch].location !=
                NSNotFound;
    } else if ([type isEqual:@"LOGIN_USER_ATTRIBUTES"]) {
        valid = !view && keys(e, @"eventType timestamp attributes") && [e[@"attributes"] count] > 0;
    } else {
        valid = view && nonempty(e[@"path"]) && nonempty(e[@"xpath"]) &&
                keys(e, [type isEqual:@"VIEW_CLICK"]
                            ? @"eventType timestamp path query xpath textValue index hyperlink"
                            : @"eventType timestamp path query xpath textValue") &&
                [e[@"textValue"] length] <= 100 && [e[@"hyperlink"] length] <= 100 &&
                (!e[@"index"] || integer(e[@"index"], 1, 2147483646));
    }
    return valid ? nil : @"invalid_payload";
}

NSString *GIOUniMPValidate(id r) {
    if (GIOUniMPHeader(r).count < 4)
        return @"invalid_payload";
    if (!integer(r[@"version"], 1, 1))
        return [r[@"version"] isKindOfClass:NSNumber.class] && !boolean(r[@"version"]) ? @"unsupported_version"
                                                                                       : @"invalid_payload";
    NSString *method = r[@"method"];
    BOOL hello = [method isEqual:@"hello"];
    if (!keys(r, hello ? @"version requestId instanceId generation method payload"
                       : @"version requestId instanceId generation method connectionId payload"))
        return @"invalid_payload";
    NSDictionary *p = r[@"payload"];
    if (!dict(p))
        return @"invalid_payload";
    if (hello) {
        return keys(p, @"appId accountId dataSourceId idMapping sdkVersion") && nonempty(p[@"appId"]) &&
                       scalars(p[@"appId"]) <= 256 && nonempty(p[@"accountId"]) &&
                       nonempty(p[@"dataSourceId"]) && boolean(p[@"idMapping"]) && nonempty(p[@"sdkVersion"]) &&
                       scalars(p[@"sdkVersion"]) <= 64
                   ? nil
                   : @"invalid_payload";
    }
    if ([method isEqual:@"dispatchEvent"])
        return eventError(p);
    if ([method isEqual:@"clearUserId"])
        return p.count ? @"invalid_payload" : nil;
    if ([method isEqual:@"setUserId"]) {
        return keys(p, @"userId userKey") && nonempty(p[@"userId"]) && [p[@"userId"] length] <= 1000 &&
                       (!p[@"userKey"] || (text(p[@"userKey"]) && [p[@"userKey"] length] <= 1000))
                   ? nil
                   : @"invalid_payload";
    }
    return @"invalid_payload";
}

// Count a lower bound before allocating encoded bytes. Validation above bounds
// nesting to envelope, payload, event and attributes. Escapes and separators are
// counted by the final serializer, which also creates an immutable queue snapshot.
static BOOL fitsBudget(id value, NSUInteger *remaining) {
    NSUInteger size = 1;
    if (text(value))
        size = [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] + 2;
    if (size > *remaining)
        return NO;
    *remaining -= size;
    if (dict(value)) {
        for (NSString *key in value) {
            if (!fitsBudget(key, remaining) || !fitsBudget(value[key], remaining))
                return NO;
        }
    }
    return YES;
}

NSDictionary *GIOUniMPSnapshot(id request, NSString **error) {
    *error = GIOUniMPValidate(request);
    if (*error)
        return nil;
    const NSUInteger limit = 256 * 1024;
    NSUInteger remaining = limit;
    if (!fitsBudget(request, &remaining)) {
        *error = @"payload_too_large";
        return nil;
    }
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:request
                                                      options:NSJSONWritingWithoutEscapingSlashes
                                                        error:NULL];
    if (encoded.length > limit) {
        *error = @"payload_too_large";
        return nil;
    }
    NSDictionary *result =
        encoded ? [NSJSONSerialization JSONObjectWithData:encoded options:0 error:NULL] : nil;
    if (!result)
        *error = @"invalid_payload";
    return result;
}
