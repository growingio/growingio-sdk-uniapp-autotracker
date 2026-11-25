#!/bin/sh
set -eu
ios=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
repo=$(CDPATH='' cd -- "$ios/../../.." && pwd)
gio=${GIO_IOS_SDK:-"$repo/../growingio-sdk-ios-autotracker"}
dc=${DC_UNIMP_HEADERS:-"$repo/test-results/unimp-m0/vendor/UniMPSDK_iOS@5.24/UniMPSDK/Core/Headers"}
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
xcrun --sdk macosx clang -fobjc-arc -fmodules -fmodules-cache-path="$build/modules" -framework Foundation \
    -I "$ios/Sources" "$ios/Tests/Contract.m" "$ios/Sources/GIOUniMPWire.m" "$ios/Sources/GIOUniMPConnection.m" -o "$build/contract"
"$build/contract"
for source in "$ios"/Sources/*.m; do
    xcrun --sdk iphoneos clang -arch arm64 -miphoneos-version-min=13.0 -fobjc-arc -fmodules \
        -fmodules-cache-path="$build/modules" -I "$gio" -I "$gio/GrowingTrackerCore/Public" \
        -isystem "$dc" -isystem "$dc/weexHeader" -c "$source" -o "$build/$(basename "$source" .m).o"
done
echo 'Compiled all bridge sources for arm64 iPhoneOS'
