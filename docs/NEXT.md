# ScreenFry next: store extensions, two-way installer, community

This branch (`codex/next`) holds work that isn't ready for the public release. `main` stays the released app: bug fixes land on `main` and ship through the update feed, and this branch merges `main` in regularly to keep them. A feature merges into `main` through a pull request when it's ready to ship. The release workflow refuses to run from anything not already on `main`, so nothing here can reach users' automatic updates by accident.

Order of work: **1 → 2 → 3**, then **4 → 5** (they share a backend).

## 1. ScreenFry on the Chrome Web Store

Today Chrome runs ScreenFry as an unpacked extension (Developer mode, dragged in from the app). A Web Store version installs with one click, updates through Chrome, and needs no Developer mode.

- [x] Sam signs in to the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole) (account paid for). Claude's built-in browser can't open it and Chrome won't let extensions (Claude in Chrome) script it, so dashboard steps are done by hand.
- [x] `npm run package:chrome-store` builds `dist/ScreenFry-chrome-store-<version>.zip` from `dist/chrome`. 1.0.0 is uploaded as a new item, saved as an **Unlisted** draft (not yet submitted for review).
- [x] Fill in the listing from [store/chrome-web-store.md](../store/chrome-web-store.md): description, screenshots (1280×800), small promo tile (440×280), privacy practices and a reason for each permission. `npm run store:images` makes the screenshots and tile in `dist/store`.
- [ ] Tick the three data-use certifications in Privacy practices, then **Submit for review** (Sam's call). Expect an in-depth review because of `<all_urls>`.
- [x] The store's extension ID is `epoooaclakcopjgkplhmbffbgcjhmdfe`. The Mac app's native messaging host lets it in beside the unpacked copy (`ChromeNativeHost.storeExtensionID` and `allowedOrigins`, `SettingsTransfer.swift`), so check-ins, loadouts and Erase Everything work with either. With both installed they share Chrome's bridge folder: Erase Everything hands its request to every copy that checks in and waits for each one seen in the last ten minutes (`copies.json`, `erase-sent.json`), while the check-in, a reset and a loadout go to whichever copy checks in first.
- [x] The folder update check (`reloadIfUpdatedOnDisk`, with the background's version check) and the pages' stale-background heal (`healStaleBackground`) run only for the unpacked copy (`isUnpackedChrome`: `installType` is `development`); Chrome updates store installs itself.
- [ ] Settings don't move between the unpacked and store copies (different extension IDs, separate storage). Offer a share code: the app can save the unpacked copy's setup as a loadout and **Use in All Browsers** into the store copy. Write that path down in the app's Chrome card.
- [ ] Once approved, switch the listing to **Public**.

Decide: keep `<all_urls>` (windows and goals accept any website you type) or move typed websites to `optional_host_permissions` and request them when added, which makes review easier and the install prompt less scary.

## 2. Safari

Nothing is needed for an "official" Safari extension: since the Developer ID signed, notarized releases, Safari lists ScreenFry without any developer setting.

- [x] The **Mac App Store** edition (Sam: ship it together with the Chrome Web Store extension and the two-choice installer): the `ScreenFry App Store` target, sandboxed, no Sparkle, Chrome from the Web Store, the Safari bridge in an App Group. [docs/MAC_APP_STORE.md](MAC_APP_STORE.md) has how it differs and how it was tested; [store/mac-app-store.md](../store/mac-app-store.md) has the listing. `npm run appstore` builds it.
- [ ] Sam signs Xcode in again (Settings → Accounts), then `npm run appstore` exports a signed build.
- [ ] Create the app in App Store Connect from store/mac-app-store.md, upload with `npm run appstore -- upload`, try it in TestFlight (the App Group bridge with Safari, Chrome check-ins), then submit with the release.

## 3. Installer with two choices

The disk image offers two ScreenFrys side by side:

- **ScreenFry** (the full-color logo): uses the official extensions. Chrome's card sends you to the Web Store listing instead of Developer mode.
- **ScreenFry Developer** (the greyed logo, `assets/branding/screenfry-developer.png`): today's behavior, with the unpacked Chrome extension that updates the moment the app does. For people who want it, and for testing.

Plan (decide before building):

- [ ] **One app, two flavors**: the same bundle ID and code, with `ScreenFryChannel` = `store` or `developer` in Info.plist (set at build time). Same bundle ID means macOS treats them as one app: the second drag replaces the first instead of installing two copies, and Safari never sees two extensions.
- [ ] The release workflow builds the app twice (only Info.plist, the name and the icon differ), signs and notarizes both, and `scripts/make-dmg.mjs` lays out two icons plus Applications. Both flavors need their own update feed, or a channel in one feed (Sparkle `sparkle:channel`), so each updates to its own flavor.
- [ ] In the app: the channel picks the Chrome card (Web Store link vs. Developer mode steps) and the native host's `allowed_origins`. Show the flavor in the window ("ScreenFry Developer") and allow switching in the menu ("Switch to Official Extensions…").
- [ ] New DMG background (`assets/dmg/background.svg`) with the two choices explained in a line each.

## 4. Setup library and search (community)

Browse and search setups other people share ("YouTube for studying", "no Shorts, 30 minutes of Reddit"), preview what one changes, and apply it to a loadout. Share codes (`SF2-`, settings only) are already the format.

This is ScreenFry's first backend, so it changes the local-first rule for this feature only:

- [ ] Opt-in and separate: browsing and applying setups needs no account; publishing one may need one. Nothing is sent unless you publish. The core app keeps working with no network.
- [ ] Choose the backend. Suggested: Cloudflare Workers + D1 (cheap, no servers, simple API: publish, search by website/tag, get, report), or Supabase if accounts come first.
- [ ] API and schema: setup (code, title, description, websites, tags, created, upvotes, reports), with moderation (report, hide after N reports, admin delete). Rate limits.
- [ ] UI: a **Library** tab on the Share page (search, filters by website, preview slides that already exist for pasted codes, "Use in loadout N").
- [ ] Privacy page, AGENTS.md and README updates before it ships. Never include usage or history in a published setup.

## 5. Earn leaderboard

Who spent the most time on their Earn goal websites (learning apps, reading, exercise sites) this week.

- [ ] Opt-in, with a display name; only the weekly Earn minutes per goal website are sent (never other websites, never history). Leave any time.
- [ ] Needs accounts or device keys to stop easy cheating: Sign in with Apple or an anonymous key pair per install. Accept that a browser extension can't fully stop faked numbers; keep it friendly (friends' boards, weekly resets).
- [ ] Same backend as the library. UI: a board on the Earn page; the Mac app could show your rank in the menu.

## Working on this branch

- Start each session with `git fetch && git merge origin/main` so bug fixes from `main` are here.
- `npm run check` and `npm run test:e2e` as on `main`. Build the Mac app locally with `npm run dmg:local`; don't run the Release workflow (it refuses anyway).
- Ship a finished piece by opening a pull request from a branch off `codex/next` into `main`, with its `CHANGELOG.md` entry under Unreleased.
