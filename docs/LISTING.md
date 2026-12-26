# Listing copy

The words and facts for ScreenFry's listings (MacPip, the Mac App Store, the Chrome Web Store,
directories and posts), kept in one place so they say the same thing. bhron.org/screenfry and
the README use the same facts. Keep it true to the shipped version; update it with each release
that changes what ScreenFry does or what it runs on.

## Facts

| | |
| --- | --- |
| Price | Free. No trial, ads, account or paid tier. |
| Code | **Open source** on GitHub under the GNU General Public License, version 3 only (`GPL-3.0-only`), from 1.1.1. |
| Runs on | Macs with Apple silicon and Intel, macOS 13 Ventura or later. Release builds are universal (arm64 and x86_64) from 1.0.7; `scripts/verify-safari.mjs` fails a release that loses either. |
| Browsers | Safari and Chrome, each with its own settings and time. Chrome also installs straight from the [Chrome Web Store](https://chromewebstore.google.com/detail/screenfry/epoooaclakcopjgkplhmbffbgcjhmdfe) (no Mac app or Developer mode needed there; the store copy updates on Chrome's schedule). |
| Works offline | Yes. Everything runs on the Mac; the internet is only needed to download it and its updates. |
| Privacy | No account, server or analytics. Time is measured only on websites with a rule, and stays in the browser. Share codes hold settings only. |
| Signed | Developer ID, notarized by Apple. Updates through Sparkle (stable and beta channels). |
| Languages | English. |
| Websites | YouTube, Instagram, X, Reddit, TikTok, Facebook, LinkedIn, Substack, Quora. |
| Made by | Bhron (Samir A Nader) with Yasser Jaghoori. |
| Links | https://bhron.org/screenfry/ · https://chromewebstore.google.com/detail/screenfry/epoooaclakcopjgkplhmbffbgcjhmdfe · https://github.com/Bhron-LLC/ScreenFry · https://x.com/screenfryapp |

## Name and one line

- **Name:** ScreenFry
- **Tagline:** Less feed. More day.
- **One line:** Productivity app that hides social media feeds
  (on MacPip it becomes the Google title "ScreenFry for Mac: Productivity app that hides social media feeds", 65 characters, the most that fits)
- **Under 160 characters:** ScreenFry hides feeds and Shorts on social sites in Safari and Chrome and limits your time. Search, messages and the one video a friend sent still work.

## Description (778 of 800 characters)

```
ScreenFry is a free productivity app for Mac that takes the endless feeds out of social websites and keeps the parts your workflow needs. It runs in Safari and Chrome, with a small menu bar app that sets both up and keeps them updated. Everything stays on your Mac: no account, no tracking.

- Hides feeds, Shorts, Reels and recommendations on YouTube, Instagram, X, Reddit, TikTok, Facebook, LinkedIn, Substack and Quora
- Search, links, profiles and messages keep working, and a video someone sends you still plays
- Daily time limits for each website, and schedules that block or allow websites at set hours
- Earn time on social websites by first spending minutes on one that's good for you
- Start from a preset, keep five setups and share one with a friend as a short code
```

## Categories and alternatives

- **Main category:** Productivity. **Also in:** Utilities, and a health, wellbeing or focus category where the directory has one.
- **An alternative to** (apps that do the same job): SocialFocus, Unhook, News Feed Eradicator, Freedom, Cold Turkey, SelfControl.
- **How it differs, in one honest line:** website blockers (Freedom, Cold Turkey, SelfControl) block whole websites, and feed hiders (Unhook, News Feed Eradicator) hide feeds; ScreenFry does both, per website, in Safari and Chrome, with time limits, schedules and earned time, for free.

## FAQ

**Does it work offline?**
Yes. Everything runs on your Mac. It only needs the internet to download ScreenFry and its updates.

**Is my data private?**
Yes. There's no account, server or analytics. ScreenFry only measures time on websites you've set a rule for, and that stays in your browser. Share codes hold settings, never usage, history or your password.

**Is there a free trial?**
There's no need: ScreenFry is free, with no ads, account or paid version, and it's open source (GPLv3) on GitHub.

**Which Macs does it run on?**
Macs with Apple silicon and Intel on macOS 13 Ventura or later, in Safari and Chrome. Chrome can also get it from the Chrome Web Store.

**Does it block search, links or messages?**
No. Feeds, Shorts and recommendations go; search, direct links, profiles and messages keep working. With "From links only" (research mode), a Short or Reel someone sends you plays, and nothing after it.

## Pictures

- **Icon:** `apps/extension/public/icons/icon-1024.png` (and `logo.svg`).
- **Banner:** bhron.org's link card, `~/bhron/bhron-site/public/og/screenfry.png` (1200×630); a 16:10 version is 1600×1000.
- **Screenshots (16:10, 2880×1800):** Websites, Windows, Earn, Share and the "Time is up!" page, with a sample setup.
  They come from the Chrome Web Store image script (`scripts/store-images.mjs`, on the App Store
  branch until it merges) run at 1440×900 with a device scale of 2, from `npm run build`.

## Draft disclosures for the assistant pilot

The shipped listings above describe the standard builds. Before external testing, update the store privacy forms, privacy link and website copy together for any build that enables assistant connections. Review identifiers, user-provided settings, service functionality and retention with both stores. No advertising, cross-site tracking or sale of data.

> Optional AI assistants can change your website limits and scheduled blocks. When connected, ScreenFry’s service receives your browser type, a random identifier, the websites and restrictions you request, and delivery status. Pending requests last up to 30 days. You can disconnect in Settings. Your usage, browsing history and settings password stay on your device. Local blocking works offline.
