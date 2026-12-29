#!/bin/bash
# Seed the disposable UI-test folders inside the App's sandbox on a device.
# Usage:
#   DEVICE_UDID=<your-device-udid> [BUNDLE_ID=com.example.sharedmemo] scripts/seed_ui_tests.sh
# Prerequisites: the Debug build is installed and the device is unlocked.
set -euo pipefail

: "${DEVICE_UDID:?Set DEVICE_UDID to the iPhone UDID from: xcrun devicectl list devices}"
BUNDLE_ID="${BUNDLE_ID:-com.example.sharedmemo}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FIX="$ROOT/ios/fixtures"

copy() { # local-file  destination-relative-to-app-container
  xcrun devicectl device copy to \
    --device "$DEVICE_UDID" \
    --domain-type appDataContainer \
    --domain-identifier "$BUNDLE_ID" \
    --source "$1" --destination "$2" >/dev/null
}

# Every disposable folder gets a fresh synthetic v3 main document.
for folder in UITest UITestReminder UITestReorder UITestEdit UITestMultiDoc2 UITestFiles3 UITestRename UITestFavorites UITestQuickAdd UITestNotify; do
  copy "$FIX/demo/备忘录.txt" "Documents/$folder/备忘录.txt"
done
copy "$FIX/demo-reminder/备忘录.txt" "Documents/UITestBackgroundRefresh/备忘录.txt"

# Extra files used by specific tests.
copy "$FIX/demo/备忘录.txt" "Documents/UITestSearch/搜索测试.txt"
copy "$FIX/demo/备忘录.txt" "Documents/UITestRename/保留.txt"
copy "$FIX/demo/备忘录.txt" "Documents/UITestFavorites/第二份.md"
copy "$FIX/demo/示例 FAQ.md" "Documents/UITestMultiDoc2/示例 FAQ.md"
copy "$FIX/demo/Plain Notes.md" "Documents/UITestFiles3/Plain Notes.md"
copy "$FIX/demo/sample.docx" "Documents/UITestFiles3/sample.docx"
copy "$FIX/demo/config.yaml" "Documents/UITestFiles3/config.yaml"

echo "Seeded UI-test fixtures for $BUNDLE_ID on $DEVICE_UDID."
