# AI assistants

ScreenFry can take changes from an AI assistant such as ChatGPT, Claude or Gemini. Every build includes this. It's optional and off until the user gets a code in Settings → AI assistants. The service is a dedicated Cloudflare Worker with its own database, at `https://screenfry-mcp.bhron.org/mcp`. The Mac app isn't needed.

To list ScreenFry in ChatGPT, Gemini and Google Search, see [Submissions](SUBMISSIONS.md).

## Connect

1. Install ScreenFry in each browser.
2. Add ScreenFry in the assistant. Until it's listed there, add the server address above as a custom connector with OAuth.
   In Claude (web, desktop or mobile), open [Connectors](https://claude.ai/customize/connectors) and choose **Add → Add custom connector**. The server accepts only Claude’s hosted callback, `https://claude.ai/api/mcp/auth_callback`. Claude Code signs in through a local port and is not supported.
3. ScreenFry’s connection page opens with a **Chrome code** box and a **Safari code** box. In each browser you want to connect, open ScreenFry → Settings → AI assistants → **Get Chrome code** or **Get Safari code**, and enter it in that browser’s box. One browser is enough. Codes expire in five minutes and work once. Codes entered in swapped boxes still work, because each belongs to one browser. Review the browser names before choosing **Allow access**.
4. Start with “Limit Instagram to 20 minutes a day.” Each browser gets 20 minutes separately. Seven minutes already used leaves 13. Chrome usually applies a change within a few seconds. Safari checks about every 30 seconds. An alarm can be delayed. **Check now** requests immediate delivery. If protected, unlock ScreenFry locally first.
5. The assistant checks delivery before answering. The check waits up to 40 seconds for the browser to confirm. A pending request means the browser has yet to confirm. Safari can be closed for several days and receive only the latest edit when it returns. Pending requests expire after 30 days at most. Temporary blocks end at the original instant.
6. To add another browser later, reconnect the assistant with fresh codes from all desired browsers. Each assistant needs its own connection. A completed pairing replaces the same assistant's prior connection on the selected browsers. Revoke old connections on any omitted browsers. Use **Remove access** for one assistant or **Disconnect** for the current browser.

The Worker accepts changes for the nine websites in ScreenFry’s registry. One assistant-managed block per site can be replaced or removed. Manually created windows stay separate. Changing a limit leaves feed controls, other websites, usage, manual blocks and schedules intact. A limit of zero blocks the entire day. Removing a limit still respects other restrictions. Weekly schedules use the browser's local wall clock and require a matching IANA zone at delivery. Travel after delivery changes the local clock. One-time schedules preserve absolute times across travel. Conflicting changes require review in ScreenFry.

## Deploy

Use Node from `.nvmrc`. The Worker runs on the standard Web APIs, Web Crypto and D1 with no runtime npm dependencies.

```sh
npm ci
npm test && npm run test:worker
npm --prefix worker run deploy -- --dry-run
npx --yes wrangler@4.176.0 whoami
npm --prefix worker run deploy
```

Sign in to the Cloudflare account that holds `bhron.org` and the existing `screenfry-mcp` Worker and database. If there are several accounts, set `CLOUDFLARE_ACCOUNT_ID`. The script finds the database by name (and creates it only if it's missing), applies migrations, deploys and has Cloudflare create the `screenfry-mcp.bhron.org` address and certificate. It writes the database ID only into the ignored `worker/wrangler.remote.json`. Never paste a Cloudflare token into chat or commit credentials. No CI job publishes the service.

Deploy the Worker before releasing an extension that needs it. The address is fixed in [`scripts/assistant-origin.mjs`](../scripts/assistant-origin.mjs): browsers keep their connection by it, and OpenAI and Google verify it, so changing it disconnects everyone. The older `workers.dev` address reaches the same service, for browsers connected before the move. They need to connect once more after updating.

The server sends the ScreenFry icon with its name when an assistant connects, and serves it as the address’s website icon. Assistants decide whether to show it for a custom connector.

Check it from outside Cloudflare:

```sh
curl -fsS https://screenfry-mcp.bhron.org/.well-known/oauth-authorization-server
curl -fsS https://screenfry-mcp.bhron.org/.well-known/oauth-protected-resource/mcp
curl -i https://screenfry-mcp.bhron.org/mcp   # expect 401 and WWW-Authenticate
```

The address uses `bhron.org`'s Cloudflare security settings. Bot protection or a challenge page there would stop ChatGPT, Claude, Gemini and browsers from connecting, so exempt this hostname from both.

| Optional secret | Use |
| --- | --- |
| `REVIEW_CODE` | Links store reviewers to simulated browsers ([Submissions](SUBMISSIONS.md#reviewer-access)). |
| `OPENAI_APPS_CHALLENGE` | OpenAI's domain check. |
| `GOOGLE_CONNECTED_APPS` | Google's domain check: the whole JSON file. |
| `GEMINI_REDIRECT_URIS` | The exact redirect addresses Google's console shows, separated by spaces. |

Set each with `npx --yes wrangler@4.176.0 secret put NAME --name screenfry-mcp`. Deploys keep them.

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

**Chrome is woken by push.** After linking, Chrome asks Google's push service (`fcm.googleapis.com`) for an address and gives it to the Worker (`/v1/browser/push`). For each change the Worker sends an empty, signed message there. Chrome then pulls, applies and acknowledges as usual, even if its background had stopped. It needs no extra permission in Chrome 159, although Google's documentation asks for `notifications`. Silent push needs Chrome 121.

Google can refuse a new address for the first half minute. So until a push has actually arrived, Chrome keeps one `/v1/browser/wait` request open for up to 24 seconds at a time, and it keeps doing so if push never works. After that it checks only every five minutes and on startup, in case a wake-up got lost. If the Worker learns that an address is dead, it drops it, and Chrome signs up again at its next check. The Worker makes its signing key on first use and keeps it in D1. There is nothing to set up.

**Safari checks every 30 seconds** while an assistant is linked, the shortest alarm it allows. Extensions and Workers of different versions work together. Deploy the Worker first, then update the extension.

An edit answers immediately with `pending`, before any browser has checked in, and asks the assistant to call `get_request_status` for the result. ChatGPT may keep old tool descriptions until the connector is refreshed. A status of `applied` confirms a local save, not continuous enforcement if the extension is later disabled. `password` and `permission` mean a browser needs local action. `conflict`, `expired`, `disconnected` and `superseded` stop delivery. A browser can already have fetched a change before a replacement or revocation arrives. An offline disconnect forgets its credential immediately. To stop the server queue as well, revoke in the assistant.

Set the Worker variable `WRITES_ENABLED` to `false` and deploy the change to pause edits and pulls of pending work. For a CLI deployment use `SCREENFRY_PAUSE_WRITES=1 npm --prefix worker run deploy`. A normal deployment enables writes again. Status and disconnection still work. Pending work resumes when writes return unless it has expired. Roll back code using the Worker’s previous version, retaining D1. Restoring old authentication data could reactivate a grant. Avoid restoring a database without invalidating credentials and reconciling revision counters first.

Use aggregate Workers metrics for requests, CPU and errors. For delivery timing and outcomes run the following in the dedicated D1 console. Avoid request tracing, raw bodies, URL logs, exporting the database or adding analytics.

```sql
SELECT browser, status, count(*) AS deliveries,
       round(avg(acknowledged_at - created_at) / 1000, 1) AS seconds_to_report
FROM deliveries JOIN requests USING(revision)
GROUP BY browser, status;
```

### Capacity

With a browser open eight hours a day, Chrome makes about 100 requests a day through push and Safari about 960. The [Workers Free allowance](https://developers.cloudflare.com/workers/platform/pricing/) of 100,000 a day covers about 1,000 such Chrome browsers or 100 Safari browsers, before pairing and tool traffic. A Chrome that push can't reach makes about 1,700. Each browser counts separately. Check shared account use, CPU and [D1 reads and writes](https://developers.cloudflare.com/d1/platform/pricing/) before expanding. Empty checks do no D1 writes. Going over the daily limit stops the service for everyone, so watch usage and move to Workers Paid (from $5 a month, with 10 million requests a month, then $0.30 per million) before then.

## Test cases

Run these in fresh test profiles before a release or submission.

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
