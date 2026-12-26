import assert from "node:assert/strict";
import { authenticate } from "../src/auth.ts";
import worker from "../src/index.ts";
import { type Env, hash, random, run } from "../src/db.ts";

export const CHATGPT = "https://chatgpt.com/connector_platform_oauth_redirect";
type Browsers = { chrome?: string; safari?: string };
type Fields = Record<string, string>;

export function oauth(env: Env, issuer = "https://worker.test", redirect = CHATGPT) {
  const check = (access: string, audience = issuer + "/mcp") =>
    authenticate(new Request(audience, { headers: { authorization: "Bearer " + access } }), env);
  return { ...oauthFlow((request) => worker.fetch(request, env), issuer, redirect), check };
}

export function oauthFlow(
  transport: (request: Request) => Promise<Response>,
  issuer: string,
  redirect = CHATGPT,
) {
  const resource = issuer + "/mcp";
  const send = (path: string, options?: RequestInit) => transport(new Request(issuer + path, options));
  const post = (path: string, data: Fields, headers: Fields = {}) =>
    send(path, { method: "POST", headers, body: new URLSearchParams(data) });
  const register = (method = "none", uri = redirect) =>
    send("/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: method }),
    });
  const verifier = random();
  async function start(client: string, fields: Fields = {}) {
    const challenge = Buffer.from(await hash(verifier), "hex").toString("base64url");
    return send(
      "/authorize?" +
        new URLSearchParams({
          client_id: client,
          redirect_uri: redirect,
          state: "abc+&/",
          response_type: "code",
          resource,
          code_challenge: challenge,
          code_challenge_method: "S256",
          ...fields,
        }),
    );
  }
  async function begin(client: string) {
    const response = await start(client);
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    const flow = nonce(await response.text());
    function submit(fields: Fields, headers: Fields = {}) {
      return post("/authorize", { flow, ...fields }, { cookie, origin: issuer, ...headers });
    }
    async function review(code: string, second = "") {
      const preview = await submit({ action: "review", chrome: code, safari: second });
      assert.equal(preview.status, 200);
      const html = await preview.text();
      const approved = nonce(html);
      assert.notEqual(flow, approved);
      return { html, approve: () => submit({ action: "approve", flow: approved }) };
    }
    return { submit, review };
  }
  function exchange(client: string, code: string, fields: Fields = {}, headers: Fields = {}) {
    return post(
      "/token",
      {
        grant_type: "authorization_code",
        code,
        resource,
        code_verifier: verifier,
        client_id: client,
        redirect_uri: redirect,
        ...fields,
      },
      headers,
    );
  }
  const refresh = (client: string, token: string, fields: Fields = {}) =>
    post("/token", {
      grant_type: "refresh_token",
      client_id: client,
      refresh_token: token,
      resource,
      ...fields,
    });
  return { register, start, begin, exchange, refresh, send, post, verifier };
}

function nonce(html: string) {
  const match = /name="flow" value="([a-f0-9]{64})"/.exec(html);
  assert.ok(match);
  return match[1];
}

export async function issue(env: Env, id: string, expires = Date.now() + 300_000) {
  const code = random().slice(0, 12).toUpperCase();
  await run(
    env,
    "INSERT INTO pairing(code_hash,installation_id,expires_at) VALUES(?,?,?)",
    await hash(code),
    id,
    expires,
  );
  return code.match(/.{4}/g)!.join("-");
}

export async function pair(
  env: Env,
  ids: Browsers,
  issuer = "https://worker.test",
  codes: Browsers = {},
) {
  const test = oauth(env, issuer);
  const entries: string[] = [];
  for (const kind of ["chrome", "safari"] as const) {
    if (codes[kind]) entries.push(codes[kind]);
    else if (ids[kind]) entries.push(await issue(env, ids[kind]));
  }
  const result = await pairWithCodes(test, issuer, entries);
  const grant = await test.check(result.access);
  assert.ok(grant);
  return { ...result, grant };
}

export async function pairWithCodes(test: ReturnType<typeof oauthFlow>, issuer: string, entries: string[]) {
  const registration = await test.register();
  assert.equal(registration.status, 201);
  const { client_id: client } = (await registration.json()) as { client_id: string };
  const { review } = await test.begin(client);
  const { approve } = await review(entries[0], entries[1]);
  const confirmation = await approve();
  assert.equal(confirmation.status, 303);
  const callback = new URL(confirmation.headers.get("location")!);
  assert.equal(callback.searchParams.get("iss"), issuer);
  assert.equal(callback.searchParams.get("state"), "abc+&/");
  const tokens = await test.exchange(client, callback.searchParams.get("code")!);
  assert.equal(tokens.status, 200);
  const { access_token: access, refresh_token: refresh } = (await tokens.json()) as {
    access_token: string;
    refresh_token: string;
  };
  return { access, refresh, client };
}
