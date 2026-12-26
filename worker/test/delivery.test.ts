import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import worker from "../src/index.ts";
import { first, random, run, type Env } from "../src/db.ts";
import { retention } from "../src/delivery.ts";
import { pair } from "./auth-fixture.ts";
import { fixture } from "./fixture.ts";
import type { Delivery } from "../../packages/shared-types/src/assistant.ts";

const base = "https://worker.test";
const limit = { site: "instagram", minutes: 20 };
function post(env: Env, path: string, token: string, body: unknown, headers = {}) {
  return worker.fetch(
    new Request(base + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    env,
  );
}
async function client(env: Env, two = false) {
  const chrome = random(),
    safari = random();
  const browser = (token: string, action: string, args: object = {}) =>
    post(env, "/v1/browser/" + action, token, args);
  async function code(browserToken: string, kind: string) {
    const response = await browser(browserToken, "pair", { browser: kind });
    assert.equal(response.status, 200);
    return ((await response.json()) as { code: string }).code;
  }
  const { access, grant } = await pair(env, {}, base, {
    chrome: await code(chrome, "chrome"),
    safari: two ? await code(safari, "safari") : undefined,
  });
  let id = 0;
  const rpc = (method: string, params: object = {}, headers = {}) =>
    post(env, "/mcp", access, { jsonrpc: "2.0", id: ++id, method, params }, headers);
  async function call(name: string, args: object = {}) {
    const response = await rpc("tools/call", { name, arguments: args });
    assert.equal(response.status, 200);
    const { result } = (await response.json()) as {
      result: {
        isError?: boolean;
        content: { text: string }[];
        structuredContent: {
          requestId: string;
          results: { browser: string; status: string }[];
          browsers: string[];
        };
      };
    };
    return result;
  }
  const pull = async (token = chrome) => {
    const response = await browser(token, "pull");
    assert.equal(response.status, 200);
    return ((await response.json()) as { changes: Delivery[] }).changes;
  };
  const ack = (token: string, { revision, requestId }: Delivery, status: string) =>
    browser(token, "ack", { revision, requestId, status });
  return { chrome, safari, grant, browser, rpc, call, pull, ack };
}

test("Streamable HTTP authenticates discovery and tools, rejects cross-origin and malformed inputs", async () => {
  const env = fixture();
  const challenge = await worker.fetch(new Request(base + "/mcp"), env);
  assert.equal(challenge.status, 401);
  assert.match(challenge.headers.get("www-authenticate")!, /oauth-protected-resource\/mcp/);
  assert.equal((await worker.fetch(new Request("http://example.org/mcp"), env)).status, 400);
  const { rpc, chrome } = await client(env);
  assert.equal((await post(env, "/mcp", chrome, {})).status, 401);
  assert.equal((await rpc("tools/list", {}, { origin: "https://untrusted.test" })).status, 403);
  assert.equal((await rpc("tools/list", { padding: "x".repeat(16400) })).status, 413);
  assert.equal((await rpc("tools/list", {}, { "Mcp-Method": "tools/call" })).status, 400);
  const initialized = await rpc("initialize", { protocolVersion: "2025-06-18" });
  assert.match(await initialized.text(), /"protocolVersion":"2025-06-18"/);
  const version = "2026-07-28";
  const modern = await rpc(
    "server/discover",
    {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
    { "MCP-Protocol-Version": version, "Mcp-Method": "server/discover" },
  );
  assert.match(await modern.text(), /"supportedVersions"/);
  type Listed = {
    name: string;
    title: string;
    annotations: Record<string, unknown>;
    outputSchema: { type: string; required: string[] };
  };
  const { result } = (await (await rpc("tools/list")).json()) as { result: { tools: Listed[] } };
  for (const tool of result.tools) {
    assert.ok(tool.title && tool.outputSchema.type === "object" && tool.outputSchema.required.length);
    for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"])
      assert.equal(typeof tool.annotations[hint], "boolean");
  }
  assert.deepEqual(
    result.tools.map((t) => t.name),
    [
      "list_browsers",
      "get_request_status",
      "set_daily_limit",
      "remove_daily_limit",
      "set_block_schedule",
      "remove_block_schedule",
    ],
  );
});

test("the ScreenFry icon reaches clients when they connect and matches the extension's", async () => {
  const env = fixture();
  const { rpc } = await client(env);
  const packaged = (size: number) =>
    readFileSync(new URL(`../../apps/extension/public/icons/icon-${size}.png`, import.meta.url));
  const reply = (await (await rpc("initialize", { protocolVersion: "2025-11-25" })).json()) as {
    result: { serverInfo: { title: string; icons: { src: string }[] } };
  };
  const { title, icons } = reply.result.serverInfo;
  assert.equal(title, "ScreenFry");
  assert.ok(icons[0].src.length < 10_000);
  assert.deepEqual(Buffer.from(icons[0].src.split(",")[1], "base64"), packaged(64));
  for (const url of [icons[1].src, base + "/favicon.ico", base + "/favicon.png"]) {
    const response = await worker.fetch(new Request(url), env);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), packaged(128));
  }
  assert.doesNotMatch(await (await rpc("tools/list")).text(), /base64/);
});

test("missing targets and ambiguous or malformed changes never edit a different browser", async () => {
  const { call, pull } = await client(fixture());
  for (const browser of ["both", "safari", "firefox", ""]) {
    const response = await call("set_daily_limit", { ...limit, browser });
    assert.ok(response.isError);
    if (browser === "safari") assert.match(response.content[0].text, /connect/i);
  }
  for (const args of [
    { ...limit, site: "elsewhere" },
    { ...limit, password: "refused" },
    ...[-1, 1.25, 1441, null, "20"].map((minutes) => ({ ...limit, minutes })),
  ])
    assert.ok((await call("set_daily_limit", args)).isError);
  const days = { site: "x", days: [1, 2, 3], start_minute: 540, end_minute: 1020 };
  for (const args of [
    days,
    { ...days, time_zone: "not-a-zone" },
    { ...days, time_zone: "UTC", days: [1, 1] },
    { ...days, time_zone: "UTC", end_at: "2099-01-01T12:00:00Z" },
    { site: "x", start_at: "2099-02-31T13:00:00Z", end_at: "2099-03-04T13:00:00Z" },
  ])
    assert.ok((await call("set_block_schedule", args)).isError);
  assert.deepEqual(await pull(), []);
});

test("operation retries, independent targets, supersession and late acknowledgements", async () => {
  const env = fixture();
  const { pull, call, ack, chrome, safari } = await client(env, true);
  const args = { ...limit, browser: "both", operation_id: crypto.randomUUID() };
  const old = (await call("set_daily_limit", args)).structuredContent;
  const [original] = await pull();
  await ack(safari, original, "password");
  const latest = (await call("remove_daily_limit", { site: limit.site, browser: "safari" }))
    .structuredContent;
  await ack(safari, original, "applied");
  const retry = (await call("set_daily_limit", args)).structuredContent;
  assert.equal(old.requestId, retry.requestId);
  assert.deepEqual(retry.results, [
    { browser: "chrome", status: "pending" },
    { browser: "safari", status: "superseded" },
  ]);
  assert.equal((await pull(safari))[0].requestId, latest.requestId);
  await ack(chrome, original, "applied");
  await ack(chrome, original, "password");
  assert.deepEqual(await pull(), []);
  const row = await first(
    env,
    `SELECT 1 FROM deliveries WHERE revision=? AND
    (payload IS NOT NULL OR installation_id IS NOT NULL OR restriction IS NOT NULL OR expires_at IS NOT NULL)`,
    original.revision,
  );
  assert.equal(row, null);
});

test("a status check waits for a browser that is about to confirm", async (t) => {
  const { call, pull, ack, chrome } = await client(fixture());
  const edit = await call("set_daily_limit", limit);
  const { requestId } = edit.structuredContent;
  assert.deepEqual(edit.structuredContent.results, [{ browser: "chrome", status: "pending" }]);
  assert.match(edit.content[0].text, /Call get_request_status/);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answered = false;
  const check = call("get_request_status", { request_id: requestId }).finally(() => (answered = true));
  const advance = async () => {
    // Let the pending queries finish so the next timer exists before moving the clock.
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(2000);
    await new Promise((resolve) => setImmediate(resolve));
  };
  await advance();
  await advance();
  assert.equal(answered, false);
  await ack(chrome, (await pull())[0], "applied");
  await advance();
  assert.deepEqual((await check).structuredContent.results, [{ browser: "chrome", status: "applied" }]);
});

test("a status check stops waiting when a browser stays away or edits are paused", async (t) => {
  const env = fixture();
  const { call } = await client(env);
  const { requestId } = (await call("set_daily_limit", limit)).structuredContent;
  const args = { request_id: requestId };
  const pending = [{ browser: "chrome", status: "pending" }];

  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answered = false;
  const check = call("get_request_status", args).finally(() => (answered = true));
  let waits = 0;
  for (; !answered && waits < 30; waits++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(2000);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(waits >= 20 && waits <= 21, `stopped after ${waits} waits`);
  const late = await check;
  assert.deepEqual(late.structuredContent.results, pending);
  assert.match(late.content[0].text, /Not confirmed yet/);

  // With the clock frozen, these only finish if they answer without waiting.
  env.WRITES_ENABLED = "false";
  assert.deepEqual((await call("get_request_status", args)).structuredContent.results, pending);
  env.WRITES_ENABLED = "true";
  await run(env, "UPDATE requests SET created_at=?", Date.now() - 200_000);
  assert.deepEqual((await call("get_request_status", args)).structuredContent.results, pending);
});

test("a held check-in answers on a new edit, a lost grant or its time limit", async (t) => {
  const env = fixture();
  const { call, pull, ack, browser, chrome, grant } = await client(env);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  async function hold(during?: () => Promise<unknown>) {
    let answered = false;
    const held = browser(chrome, "wait").finally(() => (answered = true));
    let polls = 0;
    for (; !answered && polls < 30; polls++) {
      await settle();
      if (polls === 2) await during?.();
      t.mock.timers.tick(2000);
      await settle();
    }
    const response = await held;
    assert.equal(response.status, 200);
    return { polls, body: await response.json() };
  }
  const quiet = await hold();
  assert.deepEqual(quiet.body, { ready: false });
  assert.ok(quiet.polls >= 12 && quiet.polls <= 13, `held for ${quiet.polls} polls`);

  // The prompt itself carries no change. Work the user must unlock is not a new prompt.
  const edited = await hold(() => call("set_daily_limit", limit));
  assert.deepEqual(edited.body, { ready: true });
  assert.ok(edited.polls <= 4);
  await ack(chrome, (await pull())[0], "password");
  assert.equal((await pull()).length, 1);
  assert.deepEqual((await hold()).body, { ready: false });

  // Paused edits hold for the full time, so a browser never asks again at once.
  await call("set_daily_limit", { ...limit, minutes: 30 });
  env.WRITES_ENABLED = "false";
  assert.deepEqual((await hold()).body, { ready: false });
  env.WRITES_ENABLED = "true";
  assert.deepEqual((await hold()).body, { ready: true });

  await ack(chrome, (await pull())[0], "applied");
  const revoked = await hold(() => browser(chrome, "revoke", { grantId: grant }));
  assert.deepEqual(revoked.body, { ready: true });
  assert.equal((await browser(random(), "wait")).status, 401);
  assert.equal((await browser(chrome, "wait", { extra: 1 })).status, 400);
});

test("a reviewer's simulated browser confirms at once and real browsers never do", async () => {
  const env = fixture();
  env.REVIEW_CODE = "ABCD-EF01-2345";
  const { access } = await pair(env, {}, base, { chrome: env.REVIEW_CODE });
  const real = await client(env);
  const call = async (name: string, args: object) => {
    const response = await post(env, "/mcp", access, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    });
    return ((await response.json()) as { result: { structuredContent: { results: unknown[] } } }).result
      .structuredContent;
  };
  assert.deepEqual((await call("set_daily_limit", limit)).results, [
    { browser: "chrome", status: "applied" },
  ]);
  assert.deepEqual((await call("remove_daily_limit", { site: "instagram" })).results, [
    { browser: "chrome", status: "applied" },
  ]);
  assert.deepEqual(await real.pull(), []);
  assert.deepEqual((await real.call("set_daily_limit", limit)).structuredContent.results, [
    { browser: "chrome", status: "pending" },
  ]);
});

test("a second grant cannot see receipts, read pending edits or forge delivery", async () => {
  const env = fixture();
  const alice = await client(env),
    bob = await client(env);
  const { requestId } = (await alice.call("set_daily_limit", limit)).structuredContent;
  const [change] = await alice.pull();
  assert.deepEqual(await bob.pull(), []);
  await bob.ack(bob.chrome, change, "applied");
  await bob.browser(bob.chrome, "revoke", { grantId: alice.grant });
  assert.deepEqual(await alice.pull(), [change]);
  assert.ok((await bob.call("get_request_status", { request_id: requestId })).isError);
  assert.equal((await bob.browser(random(), "pull")).status, 401);
  assert.equal((await bob.browser(bob.chrome, "pair", { browser: "safari" })).status, 400);
});

test("revocation, pause, unavailable host access, expiry and retention", async () => {
  const env = fixture();
  const { call, pull, ack, browser, chrome, safari, grant } = await client(env, true);
  const { requestId } = (await call("set_daily_limit", limit)).structuredContent;
  await ack(chrome, (await pull())[0], "permission");
  await browser(safari, "revoke", { grantId: grant });
  assert.deepEqual(await pull(safari), []);
  env.WRITES_ENABLED = "false";
  assert.deepEqual(await pull(), []);
  assert.ok((await call("remove_daily_limit", { site: limit.site })).isError);
  const recent = (await call("get_request_status", { request_id: requestId })).structuredContent;
  assert.deepEqual(recent.results, [
    { browser: "chrome", status: "permission" },
    { browser: "safari", status: "disconnected" },
  ]);
  env.WRITES_ENABLED = "true";
  assert.equal((await pull()).length, 1);
  await run(env, "UPDATE deliveries SET expires_at=1 WHERE installation_id IS NOT NULL");
  await worker.scheduled({}, env);
  assert.equal(await first(env, "SELECT 1 FROM deliveries WHERE payload IS NOT NULL"), null);
  await run(env, "UPDATE requests SET created_at=?", Date.now() - retention - 1);
  await worker.scheduled({}, env);
  assert.equal(await first(env, "SELECT 1 FROM requests"), null);
  assert.equal(await first(env, "SELECT 1 FROM deliveries"), null);
});

test("verification files are absent by default and are served only at the configured paths", async () => {
  const env = fixture();
  const get = (path: string) => worker.fetch(new Request(base + "/.well-known/" + path), env);
  assert.equal((await get("openai-apps-challenge")).status, 404);
  assert.equal((await get("google-connected-apps")).status, 404);
  env.OPENAI_APPS_CHALLENGE = "synthetic-proof";
  env.GOOGLE_CONNECTED_APPS = '{"project":"fixture"}';
  assert.equal(await (await get("openai-apps-challenge")).text(), "synthetic-proof");
  assert.deepEqual(await (await get("google-connected-apps")).json(), { project: "fixture" });
});
