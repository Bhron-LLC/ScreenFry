import { type Env, first, hash, json, random, rateLimit, rows, run, SIMULATED } from "./db.ts";

// One issuer, one resource and one indivisible permission per connection.
// No client-supplied names, logos, URLs or browser labels are rendered.
const SCOPE = "screenfry:manage";
const OPENAI = "https://chatgpt.com/connector_platform_oauth_redirect";
// Claude on the web, desktop and mobile. Claude Code uses a local port and is not accepted.
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const MINUTE = 60_000,
  ACCESS = 60 * MINUTE,
  IDLE = 90 * 24 * ACCESS;
const METHODS = ["none", "client_secret_post", "client_secret_basic"];
const GRANTS = ["authorization_code", "refresh_token"];
type Client = { id: string; redirect: string; method: string };
type Flow = { redirect: string; state: string; first_hash: string | null; second_hash: string | null };
type Assistant = "ChatGPT" | "Claude" | "Gemini" | "Test client";
const failure = (error = "invalid_request", status = 400) => json({ error }, status);

function assistant(env: Env, uri: unknown): Assistant | null {
  if (uri === OPENAI) return "ChatGPT";
  if (uri === CLAUDE) return "Claude";
  if (typeof uri !== "string") return null;
  // These hostnames are shared by many Google developer projects. Pin the
  // exact callbacks for this integration in addition to checking the host.
  if (
    env.GEMINI_REDIRECT_URIS?.split(/[\s,]+/).includes(uri) &&
    /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[ar]\/[\w-]+$/.test(uri)
  )
    return "Gemini";
  if (
    uri === env.TEST_REDIRECT_URI &&
    /^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\/[\w/-]*$/.test(uri)
  )
    return "Test client";
  return null;
}

/** Every callback of one client belongs to the same assistant, checked at registration. */
const clientApp = (env: Env, client: { redirect: string }) => assistant(env, client.redirect.split(" ")[0]);

function discovery(path: string, issuer: string) {
  if (
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp"
  )
    return json({
      resource: issuer + "/mcp",
      authorization_servers: [issuer],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ["header"],
    });
  if (path === "/.well-known/oauth-authorization-server")
    return json({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      registration_endpoint: issuer + "/register",
      revocation_endpoint: issuer + "/revoke",
      response_types_supported: ["code"],
      grant_types_supported: GRANTS,
      scopes_supported: [SCOPE],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
      token_endpoint_auth_methods_supported: METHODS,
      revocation_endpoint_auth_methods_supported: METHODS,
    });
}

async function register(request: Request, env: Env, issuer: string) {
  // Assistants register from shared addresses, so one address can stand for many people.
  if (!(await rateLimit(request, env, "register", 60))) return failure("slow_down", 429);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return failure("invalid_client_metadata");
  const meta = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const redirects = meta?.redirect_uris;
  const app = Array.isArray(redirects) ? assistant(env, redirects[0]) : null;
  if (!Array.isArray(redirects) || !app || redirects.some((uri) => assistant(env, uri) !== app))
    return failure("invalid_redirect_uri");
  const method = meta?.token_endpoint_auth_method ?? "client_secret_basic";
  const grants = meta?.grant_types ?? GRANTS;
  const responses = meta?.response_types ?? ["code"];
  if (
    typeof method !== "string" ||
    !METHODS.includes(method) ||
    !Array.isArray(grants) ||
    !grants.includes("authorization_code") ||
    grants.some((g) => !GRANTS.includes(g)) ||
    !Array.isArray(responses) ||
    responses.length !== 1 ||
    responses[0] !== "code" ||
    (meta?.scope !== undefined && meta.scope !== SCOPE)
  )
    return failure("invalid_client_metadata");
  const client_id = random(),
    secret = method === "none" ? null : random(),
    now = Date.now();
  await run(
    env,
    `INSERT INTO oauth_clients(id,issuer,redirect,method,secret_hash,created_at)
    VALUES (?,?,?,?,?,?)`,
    client_id,
    issuer,
    [...new Set(redirects)].join(" "),
    method,
    secret && (await hash(secret)),
    now,
  );
  return json(
    {
      client_id,
      client_id_issued_at: Math.floor(now / 1000),
      ...(secret && { client_secret: secret, client_secret_expires_at: 0 }),
      token_endpoint_auth_method: method,
      redirect_uris: redirects,
      scope: SCOPE,
      response_types: ["code"],
      grant_types: GRANTS,
    },
    201,
  );
}

function page(content: string, redirect: string, status = 200, cookie?: string) {
  return new Response(
    `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Connect ScreenFry</title><link rel="icon" href="/icon.png"><style>
    *{box-sizing:border-box}body{margin:0;padding:1rem;background:#f8f3ec;color:#261e18;
    display:grid;place-items:center;min-height:100svh;font:1rem/1.5 system-ui,sans-serif}
    main{max-width:30rem;padding:clamp(1.3rem,5vw,2.2rem);background:#fffdf9;border:1px solid #ebe2d7;
    border-radius:20px;box-shadow:0 12px 36px #3c23150d}
    strong{color:#b03b12}h1{font-size:1.65rem;letter-spacing:-.03em;line-height:1.2}
    label{display:block;margin:.8rem 0;padding:.9rem 1rem;border:1px solid #ebe2d7;border-radius:14px;font-weight:600}
    label span{display:block;font-size:.88rem;font-weight:400;color:#675a4f}input,button{font:inherit;border-radius:10px;padding:.7rem 1rem}
    input{width:100%;margin:.5rem 0 0;letter-spacing:.09em;border:1px solid #94867b}
    button{font-weight:600;border:0;color:white;background:#bd3f0d;cursor:pointer;margin:.2rem .3rem .2rem 0}
    button+button{color:#261e18;background:#f2ebe2}small{display:block;color:#675a4f;margin:1rem 0}
    </style></head><body><main><strong>ScreenFry</strong>${content}</main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "strict-origin",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${new URL(redirect).origin}`,
        ...(cookie && {
          "Set-Cookie": `__Host-screenfry=${cookie}; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=300`,
        }),
      },
    },
  );
}

function form(flow: string, content: string) {
  return `<form action="/authorize" method="post" autocomplete="off">
    <input type="hidden" name="flow" value="${flow}">${content}
    <button name="action" value="cancel" formnovalidate>Cancel</button></form>`;
}

const NAMES = { chrome: "Chrome", safari: "Safari" };
type Kind = keyof typeof NAMES;
const KINDS = Object.keys(NAMES) as Kind[];

function codes(flow: string, app: Assistant, error = "") {
  return `<h1>Connect ${app} to ScreenFry</h1>
    <p>Each browser has its own code. Connect one browser or both. Leave the other box empty if you use only one.</p>
    ${error ? `<p role="alert"><strong>${error}</strong></p>` : ""}
    ${form(
      flow,
      `${KINDS.map(
        (kind) => `<label>${NAMES[kind]} code
        <span>In ${NAMES[kind]}, open ScreenFry → Settings → AI assistants → Get ${NAMES[kind]} code.</span>
        <input name="${kind}" maxlength="16" spellcheck="false" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX"></label>`,
      ).join("")}
      <small>Codes last five minutes. Enter them only on this page, never in chat.</small>
      <button name="action" value="review">Review access</button>`,
    )}`;
}

function consent(flow: string, app: Assistant, browsers: Kind[], simulated: number) {
  const names = browsers.map((b) => NAMES[b]).join(" and ");
  return `<h1>Allow ${app} to manage restrictions in ${names}?</h1>
    ${simulated ? `<p><strong>Review connection.</strong> ${simulated === browsers.length ? "This links only simulated browsers. No real browser changes." : "One of these browsers is simulated. The other is real and will change."}</p>` : ""}
    <p>${app} can add, change or remove daily limits and assistant block schedules, see linked browsers and check delivery.</p>
    <p>Each browser keeps its own limits. Unlocked settings change automatically. Enter any settings password only in ScreenFry.</p>
    <p>This replaces the previous ${app} connection in ${names}. Disconnect anytime in ScreenFry settings.</p>
    <small>ScreenFry stores requested sites and changes until delivered, replaced, disconnected or expired, for up to 30 days. Delivery status stays for up to 30 days. Usage, browsing history, passwords and other settings stay on this device.</small>
    ${form(flow, '<button name="action" value="approve">Allow access</button>')}`;
}

function callback(issuer: string, redirect: string, state: string, result: Record<string, string>) {
  const target = new URL(redirect);
  target.search = new URLSearchParams({ ...result, iss: issuer, state }).toString();
  return new Response(null, {
    status: 303,
    headers: {
      Location: target.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Set-Cookie": "__Host-screenfry=; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=0",
    },
  });
}

function audience(input: URLSearchParams, issuer: string, app: Assistant) {
  // Google's linking implementation may omit RFC 8707. This server can only
  // issue credentials for its own /mcp resource, never a caller-chosen URL.
  return input.get("resource") === issuer + "/mcp" || (app === "Gemini" && !input.has("resource"));
}

async function start(request: Request, env: Env, issuer: string, input: URLSearchParams) {
  if (!(await rateLimit(request, env, "start", 20))) return failure("slow_down", 429);
  const id = input.get("client_id"),
    redirect = input.get("redirect_uri"),
    state = input.get("state"),
    challenge = input.get("code_challenge");
  const app = assistant(env, redirect);
  if (
    !id ||
    !redirect ||
    !app ||
    !state ||
    state.length > 4096 ||
    !(
      await first<{ redirect: string }>(
        env,
        "SELECT redirect FROM oauth_clients WHERE id=? AND issuer=?",
        id,
        issuer,
      )
    )?.redirect
      .split(" ")
      .includes(redirect)
  )
    return failure();
  if (
    input.get("response_type") !== "code" ||
    input.get("code_challenge_method") !== "S256" ||
    !challenge ||
    !/^[\w-]{43}$/.test(challenge) ||
    !audience(input, issuer, app) ||
    (input.has("scope") && input.get("scope") !== SCOPE)
  )
    return callback(issuer, redirect, state, { error: "invalid_request" });
  const flow = random(),
    cookie = random();
  await run(
    env,
    `INSERT INTO oauth_flows(flow_hash,cookie_hash,client_id,redirect,state,challenge,expires_at)
    VALUES (?,?,?,?,?,?,?)`,
    await hash(flow),
    await hash(cookie),
    id,
    redirect,
    state,
    challenge,
    Date.now() + 5 * MINUTE,
  );
  return page(codes(flow, app), redirect, 200, cookie);
}

/** Store reviewers can't be asked to install and pair two browsers. The review code creates a
 * fresh simulated browser, whose id no real installation can have (those are token hashes),
 * with an ordinary single-use code. Its changes are confirmed at once and reach no one. */
async function simulate(env: Env, kind: Kind) {
  const id = SIMULATED + random(),
    code = random().slice(0, 12).toUpperCase();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO installations(id,browser) VALUES (?,?)").bind(id, kind),
    env.DB.prepare("INSERT INTO pairing(code_hash,installation_id,expires_at) VALUES (?,?,?)").bind(
      await hash(code),
      id,
      Date.now() + 5 * MINUTE,
    ),
  ]);
  return code;
}

async function review(request: Request, env: Env, issuer: string, input: URLSearchParams) {
  // A cross-site form cannot enter codes or consent for an existing flow.
  const cookie = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)__Host-screenfry=([a-f0-9]{64})(?:;|$)/)?.[1];
  const flow = input.get("flow");
  if (!cookie || !flow || request.headers.get("origin") !== issuer)
    return failure("access_denied", 403);
  if (!(await rateLimit(request, env, "pair-review", 12))) return failure("slow_down", 429);
  const key = await hash(flow),
    now = Date.now();
  const active = await first<Flow>(
    env,
    `SELECT f.state,f.first_hash,f.second_hash,f.redirect
    FROM oauth_flows f JOIN oauth_clients c ON c.id=f.client_id
    WHERE f.flow_hash=? AND f.cookie_hash=? AND f.code_hash IS NULL AND f.expires_at>? AND c.issuer=?`,
    key,
    await hash(cookie),
    now,
    issuer,
  );
  const app = assistant(env, active?.redirect);
  const ended = () =>
    page(
      "<h1>Connection expired</h1><p>Get fresh codes and reconnect from your assistant.</p>",
      issuer,
      400,
    );
  if (!active || !app) return ended();
  const { redirect, state, first_hash, second_hash } = active;
  const action = input.get("action");
  if (action === "cancel") {
    await run(env, "DELETE FROM oauth_flows WHERE flow_hash=? AND code_hash IS NULL", key);
    return callback(issuer, redirect, state, { error: "access_denied" });
  }
  if (action === "review" && !first_hash) {
    const normalize = (code: string) => code.replace(/[-\s]/g, "").toUpperCase();
    const valid = (code: string) => /^[A-F0-9]{12}$/.test(code);
    const entered = KINDS.map((kind) => ({ kind, value: normalize(input.get(kind) ?? "") })).filter(
      ({ value }) => value,
    );
    const retry = (error: string) => page(codes(flow, app, error), redirect, 400);
    if (!entered.length) return retry("Enter a Chrome code, a Safari code or both.");
    const wrong = entered.find(({ value }) => !valid(value));
    if (wrong) return retry(`Check the ${NAMES[wrong.kind]} code. It has 12 letters and numbers.`);
    const reviewer = normalize(env.REVIEW_CODE ?? "");
    const values = await Promise.all(
      entered.map(({ kind, value }) =>
        valid(reviewer) && value === reviewer ? simulate(env, kind) : value,
      ),
    );
    const [one, two = null] = await Promise.all(values.map(hash));
    // Each code already belongs to one browser, so codes in swapped boxes still work.
    const devices = await rows<{ id: string; browser: Kind }>(
      env,
      `SELECT i.id,i.browser FROM pairing p
      JOIN installations i ON i.id=p.installation_id WHERE p.code_hash IN (?,?) AND p.expires_at>?
      ORDER BY i.browser`,
      one,
      two,
      now,
    );
    const kinds = [...new Set(devices.map((d) => d.browser))];
    if (kinds.length !== values.length)
      return retry(
        values[0] === values[1]
          ? "Both boxes have the same code. Get one in Chrome and one in Safari."
          : devices.length === 2
          ? `Both codes came from ${NAMES[kinds[0]]}. Use one code from Chrome and one from Safari.`
          : values.length === 2
            ? "One of these codes is wrong or has expired. Get a new code in each browser."
            : "This code is wrong or has expired. Get a new one in ScreenFry.",
      );
    // The review page receives only a fresh form nonce. It cannot substitute
    // codes or target devices between review and explicit consent.
    const fresh = random();
    if (
      !(await run(
        env,
        `UPDATE oauth_flows SET flow_hash=?,first_hash=?,second_hash=?
        WHERE flow_hash=? AND code_hash IS NULL`,
        await hash(fresh),
        one,
        two,
        key,
      ))
    )
      return ended();
    return page(
      consent(
        fresh,
        app,
        kinds,
        devices.filter((d) => d.id.startsWith(SIMULATED)).length,
      ),
      redirect,
    );
  }
  if (action !== "approve" || !first_hash) return failure();
  const code = random(),
    codeHash = await hash(code);
  // D1 batch is transactional. Re-check both codes at approval; either both
  // are redeemed exactly once, or neither browser is linked.
  const [result] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE oauth_flows SET
      first_id=(SELECT installation_id FROM pairing WHERE code_hash=first_hash),
      second_id=(SELECT installation_id FROM pairing WHERE code_hash=second_hash),
      code_hash=?,first_hash=NULL,second_hash=NULL,expires_at=?
      WHERE flow_hash=? AND code_hash IS NULL AND expires_at>?
        AND EXISTS(SELECT 1 FROM pairing WHERE code_hash=first_hash AND expires_at>?)
        AND (second_hash IS NULL OR EXISTS(SELECT 1 FROM pairing WHERE code_hash=second_hash AND expires_at>?))`,
    ).bind(codeHash, now + MINUTE, key, now, now, now),
    env.DB.prepare(
      `DELETE FROM pairing WHERE code_hash IN (?,?)
      AND EXISTS(SELECT 1 FROM oauth_flows WHERE code_hash=?)`,
    ).bind(first_hash, second_hash, codeHash),
  ]);
  return result.meta.changes ? callback(issuer, redirect, state, { code }) : ended();
}

async function clientFor(request: Request, env: Env, issuer: string, input: URLSearchParams) {
  let id = input.get("client_id"),
    secret = input.get("client_secret");
  const authorization = request.headers.get("authorization");
  if (authorization) {
    if (!/^Basic [a-z0-9+/]+=*$/i.test(authorization) || secret !== null) return null;
    let pair: string;
    try {
      pair = atob(authorization.slice(6));
    } catch {
      return null;
    }
    const match = /^([a-f0-9]{64}):([a-f0-9]{64})$/.exec(pair);
    if (!match || (id !== null && id !== match[1])) return null;
    [, id, secret] = match;
  }
  const method = authorization
    ? "client_secret_basic"
    : secret === null
      ? "none"
      : "client_secret_post";
  if (!id) return null;
  return first<Client>(
    env,
    `SELECT id,redirect,method FROM oauth_clients
    WHERE id=? AND issuer=? AND method=? AND secret_hash IS ?`,
    id,
    issuer,
    method,
    secret === null ? null : await hash(secret),
  );
}

async function challenge(verifier: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function tokens(access: string, refresh: string) {
  return json({
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS / 1000,
    refresh_token: refresh,
    scope: SCOPE,
  });
}

async function exchange(env: Env, app: Assistant, client: Client, input: URLSearchParams) {
  const verifier = input.get("code_verifier"),
    code = input.get("code");
  // OAuth 2.1 omits redirect_uri at the token endpoint. Older clients that
  // supply it must still match the callback this flow started with.
  if (
    !code ||
    !verifier ||
    !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)
  )
    return failure("invalid_grant");
  const now = Date.now(),
    grant = random(),
    access = random(),
    refresh = random(),
    key = await hash(code);
  // Do not activate a grant or replace any existing permissions until PKCE,
  // client and redirect checks pass and both browsers are still present.
  const [result] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO grants(id,client_id,assistant,access_hash,access_until,refresh_hash,expires_at)
      SELECT ?,client_id,?,?,?,?,? FROM oauth_flows
      WHERE client_id=? AND code_hash=? AND challenge=? AND expires_at>? AND redirect=coalesce(?,redirect)`,
    ).bind(
      grant,
      app,
      await hash(access),
      now + ACCESS,
      await hash(refresh),
      now + IDLE,
      client.id,
      key,
      await challenge(verifier),
      now,
      input.get("redirect_uri"),
    ),
    ...["first_id", "second_id"].map((column) =>
      env.DB.prepare(
        `
      INSERT INTO grant_links(grant_id,installation_id)
      SELECT ?,${column} FROM oauth_flows WHERE code_hash=? AND ${column} IS NOT NULL
        AND EXISTS(SELECT 1 FROM grants WHERE id=?)`,
      ).bind(grant, key, grant),
    ),
    env.DB.prepare(
      `DELETE FROM oauth_flows WHERE code_hash=? AND EXISTS(SELECT 1 FROM grants WHERE id=?)`,
    ).bind(key, grant),
  ]);
  return result.meta.changes ? tokens(access, refresh) : failure("invalid_grant");
}

async function renew(env: Env, app: Assistant, client: Client, input: URLSearchParams) {
  const old = input.get("refresh_token");
  if (!old) return failure("invalid_grant");
  const key = await hash(old),
    now = Date.now(),
    access = random();
  // Google's persistent linking requires a stable refresh token. Only support
  // that mode with authenticated clients. Public clients always rotate.
  const rotate = app !== "Gemini" || client.method === "none";
  const refresh = rotate ? random() : old;
  const result = await env.DB.batch([
    ...(rotate
      ? [
          env.DB.prepare(
            `DELETE FROM grants WHERE client_id=? AND id=(
        SELECT grant_id FROM spent_refresh WHERE token_hash=?)`,
          ).bind(client.id, key),
          env.DB.prepare(
            `INSERT INTO spent_refresh(token_hash,grant_id)
        SELECT refresh_hash,id FROM grants WHERE client_id=? AND refresh_hash=? AND expires_at>?`,
          ).bind(client.id, key, now),
        ]
      : []),
    env.DB.prepare(
      `UPDATE grants SET access_hash=?,access_until=?,refresh_hash=?,expires_at=?
      WHERE client_id=? AND refresh_hash=? AND expires_at>?`,
    ).bind(await hash(access), now + ACCESS, await hash(refresh), now + IDLE, client.id, key, now),
  ]);
  return result.at(-1)!.meta.changes ? tokens(access, refresh) : failure("invalid_grant");
}

async function token(
  request: Request,
  env: Env,
  issuer: string,
  input: URLSearchParams,
  revoke: boolean,
) {
  const client = await clientFor(request, env, issuer, input);
  if (!client)
    return json({ error: "invalid_client" }, 401, { "WWW-Authenticate": 'Basic realm="ScreenFry"' });
  if (revoke) {
    if (!input.get("token")) return failure();
    const key = await hash(input.get("token")!);
    await run(
      env,
      "DELETE FROM grants WHERE client_id=? AND (refresh_hash=? OR access_hash=?)",
      client.id,
      key,
      key,
    );
    return json({});
  }
  const app = clientApp(env, client);
  if (!app || !audience(input, issuer, app)) return failure("invalid_target");
  if (input.has("scope") && input.get("scope") !== SCOPE) return failure("invalid_scope");
  if (input.get("grant_type") === "authorization_code") return exchange(env, app, client, input);
  if (input.get("grant_type") === "refresh_token") return renew(env, app, client, input);
  return failure("unsupported_grant_type");
}

export async function authenticate(request: Request, env: Env): Promise<string | null> {
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get("authorization") ?? "");
  const { origin, pathname } = new URL(request.url);
  if (!match || pathname !== "/mcp") return null;
  const now = Date.now();
  const grant = await first<{ id: string; redirect: string }>(
    env,
    `SELECT g.id,c.redirect
    FROM grants g JOIN oauth_clients c ON g.client_id=c.id
    WHERE g.access_hash=? AND g.access_until>? AND g.expires_at>? AND c.issuer=?
    AND EXISTS(SELECT 1 FROM grant_links WHERE grant_id=g.id)`,
    await hash(match[1]),
    now,
    now,
    origin,
  );
  return grant && clientApp(env, grant) ? grant.id : null;
}

export async function auth(request: Request, env: Env): Promise<Response> {
  const { pathname, origin, searchParams } = new URL(request.url);
  const post = request.method === "POST";
  if (request.method === "GET") {
    const metadata = discovery(pathname, origin);
    if (metadata) return metadata;
  } else if (!post) return failure("not_found", 404);
  if (post && pathname === "/register") return register(request, env, origin);
  if (pathname !== "/authorize" && !(post && ["/token", "/revoke"].includes(pathname)))
    return failure("not_found", 404);
  if (
    post &&
    request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded"
  )
    return failure();
  const params = post ? new URLSearchParams(await request.text()) : searchParams;
  if (params.size !== new Set(params.keys()).size) return failure();
  if (pathname === "/authorize")
    return post ? review(request, env, origin, params) : start(request, env, origin, params);
  return token(request, env, origin, params, pathname === "/revoke");
}

export async function cleanupAuth(env: Env, now: number) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pairing WHERE expires_at<=?").bind(now),
    env.DB.prepare("DELETE FROM oauth_flows WHERE expires_at<=?").bind(now),
    env.DB.prepare("DELETE FROM grants WHERE expires_at<=?").bind(now),
    env.DB.prepare(
      `DELETE FROM oauth_clients WHERE created_at<?
      AND NOT EXISTS(SELECT 1 FROM grants WHERE client_id=oauth_clients.id)
      AND NOT EXISTS(SELECT 1 FROM oauth_flows WHERE client_id=oauth_clients.id)`,
    ).bind(now - IDLE),
  ]);
}
