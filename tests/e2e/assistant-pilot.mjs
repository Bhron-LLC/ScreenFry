// Chrome runs in a throwaway profile. Default to the in-memory Worker and require
// both the production build origin and a separate opt-in for a live smoke test.
import worker from "../../worker/src/index.ts";
import { oauthFlow, pairWithCodes } from "../../worker/test/auth-fixture.ts";
import { fixture } from "../../worker/test/fixture.ts";

const live = process.env.SCREENFRY_TEST_LIVE === "1";
const origin = live
  ? "https://screenfry-mcp.bhron-site.workers.dev"
  : "https://screenfry-mcp.test.workers.dev";
if (process.env.SCREENFRY_MCP_ORIGIN !== origin) throw Error("Unexpected pilot build origin");

export function assistantPilot({ session, cdp, evaluate, check, waitFor, open, urlOf }) {
  const env = fixture();
  // Handle the synthetic redirect in memory. Never send the code to the assistant.
  const transport = (request) => live
    ? fetch(request, { redirect: "manual", signal: AbortSignal.timeout(50000) })
    : worker.fetch(request, env);
  const flow = oauthFlow(transport, origin);
  let requests = 0;

  async function respond({ request, requestId }) {
    try {
      requests++;
      if (new URL(request.url).origin !== origin) throw new Error();
      if (live) return await cdp("Fetch.continueRequest", { requestId }, session);
      const body =
        request.postData ??
        Buffer.concat((request.postDataEntries ?? []).map(({ bytes }) => Buffer.from(bytes, "base64")));
      const response = await worker.fetch(
        new Request(request.url, {
          method: request.method,
          headers: request.headers,
          body,
        }),
        env,
      );
      await cdp(
        "Fetch.fulfillRequest",
        {
          requestId,
          responseCode: response.status,
          responseHeaders: Array.from(response.headers, ([name, value]) => ({ name, value })),
          body: Buffer.from(await response.arrayBuffer()).toString("base64"),
        },
        session,
      );
    } catch {
      // Never print the original request, token, pairing code or response.
      await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }, session).catch(() => {});
    }
  }

  async function run(dashboard, send, getState) {
    const click = (label) =>
      waitFor(
        () =>
          evaluate(
            dashboard,
            `(() => {
      const button = [...document.querySelectorAll("#assistants button")].find(
        b => !b.disabled && b.textContent.trim() === ${JSON.stringify(label)}
      );
      if (!button) return false;
      button.click();
      return true;
    })()`,
          ),
        label,
      );
    const checked = () => send({ type: "ASSISTANT", action: "check" });
    check("unlinked ScreenFry makes no assistant requests", (await checked()).ok && requests === 0);
    await click("Get pairing code");
    await waitFor(
      () => evaluate(dashboard, '!!document.querySelector("#assistants .assistant-code")'),
      "assistant pairing code",
    );
    const code = await evaluate(
      dashboard,
      'document.querySelector("#assistants .assistant-code").textContent',
    );
    const { access } = await pairWithCodes(flow, origin, [code]);
    let id = 0;
    async function tool(name, args = {}) {
      const response = await transport(
        new Request(origin + "/mcp", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + access,
            "Content-Type": "application/json",
            "MCP-Protocol-Version": "2025-11-25",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: ++id,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      );
      const { result } = await response.json();
      if (!result?.structuredContent || result.isError) throw new Error("Pilot failed at " + name);
      return result.structuredContent;
    }
    check(
      "one-time OAuth pairing links this Chrome extension",
      (await tool("list_browsers")).browsers.join() === "chrome",
    );

    const schedule = {
      id: "local-instagram",
      label: "Tomorrow",
      days: [(new Date().getDay() + 1) % 7],
      enabled: true,
      mode: "block",
      domains: ["instagram.com"],
      startMinute: 0,
      endMinute: 0,
    };
    check(
      "an independent Instagram schedule saves",
      (await send({ type: "SAVE_WINDOW", window: schedule })).ok,
    );
    const limit = async () =>
      (await getState()).rules.find((r) => r.id === "instagram")?.dailyAllowance?.defaultMinutes;
    async function edit(minutes, checkNow = true) {
      const { requestId, results } = await (minutes === null
        ? tool("remove_daily_limit", { site: "instagram" })
        : tool("set_daily_limit", { site: "instagram", minutes }));
      if (results[0]?.status !== "pending") throw new Error("Expected pending delivery");
      if (checkNow) await click("Check now");
      await waitFor(
        async () =>
          (await tool("get_request_status", { request_id: requestId })).results[0]?.status ===
          "applied",
        "Chrome delivery confirmation",
      );
    }
    await edit(20);
    check("Chrome confirms and saves a 20-minute Instagram limit", (await limit()) === 20);
    const tab = await open("https://instagram.com/direct");
    check(
      "Instagram opens with time remaining",
      await evaluate(tab.session, "!!document.querySelector('#spa')"),
    );
    await edit(0);
    await waitFor(async () => (await urlOf(tab.id)).includes("blocked.html"), "Instagram enforcement");
    check("a change to zero minutes blocks the open Instagram tab", (await limit()) === 0);
    // No Check now here: the request Chrome holds open must bring this one.
    const held = Date.now();
    await edit(15, false);
    check(
      "Chrome picks up a change by itself within 20 seconds",
      (await limit()) === 15 && Date.now() - held < 20_000,
    );
    await edit(null);
    const policy = await send({ type: "GET_POLICY", url: "https://instagram.com/direct" });
    check(
      "assistant removal restores access and preserves the local schedule",
      (await limit()) === undefined &&
        policy.data?.status === "allowed" &&
        (await getState()).windows.some((w) => w.id === schedule.id && w.enabled),
    );
    await send({ type: "DELETE_WINDOW", windowId: schedule.id });
    await cdp("Target.closeTarget", { targetId: tab.id });
    await click("Disconnect Chrome");
    await waitFor(
      async () => !(await evaluate(dashboard, '!!document.querySelector("#assistants .pill.good")')),
      "disconnect",
    );
    const before = requests;
    check(
      "disconnected Chrome stops contacting the Worker",
      (await checked()).ok && before === requests,
    );
    const revoked = await flow.send("/mcp", { headers: { Authorization: "Bearer " + access } });
    check("disconnect invalidates the synthetic grant", revoked.status === 401);
  }

  return {
    session,
    respond,
    async run(dashboard, send, getState) {
      try {
        await run(dashboard, send, getState);
      } finally {
        // Also clean up when a check fails after registration or consent.
        if (live) await send({ type: "ASSISTANT", action: "disconnect" }).catch(() => {});
      }
    },
    enable: () =>
      cdp(
        "Fetch.enable",
        {
          patterns: [{ urlPattern: origin + "/*", requestStage: "Request" }],
        },
        session,
      ),
  };
}
