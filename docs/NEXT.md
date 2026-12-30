# ScreenFry next: store extensions, two-way installer, community

This branch (`dev/next`) holds work that isn't ready for the public release. `main` stays the released app: bug fixes land on `main` and ship through the update feed, and this branch merges `main` in regularly to keep them. A feature merges into `main` through a pull request when it's ready to ship. The release workflow refuses to run from anything not already on `main`, so nothing here can reach users' automatic updates by accident.

Order of work: **1 → 2 → 3**, then **4 → 5** (they share a backend).

## 1. ScreenFry on the Chrome Web Store

Today Chrome runs ScreenFry as an unpacked extension (Developer mode, dragged in from the app). A Web Store version installs with one click, updates through Chrome, and needs no Developer mode.

- [x] Samir signs in to the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole) (account paid for). Claude's built-in browser can't open it and Chrome won't let extensions (Claude in Chrome) script it, so dashboard steps are done by hand.
- [x] `npm run package:chrome-store` builds `dist/ScreenFry-chrome-store-<version>.zip` from `dist/chrome`. 1.0.0 is uploaded as a new item, saved as an **Unlisted** draft (not yet submitted for review).
- [x] Fill in the listing from [store/chrome-web-store.md](../store/chrome-web-store.md): description, screenshots (1280×800), small promo tile (440×280), privacy practices and a reason for each permission. `npm run store:images` makes the screenshots and tile in `dist/store`.
- [x] Ticked the data-use certifications, replaced the package with a build that includes the store-install fix, and submitted 1.0.0 for review as **Unlisted** (2026-11-12). Expect an in-depth review because of `<all_urls>`.
- [x] The store's extension ID is `epoooaclakcopjgkplhmbffbgcjhmdfe`. The Mac app's native messaging host lets it in beside the unpacked copy (`ChromeNativeHost.storeExtensionID` and `allowedOrigins`, `SettingsTransfer.swift`), so check-ins, loadouts and Erase Everything work with either. With both installed they share Chrome's bridge folder: Erase Everything hands its request to every copy that checks in and waits for each one seen in the last ten minutes (`copies.json`, `erase-sent.json`), while the check-in, a reset and a loadout go to whichever copy checks in first.
- [x] The folder update check (`reloadIfUpdatedOnDisk`, with the background's version check) and the pages' stale-background heal (`healStaleBackground`) run only for the unpacked copy (`isUnpackedChrome`: `installType` is `development`); Chrome updates store installs itself.
- [ ] Settings don't move between the unpacked and store copies (different extension IDs, separate storage). Offer a share code: the app can save the unpacked copy's setup as a loadout and **Use in All Browsers** into the store copy. Write that path down in the app's Chrome card.
- [ ] Once approved, switch the listing to **Public**.
- [ ] Once the Web Store version exists (Samir's request): turning off **Experimental beta features** in the Mac app, and the app in general for people not on betas, prompts them to install ScreenFry from the Chrome Web Store instead of the Developer mode copy. Betas keep the developer extensions (below).

Decide: keep `<all_urls>` (windows and goals accept any website you type) or move typed websites to `optional_host_permissions` and request them when added, which makes review easier and the install prompt less scary.

## 2. Safari

Nothing is needed for an "official" Safari extension: since the Developer ID signed, notarized releases, Safari lists ScreenFry without any developer setting.

- [ ] Optional later: the **Mac App Store** (App Store review, sandboxed app, no Sparkle in that build, App Store handles updates). Worth it mainly for discoverability, and as the start of an iOS/iPadOS Safari version. Keep it a separate build configuration, not a replacement for the direct download.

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

This is ScreenFry's first backend, so it changes the local-first rule for this feature only. **The full plan is in [SETUP_LIBRARY.md](SETUP_LIBRARY.md)**: the API, data schema, code validation, privacy, UI flow, store review, tests and build order.

Decided (Samir, November 12, 2026): an anonymous key for each install to publish (no accounts), setups go live at once and are hidden after 3 reports, Cloudflare Workers + D1 in `services/library` in this repo, and a Library tab on the Share page first (the Mac app later).

- [x] Opt-in and separate: browsing and applying setups needs no key. Publishing, upvoting and reporting make an anonymous key for the install. Nothing about you or your settings is sent unless you publish. The core app keeps working with no network.
- [x] Choose the backend: Cloudflare Workers + D1.
- [x] Addresses: production `https://screenfry-library.bhron-site.workers.dev`, test `https://screenfry-library-test.bhron-site.workers.dev` (the Cloudflare account's free workers.dev subdomain; no DNS changes).
- [x] Contact for reports: help@bhron.org.
- [ ] Still open: the tag list (the draft in SETUP_LIBRARY.md is what's built).
- [ ] Build it in the order in [SETUP_LIBRARY.md](SETUP_LIBRARY.md#build-order). Steps 1–8 are built (PRs #70 and #71), and the test server is live. Left: deploy production and switch the extension to it, a Safari check, and the App Store text once #63 merges.
- [x] Privacy page, AGENTS.md, README, threat model and Chrome Web Store listing updated. The App Store text waits for PR #63 (in SETUP_LIBRARY.md). Never include usage or history in a published setup.

## 5. Earn leaderboard

Who spent the most time on their Earn goal websites (learning apps, reading, exercise sites) this week.

- [ ] Opt-in, with a display name; only the weekly Earn minutes per goal website are sent (never other websites, never history). Leave any time.
- [ ] Needs accounts or device keys to stop easy cheating: Sign in with Apple or an anonymous key pair per install. Accept that a browser extension can't fully stop faked numbers; keep it friendly (friends' boards, weekly resets).
- [ ] Same backend as the library (Cloudflare Workers + D1, `services/library`), and the same anonymous install keys. UI: a board on the Earn page; the Mac app could show your rank in the menu.

## Beta channel (from 1.0.2)

`dev/next` is the source of automatic beta builds (main's PR #68, `.github/workflows/beta.yml`, `scripts/beta.mjs`; docs/DISTRIBUTION.md "Beta channel"). After every main release and every push to `dev/next`, the Beta workflow merges `main` into `dev/next` and, if anything in `apps/`, `packages/` or `safari/` differs from `main`, builds, signs and notarizes a beta and ships it to everyone with **Experimental beta features** on. So:

- **Merging into `dev/next` releases to beta users.** Samir: nothing goes into the beta until it's good. Keep unfinished features on their own `dev/…` branches with pull requests into `dev/next`, and merge only when they're ready for beta users.
- Beta numbers ("1.0.2 Beta 1.1") count beta features only. Each feature merged into `dev/next` adds a short plain-words line to the `## Beta` section of `dev/next`'s `CHANGELOG.md` (the beta update window shows it).
- Betas use the developer (unpacked) Chrome extension and the app's Safari extension; store versions (Chrome Web Store, Mac App Store) never get betas.
- To reconcile before sections 1–3 merge: the beta lane updates through `appcast.xml`'s beta channel and builds the single app, while the two-choice installer (section 3) builds ScreenFry and ScreenFry Developer with their own feeds. Decide how they fit, for example: beta builds are ScreenFry Developer builds, and turning betas on in ScreenFry offers the switch.

## Hide sponsored posts and ads (beta)

Samir's request: hide sponsored and promoted posts in feeds, search and recommendations whether or not any other switch is on. It's the **Hide sponsored posts and ads** switch, first on every website's page (group "Ads"), built with `sponsoredElement` in `packages/feed-blockers`.

- [x] On unless turned off, also for existing installs (a switch saved settings never had takes its default, `migrateState`). Share codes list it only when it's off (`x` in the payload).
- [x] Fry Time leaves it on (`keptInFryTime`), and it doesn't count as a filter Fry Time can pause (`fryTimeHasEffect`).
- [x] Selectors by page area (`parts`), skipped where another switch already hides the area (`coveredBy`, such as YouTube's home grid when its home feed is hidden).
- [x] Matched by the websites' own ad elements and attributes. The one exception, Samir's choice: Facebook marks ads only with a hidden "Ad" label, so its rule reads just that label per post (`FeedPart.labelled`, `markLabelledPosts`) and marks the post. PRIVACY.md and the Chrome listing say so.
- [x] Tested live in Samir's Safari (December 15, 2026), applying the branch's rules to real pages:
  - YouTube home: 10 of 10 ads hidden (plus YouTube's own Premium banner); search: 9 of 9; watch page: the sponsored item beside the video.
  - Reddit home 3/3, Popular 5/5, a subreddit 8/8, a post page (the ad among comments, and the sidebar ad); search showed none.
  - X home: 7 of 7 promoted posts, no false matches among 36 posts (13 ordinary video posts left alone); the sidebar's promoted trend is now covered too. X search showed no promoted posts to test.
- [x] Facebook: reads each post's hidden labels (any `aria-labelledby` piece, or an `aria-label`) and hides the post when one says "Ad" or "Sponsored". The label shape was seen live once (an "Ad" post among timestamped ones); a second session had no ads in 50 posts to confirm against, and Facebook changes the post layout between loads, so re-check when an ad shows.
- [x] YouTube's side ads (Samir's request, December 2026) without its "ad blockers aren't allowed" message: YouTube adds decoy boxes to the page (`#player-ads`, `.ytd-ad-slot-renderer`, `ytlr-banner-cta-renderer`) and checks whether they're hidden. An earlier beta hid `#player-ads`. The rule now hides only the real ad cards among the recommendations, only while those show (Fry Time, or the switch off), and tests keep every YouTube rule off the decoys. YouTube also has checks that don't involve hiding, and can change the decoys.
- [ ] Instagram, TikTok, LinkedIn, Quora: not tested yet (the Mac's screen locked).

## Working on this branch

- Start each session with `git fetch && git merge origin/main` so bug fixes from `main` are here.
- `npm run check` and `npm run test:e2e` as on `main`. Build the Mac app locally with `npm run dmg:local`; don't run the Release workflow (it refuses anyway).
- Ship a finished piece by opening a pull request from a branch off `dev/next` into `main`, with its `CHANGELOG.md` entry under Unreleased.
