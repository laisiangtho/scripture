#!/usr/bin/env bash
# Pictures of the app running in Apple's simulators: the real status bar,
# safe areas and, on an iPhone Duo, the fold. Run on a Mac with Xcode, after
# the app has been built for the simulator (the Simulator workflow).
#
#   scripts/sim/shots.sh <the built .app> <folder for the pictures> [scene ...]
#
# For each device: a new simulator, the app installed, its translations got
# once (the `setup` scene), then each scene launched afresh and pictured.
# The scenes are scripts/sim/scene.js, run in the page by the app itself.
set -euo pipefail

APP=${1:?the built .app}
OUT=${2:?a folder for the pictures}
shift 2
SCENES=("$@")
[ ${#SCENES[@]} -gt 0 ] || SCENES=(read alongside library)
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
mkdir -p "$OUT"

BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")
RUNTIME=$(xcrun simctl list runtimes | grep -E '^iOS ' | grep -v unavailable | tail -n 1 | sed -E 's/.* - (com\.apple\.CoreSimulator\.SimRuntime\.[^ ]+).*/\1/')
[ -n "$RUNTIME" ] || { echo "no iOS simulator runtime on this Mac" >&2; exit 1; }
echo "app $BUNDLE · runtime $RUNTIME"

# The newest device type whose name matches.
device_type() {
  xcrun simctl list devicetypes | grep -E "$1" | tail -n 1 | sed -E 's/.*\((com\.apple\.CoreSimulator\.SimDeviceType\.[^)]+)\).*/\1/'
}

# launch <udid> <scene> <seconds>: the app started on that scene and left to reach it.
launch() {
  local udid=$1 scene=$2 wait=$3 file="$WORK/$2.js"
  { printf 'window.__LAI_SCENE__ = %s;\n' "\"$scene\""; cat "$HERE/scene.js"; } > "$file"
  xcrun simctl terminate "$udid" "$BUNDLE" 2>/dev/null || true
  SIMCTL_CHILD_LAI_SCENE="$file" xcrun simctl launch "$udid" "$BUNDLE" >/dev/null
  sleep "$wait"
}

# device <key> <name pattern> <setup seconds>
device() {
  local key=$1 pattern=$2 setup=$3 type udid
  type=$(device_type "$pattern")
  if [ -z "$type" ]; then echo "::warning::no simulator device matches $pattern; $key is skipped"; return 0; fi
  echo "== $key: $type"
  udid=$(xcrun simctl create "lai-$key" "$type" "$RUNTIME")
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl status_bar "$udid" override --time '9:41' --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 2>/dev/null || true
  xcrun simctl install "$udid" "$APP"
  mkdir -p "$OUT/$key"
  launch "$udid" start 20
  xcrun simctl io "$udid" screenshot "$OUT/$key/00-start.png" >/dev/null
  launch "$udid" setup "$setup"
  xcrun simctl io "$udid" screenshot "$OUT/$key/00-setup.png" >/dev/null
  local n=1 scene
  for scene in "${SCENES[@]}"; do
    launch "$udid" "$scene" 30
    xcrun simctl io "$udid" screenshot "$OUT/$key/$(printf '%02d' $n)-$scene.png" >/dev/null
    n=$((n + 1))
  done
  xcrun simctl shutdown "$udid" || true
  xcrun simctl delete "$udid" || true
}

device iphone 'iPhone [0-9]+ Pro Max' 150
device ipad 'iPad Pro 13' 150
device duo 'Duo' 150
ls -R "$OUT"
