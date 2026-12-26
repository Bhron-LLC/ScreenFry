import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { AssistantClient } from "../apps/extension/src/background/assistant";
import { saveRule, setSettingsPassword } from "@core/actions";
import { createDefaultState } from "@core/defaults";
import { MemoryStateStore } from "@core/store";
import { creditUsage } from "@core/tracking";
import { evaluatePolicy } from "@policy/index";
import type { BrowserKind } from "@shared/index";
import { fixture } from "../worker/test/fixture";
import { oauth, pair } from "../worker/test/auth-fixture";
import { Clock, at, MIN } from "./helpers";

const origin = "https://worker.test";
const site = "instagram";
const url = "https://www.instagram.com/";
type Vault = NonNullable<ConstructorParameters<typeof AssistantClient>[2]>;
type RequestStatus = { requestId: string; results: { browser: BrowserKind; status: string }[] };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Only the browser APIs, transport, and D1 adapter are replaced. The connection
// page, PKCE exchange, MCP route, SQL, extension client and policy run together.
async function connect(twoBrowsers = true) {
  const clock = new Clock(at(2026, 10, 2, 10));
  vi.spyOn(Date, "now").mockImplementation(clock.now);
  const env = fixture();
  let worker = (await import("../worker/src/index")).default;
  let loseReceipt = false;
  vi.stubGlobal("__ASSISTANT_ORIGIN__", origin);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (loseReceipt && url.endsWith("/ack")) {
      loseReceipt = false;
      throw Error("offline after local commit");
    }
    return worker.fetch(new Request(url, init), env);
  });

  async function install(browser: BrowserKind) {
    vi.stubGlobal("chrome", {
      runtime: {
        getURL: () =>
          browser === "safari" ? "safari-web-extension://test/" : "chrome-extension://test/",
      },
      permissions: { contains: async () => true },
    });
    const ctx = { store: new MemoryStateStore(createDefaultState(browser)), now: clock.now };
    let saved: Awaited<ReturnType<Vault["read"]>>;
    const vault: Vault = {
      async read() {
        return structuredClone(saved);
      },
      async write(value) {
        saved = structuredClone(value);
      },
    };
    const create = () => new AssistantClient(ctx, () => {}, vault);
    let client = create();
    const result = await client.handle({ type: "ASSISTANT", action: "pair" });
    if (!result.ok || !result.data.code) throw Error("No pairing code");
    return {
      code: result.data.code,
      ctx,
      decision: async () => evaluatePolicy(await ctx.store.get(), url, clock.now()),
      check: (password?: string) => client.handle({ type: "ASSISTANT", action: "check", password }),
      disconnect: () => client.handle({ type: "ASSISTANT", action: "disconnect" }),
      async reopen() {
        ctx.store = ctx.store.reopen();
        client = create();
        await client.heartbeat();
      },
      async browse(minutes: number) {
        for (let i = 0; i < minutes; i++) {
          const start = clock.now();
          await ctx.store.update((s) => creditUsage(s, url, start, clock.advance(MIN)).state);
        }
      },
    };
  }
  const chrome = await install("chrome");
  const safari = twoBrowsers ? await install("safari") : undefined;
  const session = await pair(env, {}, origin, { chrome: chrome.code, safari: safari?.code });
  await chrome.check();
  await safari?.check();

  let id = 0;
  async function call(name: string, args: object) {
    const body = { jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } };
    const response = await worker.fetch(
      new Request(origin + "/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2025-11-25",
          Authorization: "Bearer " + session.access,
        },
        body: JSON.stringify(body),
      }),
      env,
    );
    expect(response.status).toBe(200);
    const message = (await response.json()) as {
      id: number;
      result: { structuredContent: RequestStatus };
    };
    expect(message.id).toBe(id);
    expect(message.result.structuredContent).toBeDefined();
    return message.result.structuredContent;
  }
  async function statuses(request: RequestStatus) {
    // The Worker waits for pending browsers. Skip that wait without moving the test's clock.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    let answered = false;
    const check = call("get_request_status", { request_id: request.requestId }).finally(
      () => (answered = true),
    );
    while (!answered) {
      await new Promise((resolve) => setImmediate(resolve));
      vi.advanceTimersByTime(2000);
    }
    vi.useRealTimers();
    const { results } = await check;
    return Object.fromEntries(results.map(({ browser, status }) => [browser, status]));
  }
  return {
    chrome,
    safari,
    clock,
    call,
    statuses,
    loseNextReceipt() {
      loseReceipt = true;
    },
    async restartServer() {
      // Reload the handler with the same database and refresh the expired access grant.
      vi.resetModules();
      worker = (await import("../worker/src/index")).default;
      const response = await oauth(env, origin).refresh(session.client, session.refresh);
      expect(response.status).toBe(200);
      session.access = ((await response.json()) as { access_token: string }).access_token;
    },
  };
}

describe("MCP to browser enforcement", () => {
  it("counts only the remaining minutes in standalone Chrome and leaves a separate schedule intact", async () => {
    const { chrome, call, statuses, clock, loseNextReceipt } = await connect(false);
    await chrome.browse(7);
    const edit = await call("set_daily_limit", { site, minutes: 20 });
    loseNextReceipt();
    await chrome.check();
    expect(await statuses(edit)).toEqual({ chrome: "pending" });
    expect((await chrome.decision()).remainingMilliseconds).toBe(13 * MIN);
    const saved = await chrome.ctx.store.get();
    clock.advance(MIN);
    await chrome.reopen();
    expect(await statuses(edit)).toEqual({ chrome: "applied" });
    expect(await chrome.ctx.store.get()).toEqual(saved);
    await chrome.browse(13);
    expect((await chrome.decision()).reasons).toEqual(["daily-limit"]);
    await call("set_block_schedule", {
      site,
      days: [1],
      start_minute: 540,
      end_minute: 1020,
      time_zone: "America/New_York",
    });
    await call("remove_daily_limit", { site });
    await chrome.check();
    expect((await chrome.decision()).reasons).toEqual(["block-window"]);
    await call("remove_block_schedule", { site });
    await chrome.check();
    expect((await chrome.decision()).status).toBe("allowed");
  });

  it("keeps only the newest edit during a two-day Safari absence and checks the password locally", async () => {
    const { chrome, safari, clock, call, statuses, restartServer } = await connect();
    assert.isDefined(safari);
    const password = "local-only-test";
    await setSettingsPassword(safari.ctx, password);
    const old = await call("set_daily_limit", { site, minutes: 20 });
    await chrome.check();
    expect(await statuses(old)).toEqual({ chrome: "applied", safari: "pending" });
    const latest = await call("set_daily_limit", { site, minutes: 30 });
    await chrome.check();
    expect(await statuses(old)).toEqual({ chrome: "applied", safari: "superseded" });
    clock.advance(2 * 86400000);
    await restartServer();
    await safari.reopen();
    expect(await statuses(latest)).toEqual({ chrome: "applied", safari: "password" });
    expect((await safari.check("incorrect")).ok).toBe(false);
    expect((await safari.decision()).allowanceMinutes).toBeUndefined();
    await safari.check(password);
    expect(await statuses(latest)).toEqual({ chrome: "applied", safari: "applied" });
    await safari.browse(1);
    expect((await safari.decision()).remainingMilliseconds).toBe(29 * MIN);
    expect((await chrome.decision()).remainingMilliseconds).toBe(30 * MIN);
    const edit = await call("set_daily_limit", { site, minutes: 5, browser: "safari" });
    const removal = await call("remove_daily_limit", { site, browser: "safari" });
    await safari.check(password);
    expect(await statuses(edit)).toEqual({ safari: "superseded" });
    expect(await statuses(removal)).toEqual({ safari: "applied" });
    expect((await safari.decision()).allowanceMinutes).toBeUndefined();
    expect((await chrome.decision()).allowanceMinutes).toBe(30);
  });

  it("honors a late block's original end and skips a browser that reopens after it", async () => {
    const { chrome, safari, clock, call, statuses, restartServer } = await connect();
    assert.isDefined(safari);
    const start = clock.now() + 60 * MIN;
    const end = start + 3 * 60 * MIN;
    const request = await call("set_block_schedule", {
      site,
      start_at: new Date(start).toISOString(),
      end_at: new Date(end).toISOString(),
    });
    clock.value = end - 60 * MIN;
    await chrome.reopen();
    expect((await chrome.decision()).nextAccessAt).toBe(end);
    clock.value = end + MIN;
    await safari.reopen();
    expect((await safari.ctx.store.get()).windows).toEqual([]);
    expect((await chrome.decision()).status).toBe("allowed");
    await restartServer();
    expect(await statuses(request)).toEqual({ chrome: "applied", safari: "expired" });
  });

  it("preserves a newer local choice and stops pending delivery on just the disconnected browser", async () => {
    const { chrome, safari, clock, call, statuses } = await connect();
    assert.isDefined(safari);
    const request = await call("set_daily_limit", { site, minutes: 20 });
    clock.advance(MIN);
    const local = (await safari.ctx.store.get()).rules.find((r) => r.id === site)!;
    await saveRule(safari.ctx, { ...local, dailyAllowance: { defaultMinutes: 5 } });
    await chrome.check();
    await safari.check();
    expect(await statuses(request)).toEqual({ chrome: "applied", safari: "conflict" });
    expect((await safari.decision()).allowanceMinutes).toBe(5);
    const removal = await call("remove_daily_limit", { site });
    await safari.disconnect();
    await chrome.check();
    await safari.reopen();
    expect(await statuses(removal)).toEqual({ chrome: "applied", safari: "disconnected" });
    expect((await chrome.decision()).allowanceMinutes).toBeUndefined();
    expect((await safari.decision()).allowanceMinutes).toBe(5);
  });
});
