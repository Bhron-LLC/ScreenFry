# Enforcement limits

ScreenFry is a browser productivity tool. It applies selected controls while the extension is enabled and has website access.

## Enforced in the product

- Full-site blocking at exhausted daily limits and outside enabled allowed windows.
- Independent feed/button choices, Shorts/Reels URL blocking and playback suppression in recognized short-form players.
- Optional password checks on all user mutations: site rules, windows, feed settings, preferences, password replacement/removal and reset.
- Web-page content scripts can report media status and request policy decisions; they cannot change settings.
- No temporary visits, PIN bypasses or commitment dates. AI assistants queue requested edits until the browser checks in.

## Browser and device boundaries

Users can disable/remove the extension, revoke website access, change profiles, use another browser, edit extension storage or change the system clock. The optional password protects in-product editing, not against someone who controls the device or its browser developer tools.

Chrome private browsing applies only with Allow in Incognito enabled. Safari requires Private Browsing and website permissions; its private-access status is an observation, not a continuous guarantee. Browser state is independent; Chrome and Safari do not share usage or passwords.

## Playback and measurement limits

Playback reporting reads HTML audio/video state, including muted video, and combines it with the browser's recent-audio flag. A site using inaccessible closed shadow roots, canvas players or otherwise opaque media can need additional support. A recent-audio flag may linger briefly after playback stops. Reports expire after 30 seconds; the normal heartbeat is one minute.

Recognized Shorts/Reels routes and player markup are blocked rather than rewritten. A video accessed through an ordinary watch/embed URL without any short-form metadata may be indistinguishable from a normal video. This implementation does not claim universal classification of every short video. Website markup changes can also break selectors; real-site regression testing remains necessary.

Long checkpoint gaps are capped at 90 seconds to avoid charging extended sleep/suspension. This can undercount real playback during an unusually long worker or system suspension. Chrome uses network/tab redirects. Safari renders a local modal notice and pauses media, avoiding stalled cross-scheme navigation; the underlying hidden document can still fetch resources. This is not a network firewall or proof of a data leak. Safari runtime behavior needs manual testing beyond compilation and isolated fixtures. TikTok's linked-video guard covers recognized direct video paths, player controls and SPA route changes; website markup changes or opaque players may require selector updates.

## AI assistant trust boundary

Granting an assistant permits it to remove and loosen limits as well as set them. A compromised Worker could issue edits on linked installations. Core still validates the exact site and setting, checks local passwords and preserves unrelated rules. The extension does not download code. Local enforcement continues during outages and when remote delivery is paused. Device clock errors can affect which edit wins.

The consent page uses fixed callback addresses, a same-origin form, a short-lived HTTP-only cookie, a single-use form token and clickjacking restrictions. Pairing codes are bearer secrets. Never paste them in chat or follow an unsolicited pairing request. OAuth grants require S256 PKCE. Access tokens, installation credentials and codes are stored as hashes on the server. Confidential Gemini refresh tokens are stable. Other refresh tokens rotate, with family revocation on replay. Disconnection and expiry stop new pulls, but cannot reverse an in-flight or completed change. Push addresses are accepted only on `https://fcm.googleapis.com`, so the Worker can't be made to call other servers. Pushes are empty and only make Chrome check in, so a forged or lost one can't change settings. The optional `REVIEW_CODE` secret can link only new simulated browsers, never a real one. The OAuth implementation has not had an independent review. Get one before the public release.
