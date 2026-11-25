#!/bin/bash
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo "Usage: $0 CLOUD_PROJECT OUTPUT_DIRECTORY [HBuilderX.app]" >&2
  exit 2
fi

cloud=$(cd "$1" && pwd -P)
output_parent=$(cd "$(dirname "$2")" && pwd -P)
output="$output_parent/$(basename "$2")"
plugins="${3:-/Applications/HBuilderX.app}/Contents/HBuilderX/plugins"
cli="$plugins/uniapp-cli-vite/node_modules"
node="$plugins/node/node"

[[ ! -e "$output" ]] || { echo "Use a fresh output directory." >&2; exit 2; }
[[ -f "$cloud/manifest.json" ]] || { echo "Use the staged iOS cloud project." >&2; exit 2; }
[[ -x "$node" && -f "$cli/@dcloudio/vite-plugin-uni/package.json" ]] ||
  { echo "Install the HBuilderX App compiler first." >&2; exit 2; }

work=$(mktemp -d /private/tmp/gio-unimp-ios-cloud.XXXXXX)
trap 'rm -rf -- "$work"' EXIT
cp "$cloud"/{App.vue,index.html,main.js,manifest.json,pages.json} "$work/"
cp -R "$cloud/pages" "$work/pages"
ln -s "$cli" "$work/node_modules"
version=$("$node" -p "require(process.argv[1]).version" "$cli/@dcloudio/uni-app-plus/package.json")
printf '{"private":true,"dependencies":{"@dcloudio/uni-app-plus":"%s"}}\n' "$version" > "$work/package.json"
cat > "$work/vite.config.mjs" <<'CONF'
import uni from '@dcloudio/vite-plugin-uni'
export default { plugins: [(uni.default ?? uni)()] }
CONF

cd "$work"
UNI_INPUT_DIR="$work" UNI_OUTPUT_DIR="$output" \
  "$node" "$cli/@dcloudio/vite-plugin-uni/bin/uni.js" build -p app
