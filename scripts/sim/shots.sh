#!/usr/bin/env bash
# Pictures of the app running in Apple's simulators: the real status bar,
# safe areas and, on an iPhone Duo, the fold. Run on a Mac with Xcode, after
# the app has been built for the simulator (the Simulator workflow).
#
#   scripts/sim/shots.sh <the built .app> <folder for the pictures> [scene ...]
#   ONLY='ipad duo' scripts/sim/shots.sh …     only those devices (iphone, ipad, duo)
#
# For each device: the newest simulator of that name the Mac has, erased, the
# app installed, its translations got once (the `setup` scene), then each
# scene launched afresh and pictured.
# The scenes are scripts/sim/scene.js, run in the page by the app itself.
set -euo pipefail

APP=${1:?the built .app}
OUT=${2:?a folder for the pictures}
shift 2
SCENES=("$@")
[ ${#SCENES[@]} -gt 0 ] || SCENES=(read alongside search listen library dark)
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
mkdir -p "$OUT"

BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist")
echo "app $BUNDLE"

# The simulator whose name matches, on the newest system it is there for.
device_id() {
  xcrun simctl list devices available -j | python3 -c '
import json, re, sys
pattern = re.compile(sys.argv[1])
found = []
for runtime, devices in json.load(sys.stdin)["devices"].items():
    version = tuple(int(n) for n in re.findall(r"\d+", runtime.split("SimRuntime.")[-1])[:2])
    for device in devices:
        if pattern.search(device["name"]):
            found.append((version, [int(n) for n in re.findall(r"\d+", device["name"])], device["udid"], device["name"], runtime))
if found:
    found.sort()
    print(found[-1][2], found[-1][3], found[-1][4].split(".")[-1], sep="\t")
' "$1"
}

# launch <udid> <scene> <seconds>: the app started on that scene and left to reach it.
launch() {
  local udid=$1 scene=$2 wait=$3 file="$WORK/$2.js"
  { printf 'window.__LAI_SCENE__ = %s;\n' "\"$scene\""; cat "$HERE/scene.js"; } > "$file"
  xcrun simctl terminate "$udid" "$BUNDLE" 2>/dev/null || true
  SIMCTL_CHILD_LAI_SCENE="$file" xcrun simctl launch "$udid" "$BUNDLE" >/dev/null
  sleep "$wait"
}

# picture <udid> <file>: the screen on show. DISPLAY is set for a device with
# more than one (`simctl io enumerate` numbers them).
picture() {
  local udid=$1 file=$2
  xcrun simctl io "$udid" screenshot ${DISPLAY:+--display=$DISPLAY} "$file" >/dev/null 2>&1 || echo "::warning::no picture for $file"
  # The picture is of the screen as it is built, not as it is held: turned to match.
  [ -z "${TURN:-}" ] || [ ! -f "$file" ] || sips -r "${TURN_PICTURE:-90}" "$file" >/dev/null 2>&1 || true
}

# scenes <udid> <folder>: each scene launched afresh and pictured there.
scenes() {
  local udid=$1 dir=$2 n=1 scene
  mkdir -p "$dir"
  for scene in "${SCENES[@]}"; do
    # Dark is the reading with the device set dark, pictured before it is set back.
    if [ "$scene" = dark ]; then xcrun simctl ui "$udid" appearance dark; launch "$udid" read 30
    else launch "$udid" "$scene" 30; fi
    picture "$udid" "$dir/$(printf '%02d' $n)-$scene.png"
    [ "$scene" != dark ] || xcrun simctl ui "$udid" appearance light
    n=$((n + 1))
  done
}

# scenes_turned <udid> <folder>: the probe and the reading, with the device on its side.
scenes_turned() {
  local keep=("${SCENES[@]}")
  SCENES=(probe read)
  TURN=side scenes "$1" "$2"
  SCENES=("${keep[@]}")
}

# device <key> <name pattern> <setup seconds>
device() {
  local key=$1 pattern=$2 setup=$3 found udid name
  found=$(device_id "$pattern")
  if [ -z "$found" ]; then echo "::warning::no simulator matches $pattern; $key is skipped"; return 0; fi
  udid=${found%%$'\t'*}
  name=$(cut -f2- <<< "$found" | tr '\t' ' ')
  echo "== $key: $name"
  xcrun simctl shutdown "$udid" 2>/dev/null || true
  xcrun simctl erase "$udid"
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl status_bar "$udid" override --time '9:41' --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 2>/dev/null || true
  xcrun simctl install "$udid" "$APP"
  # A folding phone starts closed: its outer screen is the first of its two.
  DISPLAY=
  [ "$key" != duo ] || DISPLAY=1
  mkdir -p "$OUT/$key"
  launch "$udid" start 20
  picture "$udid" "$OUT/$key/00-start.png"
  launch "$udid" setup "$setup"
  picture "$udid" "$OUT/$key/00-setup.png"
  scenes "$udid" "$OUT/$key"
  # A phone on its side, to try the helper that turns a simulator (turn.m).
  if [ "$key" = iphone ]; then
    if clang -fobjc-arc -framework Foundation -o "$WORK/turn" "$HERE/turn.m" && "$WORK/turn" -d "$udid" left; then
      sleep 3
      scenes_turned "$udid" "$OUT/iphone-turned"
      "$WORK/turn" -d "$udid" upright || true
    else
      echo "::warning::the simulator would not turn; the phone on its side is not pictured"
    fi
  fi
  if [ "$key" = duo ]; then
    # Opened flat, then half open like a book: the inner screen (the third).
    # Xcode has no command for the fold; duo-hinge.m is what sends it.
    if clang -fobjc-arc -framework Foundation -o "$WORK/duo-hinge" "$HERE/duo-hinge.m"; then
      DISPLAY=3
      local pose
      for pose in flat half; do
        if "$WORK/duo-hinge" -d "$udid" "$pose"; then
          sleep 5
          scenes "$udid" "$OUT/duo-$pose"
        else
          echo "::warning::the simulator would not fold to $pose; its pictures are skipped"
        fi
      done
      # Open and held with the fold across: flat it is one tall page, half
      # open it is the app above and the desk below. turn.m is what turns it.
      if clang -fobjc-arc -framework Foundation -o "$WORK/turn" "$HERE/turn.m" && "$WORK/turn" -d "$udid" left; then
        for pose in flat half; do
          "$WORK/duo-hinge" -d "$udid" "$pose" || continue
          sleep 5
          scenes_turned "$udid" "$OUT/duo-$pose-turned"
        done
        "$WORK/turn" -d "$udid" upright || true
      else
        echo "::warning::the simulator would not turn; the Duo held with the fold across is not pictured"
      fi
      "$WORK/duo-hinge" -d "$udid" closed || true
    else
      echo "::warning::duo-hinge did not build; the open Duo is not pictured"
    fi
  fi
  DISPLAY=
  xcrun simctl shutdown "$udid" || true
}

# One device failing does not lose the others' pictures.
failed=0
for each in "iphone|iPhone [0-9]+ Pro Max|200" "ipad|iPad Pro 13|200" "duo|iPhone Duo|200"; do
  IFS='|' read -r key pattern setup <<< "$each"
  [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $key "* ]] || continue
  device "$key" "$pattern" "$setup" || { echo "::error::$key: the pictures stopped (see above)"; failed=1; }
done
ls -R "$OUT"
exit $failed
