import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.ts";
import { CHATGPT, issue, oauth, pair } from "./auth-fixture.ts";
import { cleanupAuth } from "../src/auth.ts";
import { type Env, first, rows, run } from "../src/db.ts";

const issuer = "https://worker.test";
const google = "https://oauth-redirect.googleusercontent.com/r/our-project";
const claude = "https://claude.ai/api/mcp/auth_callback";
const local = "http://127.0.0.1:8222/callback";
async function devices() {
  const env = fixture();
  await run(env, "INSERT INTO installations(id,browser) VALUES('c','chrome'),('s','safari'),('other','chrome')");
  return env;
}

async function newClient(env: Env, redirect = CHATGPT, method = "none") {
  const test = oauth(env, issuer, redirect);
  const result = await test.register(method);
  assert.equal(result.status, 201);
  const { client_id, client_secret } = (await result.json()) as Record<string, string>;
  return { test, client: client_id, secret: client_secret };
}

function authCode(response: Response) {
  assert.equal(response.status, 303);
  return new URL(response.headers.get("location")!).searchParams.get("code")!;
}

test("discovery, redirect allowlists and exact issuer/client/redirect binding", async () => {
  const env = fixture(),
    { test, client } = await newClient(env);
  const metadata = (await (
    await test.send("/.well-known/oauth-authorization-server")
  ).json()) as Record<string, unknown>;
  assert.equal(metadata.issuer, issuer);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  for (const path of [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
  ]) {
    const resource = (await (await test.send(path)).json()) as Record<string, unknown>;
    assert.equal(resource.resource, issuer + "/mcp");
  }
  for (const uri of [
    CHATGPT + "?next=other",
    CHATGPT + "/../foo",
    local,
    google,
    "https://chatgpt.com.evil.example/connector_platform_oauth_redirect",
  ])
    assert.equal((await test.register("none", uri)).status, 400);
  env.TEST_REDIRECT_URI = "https://untrusted.example";
  assert.equal((await test.register("none", env.TEST_REDIRECT_URI)).status, 400);
  env.TEST_REDIRECT_URI = local;
  env.GEMINI_REDIRECT_URIS = google;
  assert.equal((await test.register("none", local)).status, 201);
  assert.equal((await test.register("none", google.replace("our-project", "theirs"))).status, 400);
  assert.equal((await test.start(client, { redirect_uri: google })).status, 400);
  assert.equal((await oauth(env, "https://other.example").start(client)).status, 400);
  for (const bad of [
    { code_challenge_method: "plain" },
    { resource: issuer },
    { scope: "openid" },
  ] as Record<string, string>[]) {
    const failed = await test.start(client, bad);
    const callback = new URL(failed.headers.get("location")!);
    assert.equal(callback.searchParams.get("error"), "invalid_request");
    assert.equal(callback.searchParams.get("iss"), issuer);
    assert.equal(callback.searchParams.get("state"), "abc+&/");
  }
});

test("Claude connects as a public client beside ChatGPT and rotates its refresh token", async () => {
  const env = await devices();
  const chatgpt = await pair(env, { chrome: "c" });
  const { test: flow, client } = await newClient(env, claude);
  for (const uri of [
    claude + "/",
    claude + "?next=other",
    "https://claude.ai.evil.example/api/mcp/auth_callback",
  ])
    assert.equal((await flow.register("none", uri)).status, 400);
  const { html, approve } = await (await flow.begin(client)).review(await issue(env, "c"));
  assert.match(html, /Allow Claude to manage restrictions in Chrome\?/);
  const approval = await approve();
  assert.ok(approval.headers.get("location")!.startsWith(claude + "?"));
  const response = await flow.exchange(client, authCode(approval));
  assert.equal(response.status, 200);
  const tokens = (await response.json()) as Record<string, string>;
  assert.ok(await flow.check(tokens.access_token));
  // A separate assistant's connection on the same browser stays in place.
  assert.ok(await flow.check(chatgpt.access));
  const grants = await rows<{ assistant: string }>(env, "SELECT assistant FROM grants ORDER BY assistant");
  assert.deepEqual(
    grants.map((g) => g.assistant),
    ["ChatGPT", "Claude"],
  );
  const renewed = await flow.refresh(client, tokens.refresh_token);
  assert.equal(renewed.status, 200);
  const next = (await renewed.json()) as Record<string, string>;
  assert.notEqual(next.refresh_token, tokens.refresh_token);
  assert.ok(await flow.check(next.access_token));
});

test("a code preview requires the same browser session, then affirmative consent", async () => {
  const env = await devices(),
    { test, client } = await newClient(env);
  const code = await issue(env, "c"),
    second = await issue(env, "s");
  const { submit, review } = await test.begin(client);
  const fields = { action: "review", chrome: code };
  assert.equal((await submit(fields, { cookie: "" })).status, 403);
  assert.equal((await submit(fields, { origin: "https://other.example" })).status, 403);
  assert.equal((await submit({ action: "approve" })).status, 400);
  assert.equal((await submit({ ...fields, safari: code })).status, 400);
  assert.equal((await submit({ ...fields, safari: await issue(env, "other") })).status, 400);
  const { html, approve } = await review(code, second);
  assert.match(html, /ChatGPT/);
  assert.match(html, /Chrome and Safari/);
  assert.ok(!html.includes(code) && !html.includes(second) && !html.includes("<script"));
  assert.equal((await submit({ action: "approve" })).status, 400);
  assert.deepEqual(await rows(env, "SELECT * FROM grants"), []);
  const result = await approve();
  assert.equal(result.status, 303);
  assert.equal((await approve()).status, 400);
  assert.deepEqual(
    (await rows<{ installation_id: string }>(env, "SELECT installation_id FROM pairing")).map(
      (r) => r.installation_id,
    ),
    ["other"],
  );
  assert.deepEqual(await rows(env, "SELECT * FROM grants"), []);
  const retry = await test.begin(client);
  assert.equal((await retry.submit(fields)).status, 400);
});

test("invalid, expired, expired-during-consent and cancelled pairings never grant access", async () => {
  const env = await devices(),
    { test, client } = await newClient(env);
  const { submit, review } = await test.begin(client);
  const code = await issue(env, "c");
  const invalid = await submit({ action: "review", chrome: "0000-xxxx-0000" });
  assert.equal(invalid.status, 400);
  const expired = await issue(env, "s", Date.now() - 1);
  assert.equal((await submit({ action: "review", chrome: expired })).status, 400);
  await cleanupAuth(env, Date.now());
  const second = await issue(env, "s");
  const { approve } = await review(code, second);
  await run(env, "UPDATE pairing SET expires_at=1 WHERE installation_id='s'");
  assert.equal((await approve()).status, 400);
  assert.ok(await first(env, "SELECT 1 FROM pairing WHERE installation_id='c'"));
  const cancel = await test.begin(client);
  const denial = await cancel.submit({ action: "cancel" });
  const back = new URL(denial.headers.get("location")!);
  assert.equal(back.searchParams.get("error"), "access_denied");
  assert.equal(back.searchParams.get("iss"), issuer);
  assert.equal((await cancel.submit({ action: "review", chrome: code })).status, 400);
  assert.deepEqual(await rows(env, "SELECT * FROM grants"), []);
});

test("only one of two browsers reviewing the same code can redeem it", async () => {
  const env = await devices(),
    { test, client } = await newClient(env);
  const code = await issue(env, "c");
  const a = await (await test.begin(client)).review(code);
  const b = await (await test.begin(client)).review(code);
  const responses = await Promise.all([a.approve(), b.approve()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [303, 400]);
});

test("a failed code guessing burst is throttled", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const env = await devices(),
    { test, client } = await newClient(env);
  const { submit } = await test.begin(client);
  const attempt = () => submit({ action: "review", chrome: "FAFA-FAFA-FAFA" });
  for (let n = 0; n < 12; n++) assert.equal((await attempt()).status, 400);
  assert.equal((await attempt()).status, 429);
});

test("PKCE, authority, client, grant, browser and resource isolation through refresh and revoke", async () => {
  const env = await devices(),
    { test, client } = await newClient(env),
    other = await newClient(env);
  const consent = await (await test.begin(client)).review(await issue(env, "c"));
  const code = authCode(await consent.approve());
  assert.equal((await test.exchange(client, code, { code_verifier: "a".repeat(64) })).status, 400);
  assert.equal((await test.exchange(other.client, code)).status, 400);
  assert.equal((await test.exchange(client, code, { resource: issuer })).status, 400);
  assert.equal((await test.exchange(client, code, { redirect_uri: google })).status, 400);
  const accepted = await test.exchange(client, code);
  assert.equal(accepted.status, 200);
  assert.equal((await test.exchange(client, code)).status, 400);
  const { access_token, refresh_token } = (await accepted.json()) as Record<string, string>;
  assert.equal(await test.check(refresh_token), null);
  assert.equal(await test.check(access_token, "https://other.example/mcp"), null);
  const grant = await test.check(access_token);
  assert.ok(grant);
  await run(env, "UPDATE grants SET access_until=1 WHERE id=?", grant);
  assert.equal(await test.check(access_token), null);
  assert.equal((await test.refresh(other.client, refresh_token)).status, 400);
  const renewed = await test.refresh(client, refresh_token);
  assert.equal(renewed.status, 200);
  const fresh = (await renewed.json()) as Record<string, string>;
  assert.notEqual(fresh.refresh_token, refresh_token);
  assert.equal(await test.check(fresh.access_token), grant);
  assert.equal(
    (await test.post("/revoke", { client_id: other.client, token: fresh.access_token })).status,
    200,
  );
  assert.equal(await test.check(fresh.access_token), grant);
  assert.equal(
    (await test.post("/revoke", { client_id: client, token: fresh.refresh_token })).status,
    200,
  );
  assert.equal(await test.check(fresh.access_token), null);
  assert.equal((await test.refresh(client, fresh.refresh_token)).status, 400);
  assert.deepEqual(await rows(env, "SELECT * FROM grant_links"), []);
});

test("Gemini confidential clients use authenticated refresh and revocation", async () => {
  const env = await devices();
  env.GEMINI_REDIRECT_URIS = google;
  const { test, client, secret } = await newClient(env, google, "client_secret_post");
  const review = await (await test.begin(client)).review(await issue(env, "s"));
  assert.match(review.html, /Gemini/);
  const code = authCode(await review.approve());
  assert.equal((await test.exchange(client, code)).status, 401);
  // The Connected Apps authorization exchange can omit RFC 8707 resource
  // and the OAuth 2.0 redirect echo. Its issuer and sole resource stay fixed.
  const response = await test.post("/token", {
    grant_type: "authorization_code",
    code,
    client_id: client,
    client_secret: secret,
    code_verifier: test.verifier,
  });
  assert.equal(response.status, 200);
  const { refresh_token, access_token } = (await response.json()) as Record<string, string>;
  assert.ok(await test.check(access_token));
  assert.equal((await test.refresh(client, refresh_token, { client_secret: "oops" })).status, 401);
  const next = await test.refresh(client, refresh_token, { client_secret: secret });
  const refreshed = (await next.json()) as Record<string, string>;
  assert.equal(refreshed.refresh_token, refresh_token);
  assert.notEqual(refreshed.access_token, access_token);
  await test.post("/revoke", { client_id: client, client_secret: secret, token: refresh_token });
  assert.equal(await test.check(refreshed.access_token), null);
});

test("Basic credentials stay out of form fields and public refresh reuse invalidates the family", async () => {
  const env = await devices();
  const { test, client, secret } = await newClient(env, CHATGPT, "client_secret_basic");
  const consent = await (await test.begin(client)).review(await issue(env, "c"));
  const code = authCode(await consent.approve());
  assert.equal((await test.exchange(client, code, { client_secret: secret })).status, 401);
  const headers = { authorization: "Basic " + btoa(client + ":" + secret) };
  assert.equal((await test.exchange(client, code, {}, headers)).status, 200);
  const other = await pair(env, { safari: "s" });
  const next = await test.refresh(other.client, other.refresh);
  const current = (await next.json()) as Record<string, string>;
  assert.ok(await test.check(current.access_token));
  assert.equal((await test.refresh(other.client, other.refresh)).status, 400);
  assert.equal(await test.check(current.access_token), null);
});

test("re-pair replaces only the matching assistant and installation, and cleanup ends idle grants", async () => {
  const env = await devices();
  const original = await pair(env, { chrome: "c", safari: "s" });
  env.TEST_REDIRECT_URI = local;
  const { test, client } = await newClient(env, local);
  const { approve } = await (await test.begin(client)).review(await issue(env, "c"));
  const alt = await test.exchange(client, authCode(await approve()));
  const { access_token } = (await alt.json()) as Record<string, string>;
  const replacement = await pair(env, { chrome: "c" });
  assert.ok(await test.check(access_token));
  assert.ok(await test.check(original.access));
  assert.ok(await test.check(replacement.access));
  assert.equal(
    (
      await rows(
        env,
        "SELECT 1 FROM grant_links WHERE grant_id=? AND installation_id='c'",
        original.grant,
      )
    ).length,
    0,
  );
  await run(env, "DELETE FROM installations WHERE id='s'");
  assert.equal(await test.check(original.access), null);
  assert.ok(await test.check(replacement.access));
  await cleanupAuth(env, Date.now() + 91 * 86400_000);
  assert.equal(await test.check(replacement.access), null);
  assert.equal(await test.check(access_token), null);
});

test("the connection page names a box for each browser, explains mistakes and accepts swapped codes", async () => {
  const env = await devices(),
    { test, client } = await newClient(env);
  const page = await (await test.start(client)).text();
  for (const name of ["Chrome", "Safari"]) {
    assert.ok(page.includes(`<label>${name} code`));
    assert.ok(page.includes(`In ${name}, open ScreenFry → Settings → AI assistants → Get ${name} code.`));
    assert.ok(page.includes(`name="${name.toLowerCase()}"`));
  }
  const chrome = await issue(env, "c"),
    safari = await issue(env, "s");
  const { submit, review } = await test.begin(client);
  const rejected = async (fields: Record<string, string>, message: RegExp) => {
    const response = await submit({ action: "review", ...fields });
    assert.equal(response.status, 400);
    const html = await response.text();
    assert.match(html, message);
    assert.ok(!html.includes(chrome) && !html.includes(safari));
  };
  await rejected({}, /Enter a Chrome code, a Safari code or both/);
  await rejected({ safari: "<b>" }, /Check the Safari code/);
  await rejected({ chrome, safari: "0000-0000-0000" }, /One of these codes is wrong/);
  await rejected({ chrome, safari: chrome }, /Both boxes have the same code/);
  await rejected({ chrome, safari: await issue(env, "other") }, /Both codes came from Chrome/);
  assert.match((await review(safari, chrome)).html, /in Chrome and Safari\?/);
  const only = await (await test.begin(client)).submit({ action: "review", safari });
  assert.match(await only.text(), /in Safari\?/);
});

test("one Google client registers all its exact callbacks and each flow keeps its own", async () => {
  const env = await devices();
  const sandbox = google.replace("oauth-redirect", "oauth-redirect-sandbox");
  env.GEMINI_REDIRECT_URIS = google + " " + sandbox;
  const base = oauth(env, issuer, google);
  const register = (redirect_uris: unknown) =>
    base.send("/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris, token_endpoint_auth_method: "client_secret_post" }),
    });
  for (const uris of [[], [google, CHATGPT], [CHATGPT, claude], [google, google + "x"], "x", [google, 1]])
    assert.equal((await register(uris)).status, 400);
  const response = await register([google, sandbox]);
  assert.equal(response.status, 201);
  const { client_id: client, client_secret } = (await response.json()) as Record<string, string>;
  const test = oauth(env, issuer, sandbox);
  assert.equal((await base.start(client, { redirect_uri: google + " " + sandbox })).status, 400);
  assert.equal((await base.start(client, { redirect_uri: CHATGPT })).status, 400);
  const approval = await (await (await test.begin(client)).review(await issue(env, "c"))).approve();
  assert.ok(approval.headers.get("location")!.startsWith(sandbox + "?"));
  const code = authCode(approval);
  assert.equal((await base.exchange(client, code, { client_secret })).status, 400);
  const tokens = await test.exchange(client, code, { client_secret });
  assert.equal(tokens.status, 200);
  const { access_token } = (await tokens.json()) as Record<string, string>;
  assert.ok(await test.check(access_token));
});

test("the review code links only fresh simulated browsers, and only while it is configured", async () => {
  const env = await devices(),
    { test, client } = await newClient(env);
  const code = "ABCD-EF01-2345";
  const attempt = async () => (await test.begin(client)).submit({ action: "review", chrome: code });
  assert.equal((await attempt()).status, 400);
  env.REVIEW_CODE = "short";
  assert.equal((await attempt()).status, 400);
  env.REVIEW_CODE = code;
  const grants = [];
  for (let i = 0; i < 2; i++) {
    const { html, approve } = await (await test.begin(client)).review(code, code);
    assert.match(html, /only simulated browsers/);
    assert.match(html, /in Chrome and Safari\?/);
    const tokens = await test.exchange(client, authCode(await approve()));
    grants.push(await test.check(((await tokens.json()) as Record<string, string>).access_token));
  }
  assert.ok(grants[0] && grants[1] && grants[0] !== grants[1]);
  const links = await rows<{ id: string }>(env, "SELECT installation_id id FROM grant_links");
  assert.equal(new Set(links.map((l) => l.id)).size, 4);
  assert.ok(links.every((l) => /^simulated-[a-f0-9]{64}$/.test(l.id)));
  const real = await (await test.begin(client)).review(await issue(env, "c"));
  assert.doesNotMatch(real.html, /simulated/);
  const mixed = await (await test.begin(client)).review(code, await issue(env, "s"));
  assert.match(mixed.html, /The other is real and will change/);
});
