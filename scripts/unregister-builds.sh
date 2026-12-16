#!/bin/bash
# Unregisters every copy of ScreenFry except the installed one (/Applications/ScreenFry.app)
# from macOS, without deleting any files:
#   npm run unregister-builds
# Every copy macOS knows about carries ScreenFry's Safari extension under the same identifier.
# When macOS hands Safari one of them (a build in dist/, DerivedData or a scratch folder, an
# old copy in the Trash), Safari treats ScreenFry as a different extension: it turns it off and
# starts it with empty storage. Run this after every local Xcode build of the Mac app.
set -uo pipefail
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
cd "$(dirname "$0")/.."
# Spotlight registers apps it indexes; keep it out of build output.
mkdir -p dist && touch dist/.metadata_never_index
count=0
while IFS= read -r app; do
  [ "$app" = "/Applications/ScreenFry.app" ] && continue
  pluginkit -r "$app/Contents/PlugIns/ScreenFry Extension.appex" 2>/dev/null || true
  "$LSREGISTER" -u "$app" 2>/dev/null || true
  count=$((count + 1))
done < <("$LSREGISTER" -dump 2>/dev/null | sed -nE 's/^path: +(.*ScreenFry[^/]*\.app) \(0x[0-9a-f]+\)$/\1/p' | sort -u)
if [ -d /Applications/ScreenFry.app ]; then
  "$LSREGISTER" -f /Applications/ScreenFry.app 2>/dev/null || true
  pluginkit -a "/Applications/ScreenFry.app/Contents/PlugIns/ScreenFry Extension.appex" 2>/dev/null || true
fi
echo "Unregistered $count other ScreenFry copies. Safari's ScreenFry: $(pluginkit -m -A -vvv -i com.screenfry.ScreenFry.Extension 2>/dev/null | sed -nE 's/^[[:space:]]*Path = //p' | head -1)"
