import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTENT_SCRIPT_REQUESTS } from "@browser/messages";
import { resetAll, setSettingsPassword } from "@core/actions";
import { MemoryStateStore } from "@core/store";
import { evaluatePolicy } from "@policy/index";
import { AssistantClient } from "../apps/extension/src/background/assistant";

const origin = "https://screenfry-mcp.test.workers.dev";
const code = "ABCD-1234-5678";
const grant = { id: "grant1", assistant: "ChatGPT" };
const other = { id: "grant2", assistant: "Gemini" };
const limit = (revision: number, minutes: number | null) => ({
  requestId: "request" + revision,
  revision,
  createdAt: 1000 + revision,
  change: { kind: "limit", site: "instagram", minutes },
});
const pull = (changes: unknown[] = [], grants = [grant]) => ({
  grants,
  changes,
  pairingExpiresAt: null,
});

function fixture(browser = "chrome") {
  let now = 10000;
  type Vault = NonNullable<ConstructorParameters<typeof AssistantClient>[2]>;
  let data: Awaited<ReturnType<Vault["read"]>>;
  const vault: Vault = {
    async read() {
      return structuredClone(data);
    },
    async write(value) {
      data = structuredClone(value);
    },
  };
  const ctx = { store: new MemoryStateStore(), now: () => now };
  const changed = vi.fn();
  const push = {
    subscribe: vi.fn(async (): Promise<string | undefined> => "https://fcm.googleapis.com/fcm/send/a"),
    unsubscribe: vi.fn(async () => true),
  };
  const create = () => new AssistantClient(ctx, changed, vault, push);
  const client = create();
  const contains = vi.fn(async () => true);
  const queryState = vi.fn(async () => "active");
  vi.stubGlobal("__ASSISTANT_ORIGIN__", origin);
  vi.stubGlobal("chrome", {
    runtime: {
      getURL: (path: string) =>
        `${browser === "safari" ? "safari-web" : "chrome"}-extension://test/${path}`,
    },
    permissions: { contains },
    idle: { queryState },
  });
  const network = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", network);
  const reply = (value: unknown) => network.mockResolvedValueOnce(Response.json(value));
  async function pair(password?: string) {
    reply({ code, expiresAt: now + 60_000 });
    const result = await client.handle({ type: "ASSISTANT", action: "pair", password });
    expect(result).toMatchObject({ ok: true, data: { code } });
    return result;
  }
  const check = (password?: string) => client.handle({ type: "ASSISTANT", action: "check", password });
  const minutes = async () =>
    (await ctx.store.get()).rules.find((r) => r.id === "instagram")?.dailyAllowance?.defaultMinutes;
  return {
    vault,
    ctx,
    client,
    changed,
    push,
    create,
    contains,
    queryState,
    network,
    reply,
    pair,
    check,
    minutes,
    advance: (ms = 60_000) => {
      now += ms;
    },
    body: () => JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body)),
  };
}
afterEach(() => vi.unstubAllGlobals());

describe("optional assistant delivery in the shared extension background", () => {
  it("never contacts a server unlinked, after code expiry or after revocation", async () => {
    const { client, create, check, pair, network, advance, reply, vault } = fixture();
    expect(CONTENT_SCRIPT_REQUESTS.has("ASSISTANT")).toBe(false);
    await client.heartbeat();
    await check();
    expect(network).not.toHaveBeenCalled();
    await pair();
    advance();
    reply(pull([], []));
    await create().heartbeat();
    expect(await vault.read()).toBeUndefined();
    network.mockClear();
    await create().heartbeat();
    expect(network).not.toHaveBeenCalled();
    await pair();
    network.mockResolvedValueOnce(new Response("", { status: 401 }));
    await check();
    expect(await vault.read()).toBeUndefined();
    await client.heartbeat();
    expect(network).toHaveBeenCalledTimes(2);
  });

  it.each(["chrome", "safari"])(
    "sends only installation and receipt fields from %s",
    async (browser) => {
      const { ctx, pair, vault, client, network, reply, check, minutes, body, changed } =
        fixture(browser);
      const result = await pair();
      const link = (await vault.read())!;
      expect(link.token).toMatch(/^[0-9a-f]{64}$/);
      expect(body()).toEqual({ browser });
      expect(JSON.stringify(result)).not.toContain(link.token);
      expect(JSON.stringify(await vault.read())).not.toContain(code);
      const status = await client.handle({ type: "ASSISTANT", action: "status" });
      expect(JSON.stringify(status)).not.toContain(code);
      expect(JSON.stringify(status)).not.toContain(link.token);
      reply(pull([limit(1, 20)]));
      reply({ ok: true });
      expect(await check()).toMatchObject({ ok: true, data: { applied: 1 } });
      expect(await minutes()).toBe(20);
      expect(changed).toHaveBeenCalledWith(["instagram"]);
      expect(body()).toEqual({ requestId: "request1", revision: 1, status: "applied" });
      expect(JSON.stringify(await ctx.store.get())).not.toContain(link.token);
      expect(network.mock.calls.map(([url]) => url)).toEqual(
        ["pair", "pull", "ack"].map((action) => origin + "/v1/browser/" + action),
      );
      for (const [, init] of network.mock.calls) {
        expect(init).toMatchObject({
          method: "POST",
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          headers: { Authorization: "Bearer " + link.token },
        });
        expect(String(init?.body)).not.toMatch(/instagram|usage|password|token|code|minutes/i);
      }
    },
  );

  it("acknowledges only after saving and survives a lost receipt and worker suspension", async () => {
    const { ctx, pair, reply, create, network, advance, check, minutes } = fixture();
    await pair();
    reply(pull([limit(1, 0)]));
    network.mockImplementationOnce(async () => {
      expect(await minutes()).toBe(0);
      throw new Error("lost acknowledgement");
    });
    expect(await check()).toMatchObject({ data: { offline: true } });
    const persisted = await ctx.store.get();
    expect(evaluatePolicy(persisted, "https://www.instagram.com/", ctx.now()).status).toBe("blocked");
    network.mockClear();
    await create().heartbeat();
    expect(network).not.toHaveBeenCalled();
    advance();
    reply(pull([limit(1, 0)]));
    reply({ ok: true });
    await create().heartbeat();
    expect(network).toHaveBeenCalledTimes(2);
    expect(await ctx.store.get()).toEqual(persisted);
  });

  it("refetches after a password prompt and never sends the password or applies stale edits", async () => {
    const { client, ctx, pair, network, reply, check, body, minutes } = fixture("safari");
    const password = "example-local-password";
    await setSettingsPassword(ctx, password);
    expect(await client.handle({ type: "ASSISTANT", action: "pair" })).toMatchObject({ ok: false });
    expect(network).not.toHaveBeenCalled();
    await pair(password);
    reply(pull([limit(2, 20)]));
    reply({ ok: true });
    await client.handle({ type: "ASSISTANT", action: "wait", password });
    expect(body().status).toBe("password");
    expect(await minutes()).toBeUndefined();
    reply(pull([limit(3, 30), limit(2, 20)]));
    reply({ ok: true });
    await check(password);
    expect(body()).toEqual({ requestId: "request3", revision: 3, status: "applied" });
    expect(await minutes()).toBe(30);
    expect(JSON.stringify(network.mock.calls)).not.toContain(password);
  });

  it("rejects invalid deliveries and absent grants and waits for host permission", async () => {
    const { pair, check, reply, contains, body, minutes } = fixture();
    await pair();
    reply(pull([limit(1, 20), limit(2, -1)]));
    await check();
    reply(pull([limit(1, 20)], []));
    await check();
    expect(await minutes()).toBeUndefined();
    contains.mockResolvedValueOnce(false);
    reply(pull([limit(1, 20)]));
    reply({ ok: true });
    await check();
    expect(body().status).toBe("permission");
    expect(await minutes()).toBeUndefined();
    reply(pull([limit(1, 20)]));
    reply({ ok: true });
    await check();
    expect(await minutes()).toBe(20);
  });

  it("removes one grant independently and stops polling immediately on offline disconnect", async () => {
    const { pair, check, reply, network, client, create, vault, body } = fixture();
    await pair();
    reply(pull([], [grant, other]));
    await check();
    reply({ ok: true });
    await client.handle({ type: "ASSISTANT", action: "revoke", grantId: grant.id });
    expect(body()).toEqual({ grantId: grant.id });
    expect((await vault.read())?.grants).toEqual([other]);
    network.mockRejectedValueOnce(new Error("offline"));
    expect(await client.handle({ type: "ASSISTANT", action: "disconnect" })).toMatchObject({
      ok: true,
      data: { grants: [], offline: true },
    });
    network.mockClear();
    await create().heartbeat();
    expect(network).not.toHaveBeenCalled();
    expect(await vault.read()).toBeUndefined();
  });

  it("holds a request open in Chrome and applies a prompted change without waiting a minute", async () => {
    const { client, pair, check, reply, network, minutes, advance, body } = fixture();
    await client.listen();
    expect(network).not.toHaveBeenCalled();
    await pair();
    reply(pull());
    await check();
    network.mockClear();
    // A quiet hold is followed by another, then a prompt pulls and confirms the change.
    network.mockImplementationOnce(async () => {
      advance(24_000);
      return Response.json({ ready: false });
    });
    let release!: (value: Response) => void;
    network.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const listening = client.listen();
    await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(2));
    await client.listen();
    expect(network).toHaveBeenCalledTimes(2);
    expect(body()).toEqual({});
    // The settings page still answers while the request is held.
    expect(await client.handle({ type: "ASSISTANT", action: "status" })).toMatchObject({ ok: true });
    reply(pull([limit(1, 20)]));
    reply({ ok: true });
    network.mockResolvedValueOnce(new Response("", { status: 503 }));
    release(Response.json({ ready: true }));
    await listening;
    expect(await minutes()).toBe(20);
    expect(network.mock.calls.map(([url]) => String(url).split("/").at(-1))).toEqual([
      "wait",
      "wait",
      "pull",
      "ack",
      "wait",
    ]);
  });

  it("keeps listening through many changes in a row", async () => {
    const { client, network, pair, check, reply, minutes } = fixture();
    await pair();
    reply(pull());
    await check();
    for (let i = 1; i <= 6; i++) {
      reply({ ready: true });
      reply(pull([limit(i, 10 + i)]));
      reply({ ok: true });
    }
    network.mockRejectedValue(new Error("offline"));
    await client.listen();
    expect(await minutes()).toBe(16);
  });

  it("never spins on a held request and leaves the regular check working", async () => {
    const { client, vault, pair, check, reply, network, queryState, advance } = fixture();
    await pair();
    reply(pull());
    await check();
    const calls = async () => {
      await client.listen();
      const count = network.mock.calls.length;
      network.mockClear();
      return count;
    };
    network.mockClear();
    reply({ ready: false }); // Answered at once.
    expect(await calls()).toBe(1);
    reply({ error: "unexpected" });
    expect(await calls()).toBe(1);
    network.mockResolvedValueOnce(new Response("", { status: 400 })); // An older server.
    expect(await calls()).toBe(1);
    expect((await vault.read())?.failures).toBeUndefined();
    for (let i = 0; i < 3; i++) {
      reply({ ready: true });
      reply(pull());
    }
    expect(await calls()).toBe(6);
    queryState.mockResolvedValueOnce("locked");
    expect(await calls()).toBe(0);
    reply({ ready: true });
    network.mockRejectedValueOnce(new Error("offline"));
    expect(await calls()).toBe(2);
    expect(await calls()).toBe(0); // Backing off after the failed pull.
    advance();
    network.mockResolvedValueOnce(new Response("", { status: 401 }));
    network.mockResolvedValueOnce(new Response("", { status: 401 }));
    expect(await calls()).toBe(2);
    expect(await vault.read()).toBeUndefined();
  });

  const pushKey = "B".repeat(87);
  const paths = (network: ReturnType<typeof fixture>["network"]) =>
    network.mock.calls.map(([url]) => String(url).split("/").at(-1));

  it("keeps holding requests until a push has arrived, then checks only every few minutes", async () => {
    const { client, create, vault, push, pair, check, reply, network, minutes, advance } = fixture();
    await pair();
    reply({ ...pull(), push: false, pushKey });
    await check();
    network.mockClear();
    // Signing up is slow, so changes keep arriving through the held request meanwhile.
    network.mockImplementation(async (url) =>
      Response.json(String(url).endsWith("/push") ? { ok: true, sent: false } : { ready: false }),
    );
    await client.listen();
    await vi.waitFor(() => expect(paths(network).sort()).toEqual(["push", "wait"]));
    expect(push.subscribe).toHaveBeenLastCalledWith(pushKey, false);
    expect((await vault.read())?.push).toBeFalsy();
    // Google can refuse a new address at first. A long hold must not put off the next try.
    network.mockClear();
    let holds = 0;
    network.mockImplementation(async (url) => {
      if (String(url).endsWith("/push")) return Response.json({ ok: true, sent: false });
      if (holds++) return Response.json({ ready: false });
      advance(24_000);
      return Response.json({ ready: false });
    });
    await client.listen();
    await vi.waitFor(() => expect(paths(network).sort()).toEqual(["push", "wait", "wait"]));
    expect(push.subscribe).toHaveBeenLastCalledWith(pushKey, false);
    // Not again until it is due, then with the same address until the fourth try.
    await client.listen();
    expect(push.subscribe).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 2; i++) {
      advance(10 * 60_000);
      await client.listen();
      await vi.waitFor(() => expect(push.subscribe).toHaveBeenCalledTimes(i + 3));
      await new Promise((resolve) => setTimeout(resolve));
    }
    expect(push.subscribe).toHaveBeenLastCalledWith(pushKey, true);

    network.mockReset();
    reply({ ...pull([limit(1, 20)]), push: true, pushKey });
    reply({ ok: true });
    await client.pushed();
    expect(await minutes()).toBe(20);
    network.mockClear();
    const reopened = create();
    for (let i = 0; i < 4; i++) {
      advance();
      await reopened.heartbeat();
      await reopened.listen();
    }
    expect(network).not.toHaveBeenCalled();
    advance();
    reply({ ...pull(), push: true, pushKey });
    await reopened.heartbeat();
    expect(paths(network)).toEqual(["pull"]);
    // Opening Chrome again checks at once.
    reply({ ...pull(), push: true, pushKey });
    await reopened.startup();
    expect(paths(network)).toEqual(["pull", "pull"]);
  });

  it("goes back to holding requests and signs up again when the server loses the push address", async () => {
    const { client, vault, push, pair, check, reply, network } = fixture();
    await pair();
    reply({ ...pull(), push: true, pushKey });
    await client.pushed();
    expect((await vault.read())?.push).toBe(true);
    reply({ ...pull(), push: false, pushKey });
    await check();
    network.mockClear();
    network.mockImplementation(async (url) =>
      Response.json(String(url).endsWith("/push") ? { ok: true, sent: true } : { ready: false }),
    );
    await client.listen();
    await vi.waitFor(() => expect(paths(network).sort()).toEqual(["push", "wait"]));
    expect(push.unsubscribe).not.toHaveBeenCalled();
    await client.handle({ type: "ASSISTANT", action: "disconnect" });
    expect(push.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("still delivers when Chrome refuses push, and ignores a push while unlinked", async () => {
    const { client, push, pair, check, reply, network, minutes } = fixture();
    await client.pushed();
    expect(network).not.toHaveBeenCalled();
    push.subscribe.mockRejectedValue(new Error("permission denied"));
    await pair();
    reply({ ...pull(), push: false, pushKey });
    await check();
    reply({ ready: true });
    reply(pull([limit(1, 20)]));
    reply({ ok: true });
    reply({ ready: false });
    await client.listen();
    expect(await minutes()).toBe(20);
  });

  it("lets Safari check every 30 seconds", async () => {
    const { client, pair, check, reply, network, advance } = fixture("safari");
    expect(await client.connected()).toBe(false);
    await pair();
    expect(await client.connected()).toBe(true);
    reply(pull());
    await check();
    network.mockClear();
    advance(10_000);
    await client.heartbeat();
    expect(network).not.toHaveBeenCalled();
    advance(20_000);
    reply(pull());
    await client.heartbeat();
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("never holds a request open in Safari", async () => {
    const { client, pair, check, reply, network } = fixture("safari");
    await pair();
    reply(pull());
    await check();
    network.mockClear();
    await client.listen();
    expect(network).not.toHaveBeenCalled();
  });

  it("queues reset behind any in-flight delivery, then forgets the connection", async () => {
    const { ctx, pair, reply, client, vault, minutes } = fixture();
    await pair();
    reply(pull([limit(4, 20)]));
    reply({ ok: true });
    reply({ ok: true });
    await Promise.all([client.heartbeat(), client.reset(() => resetAll(ctx))]);
    expect(await vault.read()).toBeUndefined();
    expect(await minutes()).toBeUndefined();
  });
});
