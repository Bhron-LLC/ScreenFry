#!/bin/bash
# Builds the Mac App Store edition (docs/MAC_APP_STORE.md) and exports or uploads it:
#   npm run appstore           → dist/appstore/export/ScreenFry.pkg, signed for the App Store
#   npm run appstore -- upload → also uploads that build to App Store Connect
# Signs with the Bhron, LLC team (9Y9WU7573A) through Xcode's automatic signing: Xcode must be
# signed in to an Apple Account on that team (Settings → Accounts), which creates the
# certificates and provisioning profiles as needed. Upload needs the app's App Store Connect
# record to exist. Never run while the Chrome smoke test uses dist/chrome.
set -euo pipefail
cd "$(dirname "$0")/.."

DESTINATION=export
case "${1:-}" in
  "") ;;
  upload) DESTINATION=upload ;;
  *) echo "Usage: npm run appstore [-- upload]" >&2; exit 2 ;;
esac
ARCHIVE=dist/appstore/ScreenFry.xcarchive
OPTIONS=dist/appstore/ExportOptions.plist

npm run build:safari
xcodegen generate --spec safari/ScreenFry/project.yml
rm -rf "$ARCHIVE" dist/appstore/export
mkdir -p dist/appstore
xcodebuild -project safari/ScreenFry/ScreenFry.xcodeproj -scheme "ScreenFry App Store" \
  -configuration Release -destination "generic/platform=macOS" -derivedDataPath dist/appstore -archivePath "$ARCHIVE" \
  -allowProvisioningUpdates archive > dist/appstore/archive.log 2>&1 || {
    tail -n 60 dist/appstore/archive.log >&2
    exit 1
  }
APP="$ARCHIVE/Products/Applications/ScreenFry.app"
test -d "$APP" || { echo "The archive failed; run the xcodebuild line above without the filter for details." >&2; exit 1; }
node scripts/verify-safari.mjs "$APP"

cat > "$OPTIONS" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DESTINATION</string>
  <key>teamID</key><string>9Y9WU7573A</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
EOF
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$OPTIONS" \
  -exportPath dist/appstore/export -allowProvisioningUpdates > dist/appstore/export.log 2>&1 || {
    tail -n 60 dist/appstore/export.log >&2
    exit 1
  }
if [ "$DESTINATION" = export ]; then
  test -f dist/appstore/export/ScreenFry.pkg || { echo "Export failed; see the messages above." >&2; exit 1; }
  echo "Built dist/appstore/export/ScreenFry.pkg"
else
  echo "Uploaded the archived build to App Store Connect. See dist/appstore/export.log."
fi
