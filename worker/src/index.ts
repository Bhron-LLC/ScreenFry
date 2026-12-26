import { auth, authenticate, cleanupAuth } from "./auth.ts";
import { json, type Env } from "./db.ts";
import { browser, cleanupDelivery } from "./delivery.ts";
import { iconPaths, iconResponse, icons } from "./icon.ts";
import { callTool, instructions, tools } from "./tools.ts";

const modern = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26"];
const supported = [modern, ...legacy];
const serverInfo = { name: "screenfry", title: "ScreenFry", version: "1.0.0" };
const capabilities = { tools: {} };
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// Stateless Streamable HTTP, single JSON responses. No open event stream or server sessions.
async function mcp(request: Request, env: Env, origin: string) {
  const source = request.headers.get("origin");
  if (source !== null && ![origin, "https://chatgpt.com", "https://claude.ai", "https://gemini.google.com"].includes(source))
    return json({ error: "forbidden" }, 403);
  const grant = await authenticate(request, env);
  if (!grant)
    return json({ error: "unauthorized" }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="screenfry:manage"`,
    });
  if (request.method !== "POST") return json({ error: "method" }, 405, { Allow: "POST" });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return json({ error: "expected_json" }, 415);
  const body = await request.json().catch(() => undefined);
  const id =
    object(body) && (typeof body.id === "string" || Number.isSafeInteger(body.id)) ? body.id : null;
  const fail = (code: number, message: string, http = 400, data?: object) =>
    json({ jsonrpc: "2.0", id, error: { code, message, data } }, http);
  if (body === undefined) return fail(-32700, "Parse error");
  if (!object(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string")
    return fail(-32600, "Invalid request");
  if (id === null)
    return !("id" in body) && body.method.startsWith("notifications/")
      ? new Response(null, { status: 202 })
      : fail(-32600, "A request ID is required");
  const { method, params = {} } = body;
  if (!object(params)) return fail(-32602, "Invalid parameters");
  const version = request.headers.get("MCP-Protocol-Version");
  const headerMethod = request.headers.get("Mcp-Method"),
    headerName = request.headers.get("Mcp-Name");
  const meta = object(params._meta) ? params._meta : {};
  const requested = meta["io.modelcontextprotocol/protocolVersion"];
  if (version && !supported.includes(version))
    return fail(-32022, "Unsupported protocol version", 400, { supported, requested: version });
  if (
    ((version === modern || requested !== undefined) && version !== requested) ||
    ((version === modern || headerMethod !== null) && headerMethod !== method) ||
    (method === "tools/call" &&
      (version === modern || headerName !== null) &&
      headerName !== params.name)
  )
    return fail(-32020, "Header mismatch");
  // Clients read the icons once, when they connect. Leave them out of every other reply.
  const identity = { ...serverInfo, icons: icons(origin), websiteUrl: "https://bhron.org/screenfry/" };
  const ok = (data: object, info: object = serverInfo) =>
    json({
      jsonrpc: "2.0",
      id,
      result:
        version === modern
          ? {
              resultType: "complete",
              _meta: { "io.modelcontextprotocol/serverInfo": info },
              ...data,
            }
          : data,
    });
  switch (method) {
    case "server/discover":
      return ok({ supportedVersions: supported, capabilities, instructions }, identity);
    case "initialize":
      return ok({
        protocolVersion: legacy.find((v) => v === params.protocolVersion) ?? legacy[0],
        capabilities,
        serverInfo: identity,
        instructions,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools });
    case "tools/call":
      if (
        typeof params.name !== "string" ||
        !tools.some((t) => t.name === params.name) ||
        (params.arguments !== undefined && !object(params.arguments))
      )
        return fail(-32602, "Unknown tool or invalid arguments", 200);
      return ok(await callTool(env, grant, params.name, params.arguments ?? {}));
    default:
      return fail(-32601, "Method not found", version === modern ? 404 : 200);
  }
}

// Bound even chunked input before parsing. Never log headers, bodies, URLs or database errors.
async function route(request: Request, env: Env) {
  const { pathname, origin, protocol, hostname } = new URL(request.url);
  if (protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname))
    return json({ error: "https_required" }, 400);
  if (request.body) {
    const limit = 16_384;
    if (Number(request.headers.get("Content-Length")) > limit) return json({ error: "too_large" }, 413);
    const reader = request.body.getReader(),
      bytes = new Uint8Array(limit);
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > limit) {
        await reader.cancel();
        return json({ error: "too_large" }, 413);
      }
      bytes.set(value, n);
      n += value.length;
    }
    request = new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: bytes.subarray(0, n),
    });
  }
  if (
    request.method === "GET" &&
    pathname === "/.well-known/openai-apps-challenge" &&
    env.OPENAI_APPS_CHALLENGE
  )
    return new Response(env.OPENAI_APPS_CHALLENGE, {
      headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
    });
  if (
    request.method === "GET" &&
    pathname === "/.well-known/google-connected-apps" &&
    env.GOOGLE_CONNECTED_APPS
  )
    return json(JSON.parse(env.GOOGLE_CONNECTED_APPS));
  if (request.method === "GET" && iconPaths.includes(pathname)) return iconResponse();
  if (pathname === "/mcp") return mcp(request, env, origin);
  if (pathname.startsWith("/v1/browser/"))
    return browser(request, env, pathname.slice("/v1/browser/".length));
  if (pathname === "/" && request.method === "GET")
    return new Response(
      "ScreenFry · Connect through your assistant at " +
        origin +
        "/mcp. Never paste a pairing code or password into chat.",
      { headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  return auth(request, env);
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await route(request, env);
    } catch {
      return json({ error: "temporarily_unavailable" }, 503);
    }
  },
  async scheduled(_event: unknown, env: Env) {
    const now = Date.now();
    await cleanupAuth(env, now);
    await cleanupDelivery(env, now);
  },
};
