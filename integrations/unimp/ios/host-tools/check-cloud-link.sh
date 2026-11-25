#!/bin/bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: $0 CLOUD_PROJECT [HBuilderX.app]" >&2
  exit 2
fi

cloud=$(cd "$1" && pwd -P)
ipa="${2:-/Applications/HBuilderX.app}/Contents/HBuilderX/plugins/launcher/base/iPhone_base.ipa"
library="$cloud/nativeplugins/GrowingIOUniMPBridge/ios/libGIOUniMPiOSDemo.a"
[[ -f "$ipa" && -f "$library" ]] ||
  { echo "Use the staged plugin and an HBuilderX installation with the traditional iOS base." >&2; exit 2; }

work=$(mktemp -d /private/tmp/gio-unimp-ios-cloud-link.XXXXXX)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/DCUniBase.framework"
unzip -p "$ipa" Payload/HBuilder.app/Frameworks/DCUniBase.framework/DCUniBase \
  > "$work/DCUniBase.framework/DCUniBase"
printf 'int main(void) { return 0; }\n' > "$work/main.c"

xcrun --sdk iphoneos clang -arch arm64 -miphoneos-version-min=15.0 \
  -isysroot "$(xcrun --sdk iphoneos --show-sdk-path)" \
  -F "$work" -framework DCUniBase -framework Foundation -framework UIKit -framework WebKit \
  -framework CoreTelephony -framework Security -framework SystemConfiguration -framework Network \
  -lsqlite3 -lc++ -lz "$work/main.c" -Xlinker -force_load -Xlinker "$library" -o "$work/probe"
printf 'Linked the %s plugin against the bundled HBuilderX iOS DCUniBase runtime.\n' \
  "$(xcrun lipo -archs "$work/probe")"
