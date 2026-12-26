# ScreenFry assistant pilot

This optional build connects a browser extension to a dedicated Cloudflare Worker. The Mac app can be absent. The standard builds and current store versions do not expose this feature. The pilot changes no Bhron website, DNS, store listing or update channel.

## Connect

The private pilot uses `https://screenfry-mcp.bhron-site.workers.dev/mcp` with OAuth. The account suffix is shared with other Workers. This service has its own database and no website routes.

1. Install a pilot build in a fresh profile. For Chrome, load the unpacked extension from `dist/chrome`. For Safari, use a test Mac or an isolated user account and enable ScreenFry with website access. Avoid registering a test extension alongside a personal one.
2. In the assistant's MCP connection settings, add the deployed HTTPS origin followed by `/mcp` and choose OAuth. Start from the assistant so ScreenFry can verify the callback and show the requester.
   In Claude (web, desktop or mobile), open [Connectors](https://claude.ai/customize/connectors), choose **Add → Add custom connector** and enter the `/mcp` URL. Select OAuth with automatic registration (DCR) if asked, then **Connect**. The server accepts only Claude’s hosted callback, `https://claude.ai/api/mcp/auth_callback`. Claude Code signs in through a local port and is not supported.
3. In each browser, open ScreenFry → Settings → AI assistants → **Get pairing code**. Enter the code only on the matching ScreenFry connection page. The codes expire in five minutes. To link Chrome and Safari together, enter both codes in the same form. Review the browser names and permissions before choosing **Allow access**.
4. Start with “Limit Instagram to 20 minutes a day.” Each browser gets 20 minutes separately. Seven minutes already used leaves 13. Chrome usually applies a change within a few seconds while the computer is unlocked. Safari checks about once per minute, as does Chrome when it cannot hold a connection open. An alarm can be delayed. **Check now** requests immediate delivery. If protected, unlock ScreenFry locally first.
5. The assistant checks delivery before answering. The check waits up to 40 seconds for the browser to confirm. A pending request means the browser has yet to confirm. Safari can be closed for several days and receive only the latest edit when it returns. Pending requests expire after 30 days at most. Temporary blocks end at the original instant.
6. To add another browser later, reconnect the assistant with fresh codes from all desired browsers. Each assistant needs its own connection. A completed pairing replaces the same assistant's prior connection on the selected browsers. Revoke old connections on any omitted browsers. Use **Remove access** for one assistant or **Disconnect** for the current browser.

The Worker accepts changes for the nine websites in ScreenFry’s registry. One assistant-managed block per site can be replaced or removed. Manually created windows stay separate. Changing a limit leaves feed controls, other websites, usage, manual blocks and schedules intact. A limit of zero blocks the entire day. Removing a limit still respects other restrictions. Weekly schedules use the browser's local wall clock and require a matching IANA zone at delivery. Travel after delivery changes the local clock. One-time schedules preserve absolute times across travel. Conflicting changes require review in ScreenFry.

## Deploy from the ScreenFry repository

Use Node from `.nvmrc`. No server packages are imported by the extension. The Worker runs on the standard Web APIs, Web Crypto and D1 with no runtime npm dependencies. Its OAuth and Streamable HTTP code is implemented in this repository. Review these interfaces and token handling before expanding beyond the private pilot.

```sh
npm ci
npm run check
npm --prefix worker run deploy -- --dry-run
npx --yes wrangler@4.176.0 whoami
npm --prefix worker run deploy
```

Use the intended Cloudflare account with access to Workers, D1 and cron triggers. If multiple accounts are available, set `CLOUDFLARE_ACCOUNT_ID`. The first deployment expects the name `screenfry-mcp` to be free for the Worker and database. Check both names in the dashboard before initial provisioning. The script reuses these names on later deployments. It creates the dedicated database if missing, writes its UUID only into ignored `worker/wrangler.remote.json`, applies migrations and deploys on workers.dev. There is no custom route or zone. Never use a website configuration, paste a Cloudflare token into chat or commit credentials. No CI job publishes the service.

Confirm that the deployed origin matches `https://screenfry-mcp.<account-subdomain>.workers.dev`. Verify the exact issuer, resource URL and unauthenticated challenge, then build the pilot using the actual origin printed by Wrangler. Keep the origin free of paths and trailing slashes.

```sh
export SCREENFRY_MCP_ORIGIN=https://screenfry-mcp.YOUR-SUBDOMAIN.workers.dev
curl -fsS "$SCREENFRY_MCP_ORIGIN/.well-known/oauth-authorization-server"
curl -fsS "$SCREENFRY_MCP_ORIGIN/.well-known/oauth-protected-resource/mcp"
curl -i "$SCREENFRY_MCP_ORIGIN/mcp"   # expect 401 and WWW-Authenticate
npm run build:safari                  # also produces dist/chrome
unset SCREENFRY_MCP_ORIGIN
```

Use the [Safari build procedure](TESTING.md) for a containing app. Run `npm run unregister-builds` after every local Mac app build. Do not ship a pilot bundle through the regular update feed. Rebuild without the variable to restore a standard package.

## Delivery and operations

| Tool | Arguments and behavior |
| --- | --- |
| `list_browsers` | Shows browsers authorized for this assistant. |
| `set_daily_limit` | `site` and integer `minutes` from 0 to 1440. Replaces the whole daily allowance. |
| `remove_daily_limit` | `site` only. |
| `set_block_schedule` | `site` and either `start_at` and `end_at` with explicit offsets, or `days` (Sunday 0), `start_minute`, `end_minute` and `time_zone`. Equal weekly endpoints mean all day. |
| `remove_block_schedule` | `site` only. Removes the assistant block. |
| `get_request_status` | `request_id` from a previous edit under the same grant. For edits made in the last two and a half minutes, waits up to 40 seconds while any browser is pending. |

For edits, `browser` defaults to `all` linked browsers at enqueue time. Use `chrome` or `safari` for one and `both` to require both. An explicitly missing browser prevents the whole request. Send a fresh unique `operation_id` per intentional change and reuse it for retries of that exact request. Idempotency lasts for the lifetime of the receipt. Duplicate delivery and acknowledgement are safe independently of that key.

While linked and unlocked, Chrome keeps one `/v1/browser/wait` request open for up to 24 seconds at a time. The Worker looks for new work every two seconds and answers only whether there is any. Chrome then pulls, applies and acknowledges as usual. The once-a-minute check continues as a fallback, so an extension and Worker of different versions still work together. Deploy the Worker first, then update the extension.

An edit answers immediately with `pending`, before any browser has checked in, and asks the assistant to call `get_request_status` for the result. ChatGPT may keep old tool descriptions until the connector is refreshed. A status of `applied` confirms a local save, not continuous enforcement if the extension is later disabled. `password` and `permission` mean a browser needs local action. `conflict`, `expired`, `disconnected` and `superseded` stop delivery. A browser can already have fetched a change before a replacement or revocation arrives. An offline disconnect forgets its credential immediately. To stop the server queue as well, revoke in the assistant.

Set the Worker variable `WRITES_ENABLED` to `false` and deploy the change to pause edits and pulls of pending work. For a CLI deployment use `SCREENFRY_PAUSE_WRITES=1 npm --prefix worker run deploy`. A normal deployment enables writes again. Status and disconnection still work. Pending work resumes when writes return unless it has expired. Roll back code using the Worker’s previous version, retaining D1. Restoring old authentication data could reactivate a grant. Avoid restoring a database without invalidating credentials and reconciling revision counters first.

Use aggregate Workers metrics for requests, CPU and errors. For delivery timing and outcomes run the following in the dedicated D1 console. Avoid request tracing, raw bodies, URL logs, exporting the database or adding analytics.

```sql
SELECT browser, status, count(*) AS deliveries,
       round(avg(acknowledged_at - created_at) / 1000, 1) AS seconds_to_report
FROM deliveries JOIN requests USING(revision)
GROUP BY browser, status;
```

At one check per minute and eight hours per day, a Safari browser makes about 480 requests per day. Chrome adds about 1,200 held requests, each with up to 12 small D1 queries, for about 1,700. 25 Chrome browsers make about 42,000 per day. 60 make about 101,000, exceeding the [Workers Free daily request allowance](https://developers.cloudflare.com/workers/platform/pricing/) before pairing or tool traffic. Each browser counts separately. Check shared account use, CPU and [D1 reads and writes](https://developers.cloudflare.com/d1/platform/pricing/) before expanding. Empty checks do no D1 writes. No plan upgrade is part of the deployment.

## Review and distribution

Keep the pilot private until the live tests and disclosures are ready. Use a dedicated test account or Cloudflare account sandbox with its own workers.dev subdomain, separate D1 and fresh browser profiles for reviewers. Only use synthetic settings. Do not give reviewers access to personal browsers. Record test results separately for each provider. A successful synthetic flow does not establish platform acceptance.

- **ChatGPT** uses [OAuth discovery, dynamic registration and S256 PKCE](https://developers.openai.com/plugins/build/auth). Verify the portal shows the pinned stable redirect `https://chatgpt.com/connector_platform_oauth_redirect`. Confirm organization verification and reviewer access for an account-free extension. Set the Worker variable `OPENAI_APPS_CHALLENGE` to the exact portal proof for `/.well-known/openai-apps-challenge`. Confirm how [desktop-only rules](https://developers.openai.com/plugins/deploy/desktop-only) apply to a hosted service with a local extension. Prepare the [plugin package, walkthrough and review cases](https://developers.openai.com/plugins/deploy/submission) after the final URL, support links, credentials and reviewer workflow are verified.
- **Gemini** requires [Connected Apps preview access](https://developers.google.com/connected-apps), an eligible category and [console setup](https://developers.google.com/connected-apps/gpc/perform-the-steps). Confirm eligibility before selecting the permanent category. Supply terms, privacy, support and the exact console JSON as `GOOGLE_CONNECTED_APPS` for `/.well-known/google-connected-apps`. Set `GEMINI_REDIRECT_URI` to the exact Google callback for that environment. Register that URI through `/register` with a confidential client method and configure the returned credentials directly in the console. Confirm [PKCE and refresh](https://developers.google.com/connected-apps/mcp/oauth) and run the console tests. Never put a client secret into the extension.
- **Browser stores** need the [pilot disclosures](LISTING.md) and [privacy notice](PRIVACY.md) reviewed before external testing. Obtain an approved pilot distribution channel and verify a fresh store installation without a Mac app, then repeat with it installed. Test live Safari access, sleep, startup, changing the local password and revoking website permission. Verify no duplicate delivery through the Mac bridge.

### Walkthrough and review cases

Record consent without showing a code, then demonstrate these cases in fresh test profiles. Include delivery status and the browser’s own settings in the recording.

| Prompt or setup | Expected tool and outcome |
| --- | --- |
| “Limit Instagram to 20 minutes a day.” | List browsers, set the limit, then check the receipt. Seven minutes of existing use leaves 13. |
| “Change that to 30.” Safari is closed. | Set again. Chrome confirms. Safari gets only 30 after a server restart and local unlock. |
| “Remove the Instagram daily limit in Chrome only.” | Remove the limit. A separate window and Safari’s limit survive. |
| “Block X on weekdays from 9 am to 5 pm Eastern.” | Set a weekly schedule with days 1–5 and America/New_York. Confirm status per browser. |
| “Remove the X block you scheduled.” | Remove the assistant schedule and verify access with other restrictions still in force. |
| “Unblock Instagram.” Several restrictions exist. | Ask which one. Send no mutation until clarified. |
| “Block X during work hours.” Hours are unknown. | Ask for days, hours and time zone before scheduling. |
| “Limit Reddit in Safari.” Only Chrome is linked. | Offer Safari setup and pairing instructions. Leave Chrome unchanged. |

Also test a temporary 2–5 pm block with Safari opening at 4 pm, then after 5 pm. Verify the original end time and no recurrence. Test expired and replayed codes, suspended Chrome background restart, restricted host access, conflicting schedules, offline disconnection and separate assistant revocation. See [automated checks](TESTING.md).
