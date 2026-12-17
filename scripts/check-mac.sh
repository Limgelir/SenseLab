#!/usr/bin/env bash
# Run from a clean clone on macOS with an explicit, available iPhone simulator.
# The script leaves local diagnostics in .mac-check/ and does not start the demo service.
set -eu
set -o pipefail

if [[ "$#" -ne 1 || "$1" == "--help" ]]; then
  echo "List devices: xcrun simctl list devices available"
  echo "Run: bash scripts/check-mac.sh <iPhone-simulator-UDID>"
  if [[ "$#" -eq 1 && "$1" == "--help" ]]; then exit 0; fi
  exit 2
fi
id=$1
if [[ ! "$id" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
  echo "Expected a simulator UDID, not a device name." >&2
  exit 2
fi
if [[ "$(uname -s)" != Darwin ]]; then
  echo "macOS and Xcode are required for the simulator checks." >&2
  exit 2
fi
root="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$root/SenseLab"
project=ios/SenseLab.xcodeproj
xcodebuild -version
devices="$(xcrun simctl list devices available)"
if ! printf '%s\n' "$devices" | grep -Fi "($id)" | grep -i 'iPhone'; then
  echo "Check the UDID against the available iPhone simulator list." >&2
  exit 2
fi
mkdir -p "$root/.mac-check"
out="$(mktemp -d "$root/.mac-check/run.XXXXXXXX")"
printf 'Logs and test results: %s\n' "$out"
status=0
run_check() {
  local label=$1
  shift
  if "$@" 2>&1 | tee "$out/$label.log"; then
    printf 'OK    %s\n' "$label" >> "$out/status.txt"
  else
    printf 'FAIL  %s\n' "$label" >> "$out/status.txt"
    status=1
  fi
}
if command -v node >/dev/null 2>&1; then
  node --version
  run_check handoff node tools/check-handoff.mjs --full
  run_check swift-core node tools/check-swift.mjs
else
  echo "MISSING  node (handoff and swift-core checks pending)" >> "$out/status.txt"
  status=1
fi
# Keep derived data across retries but use a new result bundle for every run.
args=(-project "$project" -scheme SenseLab -configuration Debug
      -destination "platform=iOS Simulator,id=$id"
      -derivedDataPath "$root/.mac-check/DerivedData"
      -parallel-testing-enabled NO)
run_check build xcodebuild "${args[@]}" build
if grep -Fxq 'OK    build' "$out/status.txt"; then
  run_check tests xcodebuild "${args[@]}" -resultBundlePath "$out/Tests.xcresult" test
  if ! grep -Eq 'Executed 11 tests?, with 0 failures' "$out/tests.log" ||
     ! grep -Fq '** TEST SUCCEEDED **' "$out/tests.log"; then
    echo "REVIEW  Verify all 11 XCTest results and zero skips in Xcode." >> "$out/status.txt"
    status=1
  fi
else
  echo "SKIP  tests (build failed)" >> "$out/status.txt"
fi
cat "$out/status.txt"
echo "Simulator interaction, audio, persistence and live sync still require separate verification."
exit "$status"
