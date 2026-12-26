import { describe, expect, it, vi } from "vitest";
import { chromeStateStore } from "@browser/storage";
import * as actions from "@core/actions";
import { applyDelivery } from "@core/assistant";
import { MemoryStateStore } from "@core/store";
import { encodeShareCode } from "@core/share";
import { creditUsage } from "@core/tracking";
import { evaluatePolicy, nextPolicyBoundary, suspendedWindowIds } from "@policy/index";
import type { Change, Delivery } from "@shared/assistant";
import type { AccessWindow } from "@shared/index";
import { Clock, MIN, at, setUsage } from "./helpers";

const url = "https://www.instagram.com/";
const monday = at(2026, 10, 2);
const limit = (minutes: number | null): Change => ({ site: "instagram", kind: "limit", minutes });
const block = (schedule: Extract<Change, { kind: "block" }>["schedule"]): Change => ({
  site: "instagram",
  kind: "block",
  schedule,
});
const office = (startMinute = 540, endMinute = 1020, timeZone = "America/New_York") =>
  block({ days: [1, 2, 3, 4, 5], startMinute, endMinute, timeZone });
const manual: AccessWindow = {
  id: "manual",
  label: "My evening",
  enabled: true,
  domains: ["instagram.com"],
  days: [1],
  startMinute: 1080,
  endMinute: 1140,
  mode: "block",
};
function setup() {
  const clock = new Clock(monday + 10 * 60 * MIN);
  const ctx = { store: new MemoryStateStore(), now: clock.now };
  let revision = 0;
  const queue = (change: Change): Delivery => ({
    requestId: "request_" + ++revision,
    revision,
    createdAt: clock.now(),
    change,
  });
  const apply = (change: Change) => applyDelivery(ctx, queue(change));
  const decision = async (time = clock.now()) => evaluatePolicy(await ctx.store.get(), url, time);
  const rule = async () => (await ctx.store.get()).rules.find((r) => r.id === "instagram")!;
  return { ctx, clock, queue, apply, decision, rule };
}

describe("assistant changes in the serialized local settings store", () => {
  it("serializes racing deliveries and local edits and never acknowledges a failed storage commit", async () => {
    const { queue, clock, rule } = setup();
    const ctx = { now: clock.now, store: chromeStateStore };
    let stored = {};
    const set = vi.fn(async (data: object) => {
      stored = structuredClone(data);
    });
    const get = async () => structuredClone(stored);
    vi.stubGlobal("chrome", { storage: { local: { get, set } } });
    try {
      const first = queue(limit(10)),
        second = queue(limit(20));
      set.mockRejectedValueOnce(new Error("disk full"));
      await expect(applyDelivery(ctx, second)).rejects.toThrow("disk full");
      expect(await Promise.all([applyDelivery(ctx, second), applyDelivery(ctx, first)])).toEqual([
        "applied",
        "conflict",
      ]);
      const pending = queue(limit(null));
      clock.advance(MIN);
      const local = actions.saveRule(ctx, {
        ...(await rule()),
        dailyAllowance: { defaultMinutes: 30 },
      });
      const result = await applyDelivery(ctx, pending);
      expect((await local).ok).toBe(true);
      expect(result).toBe("conflict");
      expect(evaluatePolicy(await ctx.store.get(), url, ctx.now()).allowanceMinutes).toBe(30);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("retains seven minutes used, unrelated switches and schedules through edits and removal", async () => {
    const { ctx, apply, decision, rule, clock } = setup();
    await ctx.store.update((s) => {
      s.feedSettings.sites.instagram.reels = true;
      return setUsage(s, 7 * MIN, "instagram", clock.now());
    });
    await actions.saveWindow(ctx, manual);
    await actions.saveRule(ctx, { ...(await rule()), showTimer: true });
    const before = await ctx.store.get();
    expect(await apply(limit(20))).toBe("applied");
    expect((await decision()).remainingMilliseconds).toBe(13 * MIN);
    expect(await apply(limit(7))).toBe("applied");
    expect((await decision()).reasons).toContain("daily-limit");
    expect(await apply(limit(null))).toBe("applied");
    expect((await decision()).status).toBe("allowed");
    expect((await decision(monday + 18 * 60 * MIN)).reasons).toContain("block-window");
    const after = await ctx.store.get();
    expect(after.windows).toEqual(before.windows);
    expect(after.usage).toEqual(before.usage);
    expect(after.feedSettings).toEqual(before.feedSettings);
    expect(after.rules.filter((r) => r.id !== "instagram")).toEqual(
      before.rules.filter((r) => r.id !== "instagram"),
    );
    expect((await rule()).showTimer).toBe(true);
    expect(actions.exportData(after)).not.toHaveProperty("restrictionEdits");
    await apply(limit(20));
    await actions.resetAll(ctx);
    expect(await ctx.store.get()).not.toHaveProperty("restrictionEdits");
  });

  it("saves a receipt with the edit, ignores duplicates after restart and rejects older deliveries", async () => {
    const { queue, ctx, clock, rule } = setup();
    const first = queue(limit(20)),
      last = queue(limit(null));
    expect(await applyDelivery(ctx, last)).toBe("applied");
    ctx.store = ctx.store.reopen();
    const saved = await ctx.store.get();
    clock.advance(86400000);
    expect(await applyDelivery(ctx, last)).toBe("applied");
    expect(await applyDelivery(ctx, first)).toBe("conflict");
    expect(await ctx.store.get()).toEqual(saved);
    expect((await rule()).dailyAllowance).toBeUndefined();
  });

  it("applies a password locally and retries the same delivery after lost acknowledgement without a second edit", async () => {
    const { ctx, queue, rule } = setup();
    const password = "test password";
    await actions.setSettingsPassword(ctx, password);
    const pending = queue(limit(20));
    expect(await applyDelivery(ctx, pending)).toBe("password");
    expect((await ctx.store.get()).passwordAttempts.failedAttempts).toBe(0);
    expect(await applyDelivery({ ...ctx, password: "wrong" }, pending)).toBe("password");
    expect((await ctx.store.get()).passwordAttempts.failedAttempts).toBe(1);
    expect((await rule()).dailyAllowance).toBeUndefined();
    expect(await applyDelivery({ ...ctx, password }, pending)).toBe("applied");
    ctx.store = ctx.store.reopen();
    expect(await applyDelivery(ctx, pending)).toBe("applied");
    expect((await rule()).dailyAllowance?.defaultMinutes).toBe(20);
  });

  it("keeps newer local choices after a prompt and across loadout changes, independently per restriction", async () => {
    const { ctx, clock, queue, rule } = setup();
    const password = "test password";
    await actions.setSettingsPassword(ctx, password);
    const auth = { ...ctx, password };
    const pending = queue(limit(20)),
      schedule = queue(office());
    expect(await applyDelivery(ctx, pending)).toBe("password");
    clock.advance(MIN);
    await actions.copyToLoadout(auth, 1);
    await actions.saveRule(auth, { ...(await rule()), dailyAllowance: { defaultMinutes: 15 } });
    expect(await applyDelivery(auth, pending)).toBe("conflict");
    expect((await rule()).dailyAllowance?.defaultMinutes).toBe(15);
    expect(await applyDelivery(auth, schedule)).toBe("applied");
    const pending2 = queue(limit(30)),
      pending3 = queue(office(1, 2));
    clock.advance(MIN);
    await actions.switchLoadout(auth, 1);
    expect(await applyDelivery(auth, pending2)).toBe("conflict");
    expect(await applyDelivery(auth, pending3)).toBe("conflict");
    expect((await ctx.store.get()).windows).toEqual([]);
    expect((await rule()).dailyAllowance).toBeUndefined();
  });

  it("a newer import or local window deletion wins, and unrelated local edits do not block delivery", async () => {
    const { ctx, clock, queue, rule, apply } = setup();
    const queued = queue(limit(10));
    clock.advance(MIN);
    await actions.saveRule(ctx, { ...(await rule()), blocked: true });
    expect(await applyDelivery(ctx, queued)).toBe("applied");
    expect((await rule()).blocked).toBe(true);
    expect(await apply(office())).toBe("applied");
    const edit = queue(office(120, 180)),
      removal = queue(limit(null));
    clock.advance(MIN);
    const incoming = actions.exportSettings(await ctx.store.get(), clock.now());
    incoming.rules.find((r) => r.id === "instagram")!.dailyAllowance = { defaultMinutes: 45 };
    await actions.importSettings(ctx, incoming);
    await actions.deleteWindow(ctx, incoming.windows[0].id);
    ctx.store = ctx.store.reopen();
    expect(await applyDelivery(ctx, edit)).toBe("conflict");
    expect(await applyDelivery(ctx, removal)).toBe("conflict");
    expect((await ctx.store.get()).windows).toEqual([]);
    expect((await rule()).dailyAllowance?.defaultMinutes).toBe(45);
  });

  it("rejects malformed deliveries and combined-site rules instead of editing another website", async () => {
    const { ctx, queue, apply, rule } = setup();
    const bad = { ...queue(limit(1)), change: { ...limit(1), blocked: true } };
    expect(await applyDelivery(ctx, bad)).toBe("conflict");
    await ctx.store.update((s) => {
      s.rules.find((r) => r.id === "instagram")!.domains.push("example.org");
      return s;
    });
    expect(await apply(limit(10))).toBe("conflict");
    expect((await rule()).dailyAllowance).toBeUndefined();
  });
});

describe("assistant block windows", () => {
  it("edits only the assistant slot, detects schedule clashes and rejects a different clock zone", async () => {
    const { ctx, apply, decision } = setup();
    await actions.saveWindow(ctx, manual);
    await actions.saveWindow(ctx, { ...manual, id: "fry", mode: "free" });
    const before = (await ctx.store.get()).windows;
    expect(await apply(office())).toBe("applied");
    expect((await decision()).nextAccessAt).toBe(monday + 17 * 60 * MIN);
    expect(await apply(office(600, 1200))).toBe("conflict");
    expect(await apply(office(600, 700, "Asia/Tokyo"))).toBe("conflict");
    expect((await decision()).nextAccessAt).toBe(monday + 17 * 60 * MIN);
    expect(await apply(office(600, 660))).toBe("applied");
    expect((await decision()).nextAccessAt).toBe(monday + 11 * 60 * MIN);
    expect(await apply(block(null))).toBe("applied");
    expect((await ctx.store.get()).windows).toEqual(before);
  });

  it("uses exact original instants on late delivery and never repeats after a share-code round trip", async () => {
    const { ctx, clock, decision, queue } = setup();
    const startAt = monday + 14 * 60 * MIN,
      endAt = monday + 17 * 60 * MIN;
    const delivery = queue(block({ startAt, endAt }));
    clock.advance(6 * 60 * MIN);
    expect(await applyDelivery(ctx, delivery)).toBe("applied");
    expect((await decision()).nextAccessAt).toBe(endAt);
    expect(nextPolicyBoundary(await ctx.store.get(), clock.now())).toBe(endAt);
    expect((await decision(endAt)).status).toBe("allowed");
    const copy = setup();
    const settings = actions.exportSettings(await ctx.store.get(), clock.now());
    expect(settings.windows[0].days).toEqual([]);
    expect((await actions.importShareCode(copy.ctx, await encodeShareCode(settings))).ok).toBe(true);
    expect((await copy.decision(startAt)).nextAccessAt).toBe(endAt);
    expect((await copy.decision(startAt + 7 * 86400000)).status).toBe("allowed");
    clock.advance(60 * MIN);
    await actions.maintain(ctx);
    expect((await ctx.store.get()).windows).toEqual([]);
    expect(await applyDelivery(ctx, queue(block({ startAt, endAt })))).toBe("expired");
    expect((await ctx.store.get()).windows).toEqual([]);
  });

  it("splits usage exactly at sub-minute boundaries and forecasts blocks longer than a week", async () => {
    const { ctx, clock, apply, decision } = setup();
    const now = clock.now();
    const startAt = now + 15_000,
      endAt = now + 45_000;
    expect(await apply(block({ startAt, endAt }))).toBe("applied");
    const state = await ctx.store.get();
    expect(nextPolicyBoundary(state, now)).toBe(startAt);
    expect(nextPolicyBoundary(state, startAt)).toBe(endAt);
    creditUsage(state, url, now, now + MIN);
    expect(Object.values(state.usage)[0].millisecondsByRule.instagram).toBe(30_000);
    const later = now + 15 * 86400000;
    expect(await apply(block({ startAt: now, endAt: later }))).toBe("applied");
    expect((await decision()).nextAccessAt).toBe(later);
  });

  it("distinguishes both occurrences of 1:30 AM when the clocks turn back", async () => {
    const { ctx, clock, apply, decision } = setup();
    const first = Date.parse("2026-11-01T01:30:00-04:00");
    const second = Date.parse("2026-11-01T01:30:00-05:00");
    const startAt = second - 10 * MIN,
      endAt = second + 10 * MIN;
    clock.value = first;
    expect(await apply(block({ startAt, endAt }))).toBe("applied");
    expect((await decision(first)).status).toBe("allowed");
    expect(nextPolicyBoundary(await ctx.store.get(), first)).toBe(startAt);
    expect((await decision(second)).nextAccessAt).toBe(endAt);
    expect((await decision(endAt)).status).toBe("allowed");
  });

  it("rejects a one-time clash, and local edits cannot keep a recurring window paused past expiry", async () => {
    const { ctx, clock, apply } = setup();
    const startAt = clock.now(),
      endAt = startAt + 60 * MIN;
    const free = { ...manual, mode: "free" as const, startMinute: 615, endMinute: 700 };
    await actions.saveWindow(ctx, free);
    expect(await apply(block({ startAt, endAt }))).toBe("conflict");
    await actions.deleteWindow(ctx, free.id);
    expect(await apply(block({ startAt, endAt }))).toBe("applied");
    await actions.saveWindow(ctx, free);
    const state = await ctx.store.get();
    expect(suspendedWindowIds(state.windows, startAt).size).toBe(2);
    expect(nextPolicyBoundary(state, startAt)).toBe(endAt);
    expect(suspendedWindowIds(state.windows, endAt).size).toBe(0);
    expect(suspendedWindowIds(state.windows, startAt).size).toBe(2);
  });
});
