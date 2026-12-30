# ScreenFry changes

What's new in each version. The Mac app's update window shows the section for the version it
offers, and each GitHub release uses it as its notes, so keep entries short and in plain words.
Add changes under "Unreleased"; a release turns that heading into its version
(see docs/DISTRIBUTION.md). "Beta" lists the experimental features on `dev/next`, which
only beta builds have; they move to a release's section when they go public.

## Beta

- YouTube: **Hide recommendations in full screen** (Video page). In full screen, V and scrolling down no longer bring up YouTube's grid of more videos, and its strip no longer peeks in at the bottom.
- **Hide sponsored posts and ads**, on every website and on unless you turn it off: YouTube's sponsored videos and ad cards in the home grid, in search and among the recommendations beside a video (new: without hiding the boxes YouTube's ad blocker message looks for), and promoted posts on Reddit, Quora, X (in feeds and in replies, on X's new layout too), Facebook, Instagram, TikTok and LinkedIn. It stays on during Fry Time, and skips anything already hidden.
- **Setup library** (Share → Library, off until you turn it on): find setups other people have published, like "YouTube for studying". Search by words, website or tag, preview what a setup changes with the same slides as a share code, and put it in any loadout. Upvote or report setups.
- **Publish a loadout** to the library from the Loadouts tab. Before anything is sent, you see everything that becomes public: only its settings, never your usage, history or password. Delete your published setups any time.
- The library is the only part of ScreenFry that goes online, and only once it's on. Everything else works the same without it. Details are in the privacy page. Questions or removal requests: help@bhron.org.
- Ready for ScreenFry from the Chrome Web Store: the app connects to it as well as to the Developer mode copy, and Erase Everything clears both when both are installed.

## Unreleased

## 1.2.2

- **Fixed: YouTube's home feed flashed up after a search.** YouTube changes the address before it changes the page, so for about a second the hidden home feed showed and could be read or screenshotted. The home and subscriptions feeds now stay hidden until YouTube has actually left them.

## 1.2.1

- **Weekly report.** A new Weekly report page in ScreenFry's settings shows your week, Monday to Sunday: total time on each website, the daily average, your busiest day, the change from the week before and what that pace adds up to in a year. It also puts the time in perspective ("You could have watched Shrek 5 times back to back and still had about 30 minutes left"). Hover over a day to see its time on each website, and go back through earlier weeks with the arrows. It's built from the time ScreenFry already counts and stays in the browser.
- **A one-time hello.** After updating, ScreenFry's toolbar popup, its settings and the Mac app each introduce weekly reports once. The popup has a Report button, and early in the week it shows last week's total.

## 1.1.2

- **Fixed: the Mac app didn't work with ScreenFry from the Chrome Web Store.** It now connects to that copy as well as its own, so loadouts, presets and resets reach it. The Web Store can be a version behind; the app shows the version you have and no longer waits for Chrome to update.
- **Fixed: "Updating" that never finished.** When ScreenFry in Chrome was turned off or removed, the Mac app kept saying it was updating, and Open ScreenFry Settings opened a blocked page. It now says ScreenFry isn't running in Chrome and how to get it back. It also tells you when two copies are on at once.

## 1.1.1

- **ScreenFry is now open source,** under the GNU General Public License, version 3: anyone can use, study, change and share it, and versions they share must stay open under the same license. Nothing changes in how ScreenFry works.

## 1.1.0

- **Fixed: Restart Chrome still waited on another app's hidden Chrome.** 1.0.9 skipped hidden copies of Chrome, but one can look like a normal app (after the Mac wakes, for example). ScreenFry now skips any Chrome another tool started for itself (in the background or under remote control), so Restart Chrome quits and reopens only yours, and simply opens Chrome when it isn't running.
- **⌘W closes the ScreenFry window** (File → Close).

## 1.0.9

- **Most popular uses research mode.** Shorts, Reels and video feeds are still blocked, but one opened from a link plays (you can't scroll on to the next one), instead of being blocked entirely.
- **New preset: Bhron mode,** Samir's own setup: feeds hidden, Shorts from links only, a Brainrot break from 6 pm to 3 am, and Fry Time earned by an hour on UWorld or Mehlman Medical.
- **Fixed: Restart Chrome said Chrome didn't quit.** If another app runs a hidden copy of Chrome in the background (some password and automation tools do), ScreenFry waited for that copy too, then left Chrome closed. It now restarts only the Chrome you use, and erasing ScreenFry on uninstall starts Chrome when needed.

## 1.0.8

- **Fixed: X's feed showing again.** X changed its website, and ScreenFry's X settings stopped finding the For You and Following feeds, trends, Who to follow, Premium ads and the menu buttons, so the feed stayed up even after Fry Time ran out. They work on X's new layout and still on the old one.

## 1.0.7

- **Fixed: Instagram research mode let you scroll on past a linked reel.** A reel opened from a link, such as one shared in a chat, now stays on that reel: scrolling and the next-reel arrows no longer move on, and the Reels feed itself stays blocked.
- **ScreenFry runs on Intel Macs** (macOS 13 or later) as well as Macs with Apple silicon.
- **About** in ScreenFry's settings and in the Mac app now says everything ScreenFry does: Shorts and Reels, limits, windows, Earn and Share.

## 1.0.6

- **Fixed: Safari turning ScreenFry off and losing its settings.** Safari runs one copy of ScreenFry, and when it switched to another copy on the Mac (an old copy in the Trash, an installer disk or a test build), it turned ScreenFry off and started it with empty storage. The Mac app now keeps Safari on the installed copy, checking when it opens and every 10 minutes, and says so if Safari had moved to another copy.
- When ScreenFry in a browser starts over with empty storage, the Mac app offers **Restore Previous Setup** to bring back the setup it had.

## 1.0.5

- **Presets in the Mac app**: a fresh install offers the four presets as soon as ScreenFry opens, for Safari and Chrome at once (a browser you haven't set up yet gets it once ScreenFry is on there). **Presets…** in the Loadouts section opens them again.
- The presets say briefly what they're for, and **✕ I'll choose my own settings** closes them. Closing them the first time says where to find them again, with **Show me where** and **OK, thanks**.
- Updating ScreenFry never pops up the presets; only a fresh install does.
- Earn goals that pay out several times a day show how many times you've earned today, like **1/3 earned**, beside the bar on the Earn page and in the popup, and in the timer on the goal website.

## 1.0.4

- **Presets**: four ready-made setups (Most popular, Strict mode, Chill mode and Short-free). They pop up the first time ScreenFry's settings open, and **Presets** on the Websites page opens them again. Your current setup is saved in an empty loadout first.
- **Timers on websites** share one design: the Earn counter, Fry Time left and the daily limit stack at the bottom right, and **–** shrinks them to a dot that each website remembers. A website with a limit and Fry Time shows both.
- **Display timer on site** now always shows something: time left today, or time used today on a website without a limit.
- Settings → **Earn counter on websites** hides the Earn counter.
- The Mac app has an **Updates** section: Update channel (Stable or Beta), Automatic updates (Off, Check or Install, asking before Install), when it last checked, **Check Now** and **Report a Bug**.
- After every update, a window says **ScreenFry updated** and lists what's new.
- Switching between beta and stable shows a progress bar.
- **What's New** sits beside **About** in the Mac app, and About opens bhron.org/screenfry.
- The Safari card shows which ScreenFry version Safari is running.
- Check for Updates brings ScreenFry to the front, so its windows never open hidden behind other apps.

## 1.0.3

- ScreenFry's home on GitHub is now github.com/Bhron-LLC/ScreenFry. Updates, links and the About page use the new address.
- The Earn counter on a goal website has a **–** button that shrinks it to a small orange dot; click the dot to bring it back. ScreenFry remembers this on every website and tab.

## 1.0.2

- ⌘Q closes ScreenFry's window and keeps it running in the menu bar, so it can keep installing updates. **Quit ScreenFry Completely** (in the ScreenFry menu) or Quit in the menu bar menu still quits it.
- **Experimental beta features**: a new checkbox under "Install updates automatically" and "Start at login" (also in the menu bar menu). It installs ScreenFry's beta version right away and keeps it updated as beta features are added; betas always include the latest stable fixes and show as "1.0.2 Beta 1.1". Turning it off goes straight back to the stable version. There's no beta yet: the first one arrives automatically when it's ready.
- Updates say whether they're a beta or a stable update, and What's New opens the changelog.
- Automatic updates no longer wait for hours when ScreenFry's window is left open behind other apps. They wait only while you're using ScreenFry (window open and in front), then install as soon as you switch away, without pulling ScreenFry in front.

## 1.0.1

- Reddit: **Hide suggested videos after a video** removes the "Suggested videos" panel that appears over the player when a video ends.

## 1.0.0

ScreenFry 1.0: less feed, more day, in Safari and Chrome.

- Hide feeds, recommendations and buttons on YouTube, Instagram, X, Reddit, Substack, TikTok, Facebook, LinkedIn and Quora, while search, links and messages keep working.
- Block Shorts and Reels, or let only the one you were sent play (research mode).
- Daily limits, allow and block windows, and Fry Time windows that open feeds up for a while.
- Earn your time on websites you want to use more, and share your setup with a code.
- The Mac app sets up both browsers, keeps five loadouts for all of them, and updates itself.
- A clearer README and privacy page.

## 0.8.2

- Update and Check for Updates always respond now: they install an update that's already downloaded, or open the update window with what's new and a download bar.
- Updates always fetch the newest version, so you go straight from an old version to the latest in one update.
- Automatic updates wait while ScreenFry's window is open, so it never restarts while you're using it, and install as soon as you close it.
- The update window shows what's new in the version it offers.
- The menu bar menu has What's New, which opens this version's changes.

## 0.8.1

- Restart Chrome button in the Mac app while Chrome finishes a ScreenFry update. It warns before Chrome closes its tabs.

## 0.8.0

- Fry Time shows as a small dripping timer beside each website, in the dashboard and the popup.
- Loadouts can be renamed in the browsers and the Mac app.
- Chrome's status says to open or restart Chrome to finish an update.

## 0.7.9

- Automatic updates install right away instead of waiting for ScreenFry to quit.

## 0.7.8

- Menu bar icon in ScreenFry's silhouette. It turns orange with an Update item when a new version is ready.
- The welcome page's button works again after Chrome reloads ScreenFry.
- Fixed a crash when Chrome closed its connection to the Mac app mid check-in.
