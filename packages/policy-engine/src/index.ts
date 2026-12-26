import {
  DAY_MS,
  MINUTE,
  localDateKey,
  minutesSinceMidnight,
  nextLocalMidnight,
} from "@core/date";
import {
  expandDomainAliases,
  hostMatchesDomain,
  urlMatchesDomains,
} from "@core/domains";
import { shortFormBlock, siteDefinitions, siteFor } from "@feeds/index";
import type {
  AccessWindow,
  AppState,
  DayOfWeek,
  EarnGoal,
  FeedSettings,
  PolicyDecision,
  PolicyReason,
  WebsiteRule,
  WeeklySchedule,
} from "@shared/index";
const HORIZON = 8 * DAY_MS;
export function isScheduleActive(
  schedule: WeeklySchedule & Pick<AccessWindow, "once">,
  date: Date,
): boolean {
  if (schedule.once)
    return date.getTime() >= schedule.once.startAt && date.getTime() < schedule.once.endAt;
  return activeAt(
    schedule,
    date.getDay() as DayOfWeek,
    minutesSinceMidnight(date),
  );
}
/** Whether a weekly schedule is on at a minute of a weekday (no clock or time zone). */
function activeAt(
  schedule: WeeklySchedule,
  day: DayOfWeek,
  minute: number,
): boolean {
  if (schedule.startMinute === schedule.endMinute)
    return schedule.days.includes(day);
  if (schedule.startMinute < schedule.endMinute)
    return (
      schedule.days.includes(day) &&
      minute >= schedule.startMinute &&
      minute < schedule.endMinute
    );
  return (
    (schedule.days.includes(day) && minute >= schedule.startMinute) ||
    (schedule.days.includes(((day + 6) % 7) as DayOfWeek) &&
      minute < schedule.endMinute)
  );
}
export function allowanceMinutes(
  rule: WebsiteRule,
  date: Date,
): number | undefined {
  return (
    rule.dailyAllowance?.byWeekday?.[date.getDay() as DayOfWeek] ??
    rule.dailyAllowance?.defaultMinutes
  );
}
export const usageFor = (state: AppState, id: string, date: Date) =>
  state.usage[localDateKey(date)]?.millisecondsByRule[id] ?? 0;
export const matchingRules = (state: AppState, url: string) =>
  state.rules.filter((r) => r.enabled && urlMatchesDomains(url, r.domains));
export function evaluateRule(
  state: AppState,
  rule: WebsiteRule,
  now: number,
): PolicyDecision {
  const allowance = allowanceMinutes(rule, new Date(now));
  const remaining =
    allowance === undefined
      ? undefined
      : Math.max(
          0,
          allowance * MINUTE - usageFor(state, rule.id, new Date(now)),
        );
  const reasons: PolicyReason[] = [];
  if (rule.blocked) reasons.push("site-blocked");
  if (remaining === 0) reasons.push("daily-limit");
  return {
    ruleId: rule.id,
    ruleLabel: rule.label,
    status: reasons.length ? "blocked" : "allowed",
    reasons,
    allowanceMinutes: allowance,
    remainingMilliseconds: remaining,
  };
}
export function outsideWindow(
  state: AppState,
  url: string,
  now: number,
): boolean {
  const windows = runningWindows(state.windows, now).filter(
    (w) =>
      (w.mode ?? "allow") === "allow" &&
      urlMatchesDomains(url, w.domains),
  );
  return (
    windows.length > 0 &&
    !windows.some((w) => isScheduleActive(w, new Date(now)))
  );
}
/** True while any enabled block window listing this website is active. */
export function insideBlockWindow(
  state: AppState,
  url: string,
  now: number,
): boolean {
  return runningWindows(state.windows, now).some(
    (w) =>
      w.mode === "block" &&
      urlMatchesDomains(url, w.domains) &&
      isScheduleActive(w, new Date(now)),
  );
}
/** Enabled earn goals whose goal website this URL is on (its time counts toward them). */
export const earnGoalsFor = (state: AppState, url: string) =>
  (state.earnGoals ?? []).filter(
    (g) => g.enabled && urlMatchesDomains(url, g.goalDomains),
  );
const goalUsed = (state: AppState, goal: EarnGoal, now: number) =>
  state.usage[localDateKey(new Date(now))]?.millisecondsByGoal?.[goal.id] ?? 0;
export const isFryGoal = (goal: EarnGoal) => goal.reward === "fry";
/** Goal time counted today, in milliseconds. */
export const earnGoalUsed = goalUsed;
/** Times a Fry Time goal can pay out today (Infinity for no limit; 1 for unlock goals). */
export const earnGoalCap = (goal: EarnGoal) =>
  isFryGoal(goal) && goal.repeats === 0 ? Infinity : isFryGoal(goal) ? Math.max(1, goal.repeats ?? 1) : 1;
/** How many times an earn goal has been met today. */
export function earnCompletions(state: AppState, goal: EarnGoal, now: number): number {
  return Math.min(earnGoalCap(goal), Math.floor(goalUsed(state, goal, now) / (goal.minutes * MINUTE)));
}
/**
 * Time still needed on the goal website: until it's met (unlock), or until the next payout
 * of Fry Time (fry). 0 once nothing more can be earned today.
 */
export function earnRemaining(state: AppState, goal: EarnGoal, now: number): number {
  const goalMs = goal.minutes * MINUTE;
  if (earnCompletions(state, goal, now) >= earnGoalCap(goal)) return 0;
  return goalMs - (goalUsed(state, goal, now) % goalMs);
}
/** Goal time that can still count today (Infinity when a Fry Time goal has no limit). */
export function earnCapRemaining(state: AppState, goal: EarnGoal, now: number): number {
  return Math.max(0, earnGoalCap(goal) * goal.minutes * MINUTE - goalUsed(state, goal, now));
}
/** Enabled "unlock" goals keeping this website locked right now (goal not met today). */
export const earnGoalsLocking = (state: AppState, url: string, now: number) =>
  (state.earnGoals ?? []).filter(
    (g) =>
      g.enabled &&
      !isFryGoal(g) &&
      urlMatchesDomains(url, g.lockedDomains) &&
      earnRemaining(state, g, now) > 0,
  );
/**
 * Where earned Fry Time is counted: one pool per goal, shared by all its websites, so 2
 * minutes on X and 3 on YouTube use 5 of it.
 */
export const earnedFryKey = (goal: EarnGoal) => `earn:${goal.id}`;
/** Fry Time a goal pays for its nth completion of the day (1 = first). */
export function fryMinutesForCompletion(goal: EarnGoal, n: number): number {
  const schedule = goal.fryMinutesSchedule;
  if (schedule?.length) return schedule[Math.min(n, schedule.length) - 1];
  return goal.fryMinutes ?? 0;
}
/** Fry Time earned after this many completions: every payout adds to the pool. */
export function fryEarnedMinutes(goal: EarnGoal, completions: number): number {
  let total = 0;
  for (let n = 1; n <= completions; n++) total += fryMinutesForCompletion(goal, n);
  return total;
}
/**
 * Earned Fry Time left today from one goal, on any of its websites: everything earned so
 * far minus everything used (5 earned, 2 used, 5 more earned leaves 8).
 */
export function earnedFryRemaining(state: AppState, goal: EarnGoal, now: number): number {
  const earned = fryEarnedMinutes(goal, earnCompletions(state, goal, now)) * MINUTE;
  const key = earnedFryKey(goal);
  const byWindow = state.usage[localDateKey(new Date(now))]?.millisecondsByWindow ?? {};
  // Before 0.7.3 it was counted per website ("earn:<goal>:<site>"); those count too.
  const used = Object.entries(byWindow)
    .filter(([k]) => k === key || k.startsWith(`${key}:`))
    .reduce((total, [, ms]) => total + ms, 0);
  return Math.max(0, earned - used);
}
/** The earn goal whose earned Fry Time is pausing this website's feed blocking, if any. */
export function activeEarnedFry(state: AppState, url: string, now: number) {
  let best: { goal: EarnGoal; remaining: number } | undefined;
  for (const goal of state.earnGoals ?? []) {
    if (!goal.enabled || !isFryGoal(goal) || !urlMatchesDomains(url, goal.lockedDomains)) continue;
    const remaining = earnedFryRemaining(state, goal, now);
    if (remaining > 0 && (!best || remaining > best.remaining)) best = { goal, remaining };
  }
  return best;
}
/** A website Fry Time can do something on: it has a filter on, and nothing blocks it. */
export function fryTimeHasEffect(state: AppState, url: string, now: number): boolean {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  const site = siteFor(host);
  if (!site || !Object.values(state.feedSettings.sites[site.site] ?? {}).some(Boolean)) return false;
  const blocked =
    matchingRules(state, url).some((r) => evaluateRule(state, r, now).status === "blocked") ||
    outsideWindow(state, url, now) ||
    insideBlockWindow(state, url, now) ||
    earnGoalsLocking(state, url, now).length > 0;
  return !blocked;
}
export const freeWindowsFor = (state: AppState, url: string, now = Date.now()) =>
  runningWindows(state.windows, now).filter(
    (w) => w.mode === "free" && urlMatchesDomains(url, w.domains),
  );
/** The key a Fry Time budget uses for a domain: its site id ("youtube"), else the domain. */
export const fryKeyForDomain = (domain: string) => siteFor(domain)?.site ?? domain;
/** Which of the window's websites a URL belongs to, as a Fry Time key. */
export function fryKeyFor(window: AccessWindow, url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    /* not a web address */
  }
  const site = siteFor(host)?.site;
  if (site) return site;
  return window.domains.find((d) => hostMatchesDomain(host, d)) ?? host;
}
/** A website's Fry Time minutes in a window; undefined means the whole window. */
export function fryMinutesFor(window: AccessWindow, key: string): number | undefined {
  return window.freeMinutesBySite
    ? window.freeMinutesBySite[key]
    : window.freeMinutes;
}
/** Where a website's Fry Time use in a window is counted (per website, per day). */
export const fryUsageKey = (window: AccessWindow, key: string) => `${window.id}:${key}`;
/**
 * Fry Time left today for this website in a Fry Time window; undefined when it has no
 * budget. Each website has its own minutes: one running out doesn't end another's.
 */
export function freeTimeRemaining(
  state: AppState,
  window: AccessWindow,
  url: string,
  now: number,
): number | undefined {
  const key = fryKeyFor(window, url);
  const budget = fryMinutesFor(window, key);
  if (budget === undefined) return undefined;
  const used =
    state.usage[localDateKey(new Date(now))]?.millisecondsByWindow?.[
      fryUsageKey(window, key)
    ] ?? 0;
  return Math.max(0, budget * MINUTE - used);
}
/**
 * The free-time window currently pausing this website's feed blocking, if any: one that is
 * on now and still has free time left today. An unbudgeted window beats a budgeted one.
 */
export function activeFreeTime(
  state: AppState,
  url: string,
  now: number,
): PolicyDecision["freeTime"] {
  // Fry Time only lifts filters: with none on this website it has nothing to do, and a block
  // (the site switched off, its limit, a window, an earn lock) outranks it. Either way it
  // isn't running and none of its minutes are used.
  if (!fryTimeHasEffect(state, url, now)) return undefined;
  let best: PolicyDecision["freeTime"];
  for (const w of freeWindowsFor(state, url, now)) {
    if (!isScheduleActive(w, new Date(now))) continue;
    const remaining = freeTimeRemaining(state, w, url, now);
    if (remaining === 0) continue;
    if (
      !best ||
      (best.remainingMilliseconds !== undefined &&
        (remaining === undefined || remaining > best.remainingMilliseconds))
    )
      best = { windowId: w.id, label: w.label, remainingMilliseconds: remaining };
  }
  // Earned Fry Time is used only when no Fry Time window is already pausing the feeds.
  if (!best) {
    const earned = activeEarnedFry(state, url, now);
    if (earned)
      best = {
        windowId: `earn:${earned.goal.id}`,
        label: earned.goal.label,
        remainingMilliseconds: earned.remaining,
        earned: true,
      };
  }
  return best;
}
/**
 * Why free time isn't running for a website that has free-time windows, and when it next
 * starts: either a window is on but today's minutes are spent, or no window is on.
 */
export function freeTimeOff(
  state: AppState,
  url: string,
  now: number,
): PolicyDecision["freeTimeOff"] {
  const windows = freeWindowsFor(state, url, now);
  if (!windows.length || activeFreeTime(state, url, now)) return undefined;
  const spent = windows.find((w) => isScheduleActive(w, new Date(now)));
  const nextAt = candidateTimes(windows, now, now + HORIZON).find((at) =>
    activeFreeTime(state, url, at),
  );
  const next = windows.find(
    (w) => nextAt !== undefined && isScheduleActive(w, new Date(nextAt)),
  );
  return {
    state: spent ? "used-up" : "not-started",
    label: (spent ?? next ?? windows[0]).label,
    ...(nextAt === undefined ? {} : { nextAt }),
  };
}
/**
 * The feed settings in force on this page: the saved ones, with this website's feed and
 * short-form blocking switched off while its free time is running.
 */
export function effectiveFeedSettings(
  state: AppState,
  url: string,
  now: number,
): FeedSettings {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return state.feedSettings;
  }
  const site = siteFor(host);
  if (!site || !activeFreeTime(state, url, now)) return state.feedSettings;
  const feeds = structuredClone(state.feedSettings);
  for (const key of Object.keys(feeds.sites[site.site] ?? {}))
    feeds.sites[site.site][key] = false;
  return feeds;
}
function decisionAt(
  state: AppState,
  url: string,
  at: number,
  base = at,
): PolicyDecision {
  const reasons: PolicyReason[] = [];
  const rules = matchingRules(state, url);
  const decisions = rules.map((r) => {
    const d = evaluateRule(state, r, at);
    // Forecasts use today's remaining budget and a fresh budget on future calendar days.
    if (
      localDateKey(new Date(at)) !== localDateKey(new Date(base)) &&
      !r.blocked
    ) {
      const allowance = allowanceMinutes(r, new Date(at));
      return {
        ...d,
        status: allowance === 0 ? "blocked" : "allowed",
        reasons: allowance === 0 ? ["daily-limit"] : [],
      } as PolicyDecision;
    }
    return d;
  });
  reasons.push(...decisions.flatMap((d) => d.reasons));
  if (outsideWindow(state, url, at)) reasons.push("outside-window");
  if (insideBlockWindow(state, url, at)) reasons.push("block-window");
  if (earnGoalsLocking(state, url, at).length) reasons.push("earn-locked");
  const short = shortFormBlock(effectiveFeedSettings(state, url, at), url);
  if (short) reasons.push("short-form");
  const primary =
    decisions.find((d) => d.status === "blocked") ??
    decisions
      .filter((d) => d.remainingMilliseconds !== undefined)
      .sort((a, b) => a.remainingMilliseconds! - b.remainingMilliseconds!)[0] ??
    decisions[0];
  return {
    ...primary,
    ruleLabel: short ?? primary?.ruleLabel,
    status: reasons.length ? "blocked" : "allowed",
    reasons: [...new Set(reasons)],
  };
}
export function evaluatePolicy(
  state: AppState,
  url: string,
  now: number,
): PolicyDecision {
  const result = decisionAt(state, url, now);
  const freeTime = activeFreeTime(state, url, now);
  if (freeTime) result.freeTime = freeTime;
  const off = freeTimeOff(state, url, now);
  if (off) result.freeTimeOff = off;
  const locking = earnGoalsLocking(state, url, now);
  if (locking.length) {
    // Every goal must be met; show the one furthest from done.
    const goal = locking
      .map((g) => ({ g, left: earnRemaining(state, g, now) }))
      .sort((a, b) => b.left - a.left)[0];
    result.earn = {
      goalId: goal.g.id,
      label: goal.g.label,
      goalDomain: goal.g.goalDomains[0],
      minutes: goal.g.minutes,
      remainingMilliseconds: goal.left,
    };
    result.ruleLabel ??= lockedLabel(goal.g, url);
  }
  if (
    result.status !== "blocked" ||
    result.reasons.includes("short-form") ||
    result.reasons.includes("site-blocked") ||
    // Only time on the goal website unlocks it, never the clock (midnight locks it again).
    locking.length
  )
    return result;
  // Status only changes at local midnight (allowances reset) or at a window's start or end,
  // so checking those moments finds the same answer as a minute-by-minute scan, far faster.
  // A one-time block can last longer than a week. Skip directly to its last instant.
  let from = now;
  for (const w of runningWindows(state.windows, now))
    if (w.once && isScheduleActive(w, new Date(now)) && urlMatchesDomains(url, w.domains))
      from = Math.max(from, w.once.endAt - 1);
  for (const at of candidateTimes(state.windows, from, from + HORIZON))
    if (decisionAt(state, url, at, now).status === "allowed") {
      result.nextAccessAt = at;
      break;
    }
  return result;
}
/** A locked website's name for block screens: its registry name, else its domain. */
function lockedLabel(goal: EarnGoal, url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    /* not a web address */
  }
  return (
    siteFor(host)?.name ??
    goal.lockedDomains.find((d) => hostMatchesDomain(host, d)) ??
    host
  );
}
/**
 * Sorted, de-duplicated moments after `now` and up to `until` when a decision can change:
 * every local midnight and every enabled window's start and end minute on each day.
 */
function candidateTimes(
  windows: AppState["windows"],
  now: number,
  until: number,
): number[] {
  const times = new Set<number>();
  // Include paused windows too: once a temporary conflict expires they may resume.
  const enabled = windows.filter((w) => w.enabled && !w.once);
  for (const w of windows)
    if (w.enabled && w.once) {
      times.add(w.once.startAt);
      times.add(w.once.endAt);
    }
  const first = new Date(now);
  for (let day = -1; ; day++) {
    const y = first.getFullYear(),
      m = first.getMonth(),
      d = first.getDate() + day;
    const midnight = new Date(y, m, d).getTime();
    if (!Number.isFinite(midnight) || midnight > until) break;
    times.add(midnight);
    for (const w of enabled)
      for (const minute of [w.startMinute, w.endMinute])
        times.add(new Date(y, m, d, 0, minute).getTime());
  }
  return [...times]
    .filter((t) => t > now && t <= until)
    .sort((a, b) => a - b);
}
export function nextPolicyBoundary(state: AppState, now: number): number {
  const midnight = nextLocalMidnight(new Date(now));
  let next = midnight;
  for (const w of state.windows)
    if (w.enabled && w.once && w.once.endAt > now)
      next = Math.min(next, w.once.endAt);
  for (const w of runningWindows(state.windows, now)) {
    const active = isScheduleActive(w, new Date(now));
    for (const at of candidateTimes([w], now, midnight))
      if (at < next && isScheduleActive(w, new Date(at)) !== active) {
        next = at;
        break;
      }
  }
  return next;
}

/**
 * Two windows contradict when one blocks a website while the other, at the same time, allows
 * it (an allow window) or opens its feeds (free time): inside the overlap they say opposite
 * things. Allow + allow, block + block and allow + free time can coexist.
 */
export interface WindowConflict {
  other: AccessWindow;
  /** Site names (or domains) both windows list. */
  sites: string[];
  /** The first overlapping minute of the week, starting Monday. */
  day: DayOfWeek;
  minute: number;
}
const contradicts = (a: AccessWindow, b: AccessWindow) => {
  const modes = new Set([a.mode ?? "allow", b.mode ?? "allow"]);
  return modes.has("block") && modes.size === 2;
};
function sharedSites(a: AccessWindow, b: AccessWindow): string[] {
  const shared = a.domains.filter((d) =>
    b.domains.some((e) => hostMatchesDomain(d, e) || hostMatchesDomain(e, d)),
  );
  const names = shared.map(
    (d) =>
      siteDefinitions.find((site) =>
        expandDomainAliases(site.domains).some((sd) => hostMatchesDomain(d, sd)),
      )?.name ?? d,
  );
  return [...new Set(names)];
}
const WEEK_ORDER: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0];
/** Conflicts between `window` and the other enabled windows; none when it is disabled. */
export function windowConflicts(
  windows: AccessWindow[],
  window: AccessWindow,
  now = Date.now(),
): WindowConflict[] {
  if (!window.enabled) return [];
  const conflicts: WindowConflict[] = [];
  for (const other of windows) {
    if (other.id === window.id || !other.enabled || !contradicts(window, other))
      continue;
    const sites = sharedSites(window, other);
    if (!sites.length) continue;
    const once = window.once ?? other.once;
    if (once) {
      // Check real instants, including both runs of a repeated hour. A weekly slot
      // can be skipped on a spring clock change, so allow for a second occurrence.
      if (once.endAt <= now) continue;
      const weekly = window.once ? other : window;
      const until = Math.min(once.endAt, once.startAt + 15 * DAY_MS);
      for (let t = Math.floor(once.startAt / MINUTE) * MINUTE; t < until; t += MINUTE) {
        const date = new Date(t);
        if (isScheduleActive(weekly, date)) {
          conflicts.push({ other, sites, day: date.getDay() as DayOfWeek, minute: minutesSinceMidnight(date) });
          break;
        }
      }
      continue;
    }
    search: for (const day of WEEK_ORDER)
      for (let minute = 0; minute < 1440; minute++)
        if (activeAt(window, day, minute) && activeAt(other, day, minute)) {
          conflicts.push({ other, sites, day, minute });
          break search;
        }
  }
  return conflicts;
}
const suspendedCache = new WeakMap<AccessWindow[], { ids: Set<string>; from: number; until: number }>();
/**
 * Enabled windows that contradict another enabled window. A contradiction is saved (so it
 * can be fixed by editing either window), but neither side runs until it is reconciled:
 * ScreenFry never guesses which of two opposite instructions was meant.
 */
export function suspendedWindowIds(windows: AccessWindow[], now = Date.now()): Set<string> {
  const cached = suspendedCache.get(windows);
  if (cached && cached.from <= now && now < cached.until) return cached.ids;
  // Forecasts and usage checkpoints can evaluate the same state on either side of expiry.
  let from = -Infinity, until = Infinity;
  for (const { once } of windows) {
    if (!once) continue;
    if (once.endAt <= now) from = Math.max(from, once.endAt);
    else until = Math.min(until, once.endAt);
  }
  const ids = new Set(
    windows.filter((w) => windowConflicts(windows, w, now).length).map((w) => w.id),
  );
  suspendedCache.set(windows, { ids, from, until });
  return ids;
}
/** Windows that are switched on and not paused by a contradiction. */
export function runningWindows(windows: AccessWindow[], now = Date.now()): AccessWindow[] {
  const suspended = suspendedWindowIds(windows, now);
  return windows.filter((w) => w.enabled && (!w.once || w.once.endAt > now) && !suspended.has(w.id));
}
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const listSites = (sites: string[]) =>
  sites.length < 3
    ? sites.join(" and ")
    : `${sites.slice(0, -1).join(", ")} and ${sites.at(-1)}`;
/** A sentence explaining a conflict, for errors and the window editor. */
export function describeConflict(
  window: AccessWindow,
  conflict: WindowConflict,
): string {
  const hour = Math.floor(conflict.minute / 60),
    minute = String(conflict.minute % 60).padStart(2, "0");
  const time = `${((hour + 11) % 12) + 1}:${minute} ${hour < 12 ? "AM" : "PM"}`;
  const blocking = (window.mode ?? "allow") === "block" ? window : conflict.other;
  const opening = blocking === window ? conflict.other : window;
  const one = conflict.sites.length === 1;
  const kind =
    opening.mode === "free"
      ? `opens ${one ? "its" : "their"} feeds`
      : `allows ${one ? "it" : "them"}`;
  return `“${blocking.label}” blocks ${listSites(conflict.sites)} while “${opening.label}” ${kind} (overlap starts ${DAY_NAMES[conflict.day]} ${time}). Both are paused until you change the times, days or websites so they don’t overlap.`;
}
