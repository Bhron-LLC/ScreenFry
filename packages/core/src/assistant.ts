import type { AppState } from "@shared/index";
import { isDelivery, type Change, type Delivery } from "@shared/assistant";
import { windowConflicts } from "@policy/index";
import { protectedUpdate, sanitizeRule, sanitizeWindow, type ActionContext } from "./actions";
import { blockId, limitId } from "./restriction-edits";
import { defaultRules } from "./sites";

type Result = "applied" | "conflict" | "expired";
const keyFor = (change: Change) =>
  change.kind === "limit" ? limitId(change.site) : blockId(change.site);

function applyChange(state: AppState, change: Change, now: number): Result {
  const site = defaultRules().find((r) => r.id === change.site);
  if (!site) return "conflict";
  // One restriction cannot authorize changing another site in a combined or legacy rule.
  const onlySite = (domains: string[]) =>
    domains.length === site.domains.length && site.domains.every((d) => domains.includes(d));
  if (change.kind === "limit") {
    const existing = state.rules.find((r) => r.domains.includes(site.domains[0]));
    if (!existing || !onlySite(existing.domains)) return "conflict";
    if (!existing.enabled && change.minutes !== null) return "conflict";
    const { rule } = sanitizeRule(
      {
        ...existing,
        dailyAllowance: change.minutes === null ? undefined : { defaultMinutes: change.minutes },
      },
      now,
    );
    if (!rule) return "conflict";
    // Keep ids (and all usage keyed by them), feed controls, manual blocks and timers.
    existing.dailyAllowance = rule.dailyAllowance;
    existing.updatedAt = rule.updatedAt;
    return "applied";
  }

  const id = blockId(change.site);
  const matches = state.windows.filter((w) => w.id === id);
  if (matches.length > 1 || matches.some((w) => w.mode !== "block" || !onlySite(w.domains)))
    return "conflict";
  const others = state.windows.filter((w) => w.id !== id);
  const schedule = change.schedule;
  if (schedule === null) {
    state.windows = others;
    return "applied";
  }

  if ("startAt" in schedule) {
    if (schedule.endAt <= now) return "expired";
  } else {
    // Recurring ScreenFry windows follow the browser's local clock. Never silently
    // reinterpret a request made for a different time zone.
    if (schedule.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return "conflict";
  }
  const { window } = sanitizeWindow({
    id,
    label: `Assistant · ${site.label}`,
    mode: "block",
    domains: site.domains,
    enabled: true,
    ...("startAt" in schedule ? { once: schedule, days: [], startMinute: 0, endMinute: 0 } : schedule),
  });
  if (!window || windowConflicts(others, window, now).length) return "conflict";
  state.windows = [...others, window];
  return "applied";
}

/**
 * Save the result and the edit together. A lost acknowledgement can then be retried
 * after the background worker sleeps without changing settings or usage a second time.
 */
export async function applyDelivery(
  ctx: ActionContext,
  delivery: Delivery,
): Promise<Result | "password"> {
  if (!isDelivery(delivery)) return "conflict";
  const { change, revision, createdAt } = delivery;
  const key = keyFor(change);
  const replay = (state: AppState) => {
    const receipt = state.restrictionEdits?.[key]?.receipt;
    if (receipt && revision <= receipt.revision)
      return revision === receipt.revision ? receipt.result : "conflict";
  };

  // Returning an existing receipt needs no password. New writes still authenticate and
  // re-check the latest revision inside the serialized update after any password prompt.
  const saved = await ctx.store.get();
  const previous = replay(saved);
  if (previous) return previous;
  if (saved.settingsPassword && !ctx.password) return "password";

  let result: Result = "conflict";
  const update = await protectedUpdate(
    ctx,
    (state) => {
      const duplicate = replay(state);
      if (duplicate) {
        result = duplicate;
        return state;
      }
      const edits = (state.restrictionEdits ??= {});
      const entry = (edits[key] ??= {});
      result =
        entry.localAt !== undefined && entry.localAt >= createdAt
          ? "conflict"
          : applyChange(state, change, ctx.now());
      entry.receipt = { revision, result };
      return state;
    },
    "delivery",
  );
  return update.ok ? result : "password";
}
