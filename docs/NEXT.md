# ScreenFry release work

Stable downloads come from `main` (currently 1.0.5). Experimental features live on `dev/next`; they are not part of the App Store submission.

## Mac App Store and Safari

`dev/app-store-submission` ports the store edition onto stable 1.0.5. The Mac app includes the Safari extension; there is one listing and one review. Build 1.0.5 (51) has been uploaded and selected. See [Mac App Store](MAC_APP_STORE.md) for exact verification, submission state and remaining live tests.

## Chrome Web Store

The existing item ID is `epoooaclakcopjgkplhmbffbgcjhmdfe`. The native host supports this ID, and store installations leave extension updates to Chrome. Dashboard publication and its current version must be checked in the live Chrome Web Store dashboard before claiming it is up to date.

## Separate work

PRs #61–#63 contain the older stacked store/installer implementation. The two-choice download installer has not been included here. The community library on `dev/next` and the Focus feature in PR #79 remain separate beta work. PR #82’s Earn change remains separate from this stable-based submission.
