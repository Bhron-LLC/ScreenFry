# Submitting ScreenFry to ChatGPT and Google

Requirements checked against OpenAI's and Google's docs on December 26, 2026. Check the linked pages again before submitting. Submit as Bhron, LLC, so the listings match the website and stores.

## Before either submission

1. The server is live at `https://screenfry-mcp.bhron.org` ([deploy](MCP.md#deploy)). Both companies verify this address.
2. The [privacy, terms and support pages](website/README.md) are live.
3. ScreenFry with **Settings → AI assistants** is released for Chrome and Safari. Users can't connect without it.
4. Cloudflare usage leaves room for new users, or the account is on the Workers Paid plan ([capacity](MCP.md#capacity)).
5. The review code is set (below) and the demo video is recorded.

## Reviewer access

Reviewers need a login that works at once. ScreenFry has no accounts, so the server has a private review code. Entering it in the Chrome box, the Safari box or both links **simulated** browsers that confirm changes at once. It never reaches a real browser, and the approval page says it's simulated.

Set 12 random hex digits as a Worker secret and keep them in a password manager. Don't put them in this repository, the plugin package or a chat:

```sh
openssl rand -hex 6 | tr a-f A-F
npx --yes wrangler@4.176.0 secret put REVIEW_CODE --name screenfry-mcp
```

Give reviewers these instructions in the private review form:

> ScreenFry has no accounts. When its connection page opens, enter the review code in both the Chrome code and Safari code boxes, choose Review access, then Allow access. This links simulated browsers, so you don't need to install anything, and changes are confirmed at once. To test with a real browser, install ScreenFry, open its Settings → AI assistants, choose Get Chrome code or Get Safari code and enter that code instead.

To turn it off, run `npx --yes wrangler@4.176.0 secret delete REVIEW_CODE --name screenfry-mcp`. Connections already made with it last until they're disconnected or unused for 90 days. Keep it available for later reviews.

## ChatGPT

[Submission](https://developers.openai.com/plugins/deploy/submission) · [errors](https://developers.openai.com/plugins/deploy/submission-errors) · [guidelines](https://developers.openai.com/plugins/plugin-guidelines)

1. In the OpenAI Platform organization that will own the listing, verify Bhron's business identity. An owner can submit, or give someone else the **Apps Management Write** permission.
2. Record a video of connecting and each tool, and add its link to `plugin/openai/plugin.json` as `extensions.com.openai.review.demo_recording_url`. Use synthetic settings. Don't show a review code or a code that still works.
3. Run `npm run plugin` and upload `dist/screenfry-chatgpt-plugin.zip`.
4. Verify the domain: set the token OpenAI shows with `npx --yes wrangler@4.176.0 secret put OPENAI_APPS_CHALLENGE --name screenfry-mcp`, then select **Verify Domain**.
5. Connect with the review code and run the tool scan. The redirect should be `https://chatgpt.com/connector_platform_oauth_redirect`, the only ChatGPT address the server accepts.
6. Enter the review code and instructions in **Review details**. Run all eight test cases, then submit.

If the form asks why each tool has its hints:

| Tool | Read-only | Destructive | Open world | Reason |
| --- | --- | --- | --- | --- |
| `list_browsers` | true | false | false | Only reads which of the user's own browsers are linked. |
| `get_request_status` | true | false | false | Only reads the delivery result of a change the user already asked for. |
| `set_daily_limit` | false | true | false | Replaces the user's existing daily limit for one website in their own browsers. |
| `remove_daily_limit` | false | true | false | Deletes the user's daily limit for one website in their own browsers. |
| `set_block_schedule` | false | true | false | Replaces the assistant's existing block for one website in the user's own browsers. |
| `remove_block_schedule` | false | true | false | Deletes the assistant's block for one website in the user's own browsers. |

Each tool acts only on the user's own linked browsers, so none is open world.

## Google (Gemini and Search)

[Overview](https://developers.google.com/connected-apps) · [steps](https://developers.google.com/connected-apps/gpc/perform-the-steps) · [OAuth](https://developers.google.com/connected-apps/mcp/oauth)

This is a preview. [Apply for access](https://connected.google.com/console/help/?apply) first. Google doesn't publish who it accepts or how long it takes. One app can be offered in both Gemini and Search: choose the products when you create the version.

1. Create the app as an **MCP server** in the **Productivity** category. Neither can be changed later.
2. Fill in the details below. Upload `plugin/openai/assets/icon.png` (512 × 512).
3. Enter `https://screenfry-mcp.bhron.org/mcp`. Verify the domain by setting the contents of Google's `google-connected-apps.json` as the secret `GOOGLE_CONNECTED_APPS`.
4. Copy all the redirect addresses the console shows into the secret `GEMINI_REDIRECT_URIS`, separated by spaces.
5. Create a client for Google. It prints a client ID and secret: enter them in the console as **Pre-registered** and keep them out of chats and this repository. A client with a secret keeps Google's connection stable, which its docs recommend.

   ```sh
   curl -sS https://screenfry-mcp.bhron.org/register -H 'content-type: application/json' \
     -d '{"redirect_uris":["ADDRESS 1","ADDRESS 2"],"token_endpoint_auth_method":"client_secret_post"}'
   ```
6. Sync the tools and add testers (`@gmail.com` accounts). Give your Google contact the review code and instructions.
7. Test in Gemini, send for review, then publish. After publishing, tool changes need a new version.

| Field | Text |
| --- | --- |
| Name | ScreenFry |
| Description | Set daily website limits and scheduled blocks in your own Chrome and Safari browsers. |
| Capabilities | Set or remove a daily time limit for a website · Schedule or remove a website block · Confirm that each browser applied a change |
| Example prompts | @ScreenFry limit Instagram to 20 minutes a day · @ScreenFry block X on weekdays from 9 am to 5 pm · Use ScreenFry to remove my YouTube limit in Chrome |
| Website | https://bhron.org/screenfry/ |
| Privacy policy | https://bhron.org/screenfry/privacy/ |
| Terms | https://bhron.org/screenfry/terms/ |

## Not settled by their docs

- Whether either company has extra rules for a hosted server that works with a browser extension. Tell reviewers plainly that ScreenFry must be installed.
- How long review takes.
- OpenAI's pages disagree on whether hint reasons are required, so they're ready above.
