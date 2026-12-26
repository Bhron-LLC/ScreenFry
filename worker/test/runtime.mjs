// Use a local Wrangler instance. Do not print credentials or follow the synthetic callback.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { random } from "../src/db.ts";
import { oauthFlow } from "./auth-fixture.ts";

const origin = "http://127.0.0.1:8787";
const transport = (request) =>
  fetch(request, { redirect: "manual", signal: AbortSignal.timeout(5000) });
const flow = oauthFlow(transport, origin);
for (let i = 0; i < 60; i++) {
  if ((await flow.send("/.well-known/oauth-authorization-server").catch(() => null))?.ok) break;
  if (i === 59) throw Error("Local Worker did not start");
  await delay(500);
}
async function send(path, token, body) {
  const response = await flow.send(path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-11-25",
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}
const icon = await flow.send("/icon.png");
assert.equal(icon.headers.get("content-type"), "image/png");
assert.ok((await icon.arrayBuffer()).byteLength > 1000);
const install = random();
const browser = (path, args = {}) => send("/v1/browser/" + path, install, args);
const { code } = await browser("pair", { browser: "chrome" });
const registration = await flow.register();
assert.equal(registration.status, 201);
const { client_id } = await registration.json();
const consent = await (await flow.begin(client_id)).review(code);
const approval = await consent.approve();
assert.equal(approval.status, 303);
const callback = new URL(approval.headers.get("location"));
const tokens = await flow.exchange(client_id, callback.searchParams.get("code"));
assert.equal(tokens.status, 200);
const { access_token } = await tokens.json();
let id = 0;
async function call(name, args) {
  const result = await send("/mcp", access_token, {
    jsonrpc: "2.0",
    id: ++id,
    method: "tools/call",
    params: { name, arguments: args },
  });
  assert.ok(result.result?.structuredContent, name);
  return result.result.structuredContent;
}
// Start the held check-in first. The edit that follows must answer it.
const held = browser("wait");
await delay(500);
const { requestId } = await call("set_daily_limit", { site: "instagram", minutes: 20 });
assert.deepEqual(await held, { ready: true });
const { changes } = await browser("pull");
assert.equal(changes.length, 1);
assert.equal(changes[0].requestId, requestId);
assert.equal(changes[0].change.minutes, 20);
await browser("ack", { requestId, revision: changes[0].revision, status: "applied" });
assert.deepEqual((await browser("pull")).changes, []);
const receipt = await call("get_request_status", { request_id: requestId });
assert.equal(receipt.results[0].status, "applied");
await browser("disconnect");
assert.equal(
  (await flow.send("/mcp", { headers: { authorization: "Bearer " + access_token } })).status,
  401,
);
console.log("Local Worker and D1 passed pairing, consent, PKCE, held check-in, delivery, receipt and disconnect.");
