# ScreenFry on the Mac App Store

The Mac App Store app contains ScreenFry’s Safari extension. One macOS listing covers both. This edition is based on stable **1.0.7** (it was 1.0.5 until December 9, 2026), without the experimental community library or Focus features on `dev/next`.

## Submission

- App: **ScreenFry**, macOS; Apple ID `6834149513`; SKU `screenfry-mac`.
- Bundle IDs: `com.screenfry.ScreenFry` and `com.screenfry.ScreenFry.Extension` (the same as the download).
- Build **1.0.5 (51)** was archived, exported and uploaded on November 30, 2026, and rejected under guideline 2.4.5(iii). Build 52 (1.0.5) fixed Start at Login. The App Store edition now follows the newest stable release: **1.0.7 (53)**, the same version and build number as the download.
- Listing: five 1280×800 screenshots; Productivity / Utilities; 4+; free; all 175 countries or regions; manual release after approval.
- Privacy policy and Data Not Collected disclosure are published. Review contact is stored only in App Store Connect, not in the repository.
- China declarations answer **No** to regulated security-assessment features and AIGC services: ScreenFry has neither encrypted instant messaging nor an AI generation service. Both declarations show Active.
- The Chrome native messaging exception is explained in both Review Notes and App Sandbox Information.
- App Store approval and public availability are still pending. Check the live record before reporting a status: https://appstoreconnect.apple.com/apps/6834149513/distribution/reviewsubmissions

The older `dev/mac-app-store` branch and PR #63 are historical work, based on an older release and containing beta-library changes. This branch ports the store packaging to stable without importing those beta features or changing the download’s installer/update channels.

## Differences from the download

| | Download | Mac App Store |
| --- | --- | --- |
| Scheme | `ScreenFry` | `ScreenFry App Store` |
| App sandbox | Safari extension only | App and Safari extension |
| Updates | Sparkle stable/beta feed | App Store; no Sparkle framework or update controls |
| Chrome | Existing unpacked installation; Web Store bridge supported | Chrome Web Store extension only; no unpacked bundle |
| Safari connection | Extension container | Shared App Group `9Y9WU7573A.com.screenfry.ScreenFry` |
| Chrome connection | Native messaging | Native messaging, with app data inside its sandbox |
| Uninstall | Can move itself to Trash | Clears app data and explains removal through Finder |

Install only one edition in Applications. Replacing it keeps the Safari bundle identity, but the sandbox changes where the native app stores its data. Do not claim an automatic migration of native-app loadouts has been verified.

## Entitlements

Both targets use `com.apple.security.app-sandbox` and the shared App Group. The app alone has a home-relative read/write exception for `/Library/Application Support/Google/Chrome/NativeMessagingHosts/`, where it registers `com.screenfry.host.json`. Its allowed origin is only the Chrome Web Store extension, `epoooaclakcopjgkplhmbffbgcjhmdfe`. `Home.real` resolves this registration path outside the sandbox; other app data stays inside it.

The app has no network-client entitlement. The local-only extension has no analytics or backend. Reviewers can question the exception; a fallback would remove Chrome’s native connection and retain manual share codes. Do not silently remove cross-browser loadouts.

## Verification on November 30, 2026

- `npm ci` with Node 24.14.0.
- `npm run check`: **190 unit tests**, type checking and extension build pass.
- `npm run test:e2e`: **90 checks pass** in disposable Chrome, including the Safari popup fixtures.
- The regular download scheme builds and passes `verify-safari.mjs`.
- `npm run appstore` archives and exports the App Store package; the package has Apple’s Mac App Store installer signature.
- `verify-safari.mjs` checks sandbox entitlements and the matching App Group, no Sparkle framework, no update feed and no unpacked Chrome bundle.
- The signed sandboxed native messaging binary answers a framed invalid-message request cleanly, without sending settings or modifying a browser setup.
- `xcodebuild -exportArchive` with destination `upload` reports Upload succeeded, and App Store Connect offers build 51.

**Still unverified:** a real TestFlight install’s Safari-to-app App Group check-in, Chrome Store check-in and Use in All Browsers. The tests above do not replace those live checks. The installed everyday app and its browser settings were not replaced during submission preparation.

## Building and uploading

Xcode must be signed into the Bhron, LLC developer team. Distribution and installer certificates already exist on this Mac.

```sh
npm ci
npm run check
npm run test:e2e
npm run appstore
# After validating the archive/package:
npm run appstore -- upload
```

The script builds the Safari resources, regenerates the Xcode project, archives and verifies it, then exports or uploads. It returns failure when either Xcode step fails; logs are under `dist/appstore`. It never treats a failed upload as success. Do not run builds while the Chrome integration test is using `dist/chrome`.

For an existing verified archive, write a copy of ExportOptions.plist with `destination` = `upload` and use `xcodebuild -exportArchive`; this avoids rebuilding the exact same archive. Increase the App Store targets’ build numbers before another binary upload. Builds 51 (rejected under guideline 2.4.5(iii): it turned on Start at Login by itself) and 52 are used. To bring the App Store edition up to a new stable release, merge `main` into this branch and give the App Store targets that release's version and build number.

`npm run store:images` makes store images from a disposable sample setup. It marks onboarding, password and preset offers seen, and refuses screenshots covered by modal dialogs. Inspect every image before uploading. No everyday profile is used.
