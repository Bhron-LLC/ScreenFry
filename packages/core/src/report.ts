import type { AppState } from "@shared/index";
import { MINUTE, localDateKey } from "./date";
import { USAGE_RETENTION_DAYS } from "./defaults";
import { launchSites } from "./sites";

/**
 * Weekly report: the time ScreenFry already measures (website rules only, kept in this
 * browser) added up by week, Monday to Sunday in local time, with the totals put in
 * perspective. Nothing new is recorded for it.
 */
const HOUR = 60 * MINUTE;
/** Hours awake in a day, for "share of your waking hours". */
export const WAKING_HOURS_PER_DAY = 16;

export interface SiteWeek {
  id: string;
  label: string;
  color?: string;
  symbol?: string;
  totalMs: number;
  /** Monday first. */
  dailyMs: number[];
  /** Per day counted (see `WeeklyReport.daysCounted`). */
  averageMs: number;
  /** Index into `dailyMs` of the day with the most time. */
  busiestDay: number;
  previousMs: number;
  /** Days a year this pace adds up to. */
  daysPerYear: number;
  perspective?: Perspective;
}
export interface WeeklyReport {
  /** Monday's date key. */
  weekStart: string;
  /** The seven date keys, Monday first. */
  days: string[];
  /** 7 for a past week; days so far (today included) for the current one. */
  daysCounted: number;
  current: boolean;
  totalMs: number;
  dailyMs: number[];
  averageMs: number;
  busiestDay: number;
  previousTotalMs: number;
  /** Websites with time this week, most time first. */
  sites: SiteWeek[];
  perspective?: Perspective;
  /** Share (0–1) of the waking hours in the days counted. */
  wakingShare: number;
  /** Usage is kept for this week's predecessor, so the page can go back. */
  hasEarlierWeek: boolean;
}

/** Monday 00:00 local time of the week holding `date`. */
export function startOfWeek(date: Date): Date {
  const daysSinceMonday = (date.getDay() + 6) % 7;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysSinceMonday);
}
const weekDays = (monday: Date) =>
  Array.from({ length: 7 }, (_, i) =>
    localDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)),
  );

function labelFor(state: AppState, id: string) {
  const site = launchSites.find((s) => s.id === id);
  const rule = state.rules.find((r) => r.id === id);
  if (!site && !rule) return undefined;
  return { label: rule?.label || site!.name, color: site?.color, symbol: site?.symbol };
}

function weekTotals(state: AppState, days: string[]) {
  const byRule = new Map<string, number[]>();
  for (const [i, key] of days.entries())
    for (const [id, ms] of Object.entries(state.usage[key]?.millisecondsByRule ?? {})) {
      if (!(ms > 0)) continue;
      const daily = byRule.get(id) ?? Array<number>(7).fill(0);
      daily[i] += ms;
      byRule.set(id, daily);
    }
  return byRule;
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const busiest = (values: number[]) => values.indexOf(Math.max(...values));

/** The report for the week `weeksAgo` weeks before the one holding `now` (0: this week). */
export function weeklyReport(state: AppState, now: number, weeksAgo = 0): WeeklyReport {
  const today = new Date(now);
  const thisMonday = startOfWeek(today);
  const monday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7 * weeksAgo);
  const previousMonday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7);
  const days = weekDays(monday);
  const current = weeksAgo === 0;
  const daysCounted = current ? days.indexOf(localDateKey(today)) + 1 : 7;
  const thisWeek = weekTotals(state, days);
  const lastWeek = weekTotals(state, weekDays(previousMonday));

  const used = new Set<string>();
  const sites: SiteWeek[] = [];
  for (const [id, dailyMs] of thisWeek) {
    const about = labelFor(state, id);
    if (!about) continue;
    const totalMs = sum(dailyMs);
    const averageMs = totalMs / daysCounted;
    sites.push({
      id,
      ...about,
      totalMs,
      dailyMs,
      averageMs,
      busiestDay: busiest(dailyMs),
      previousMs: sum(lastWeek.get(id) ?? []),
      daysPerYear: (averageMs * 365) / (24 * HOUR),
      perspective: perspective(totalMs, `${days[0]}:${id}`, used),
    });
  }
  sites.sort((a, b) => b.totalMs - a.totalMs);
  const dailyMs = days.map((_, i) => sum(sites.map((s) => s.dailyMs[i])));
  const totalMs = sum(dailyMs);
  const previousTotalMs = sum(
    [...lastWeek].filter(([id]) => labelFor(state, id)).map(([, daily]) => sum(daily)),
  );
  const oldest = new Date(now - USAGE_RETENTION_DAYS * 24 * HOUR);
  return {
    weekStart: days[0],
    days,
    daysCounted,
    current,
    totalMs,
    dailyMs,
    averageMs: totalMs / daysCounted,
    busiestDay: busiest(dailyMs),
    previousTotalMs,
    sites,
    perspective: perspective(totalMs, days[0], new Set()),
    wakingShare: totalMs / (daysCounted * WAKING_HOURS_PER_DAY * HOUR),
    hasEarlierWeek: previousMonday.getTime() + 7 * 24 * HOUR > oldest.getTime(),
  };
}

/* ---------------------------------------------------------------- perspective */

export interface Comparison {
  id: string;
  minutes: number;
  /** "watched Shrek 5 times back to back": completes "You could have …". */
  phrase: (count: number) => string;
}
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** "an episode", "three episodes", "18 episodes": words read better for small counts. */
const plural = (n: number, one: string, many = `${one}s`) =>
  n === 1 ? `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}` : `${WORDS[n] ?? n} ${many}`;
/**
 * Shows, movies, books and drives, shortest first (approximate: books at 250 words a minute,
 * drives without traffic). Counts are whole repeats; the rest is "left over".
 */
export const COMPARISONS: Comparison[] = [
  { id: "bluey", minutes: 7, phrase: (n) => `watched ${plural(n, "episode")} of Bluey` },
  { id: "office", minutes: 22, phrase: (n) => `watched ${plural(n, "episode")} of The Office` },
  {
    id: "shrek",
    minutes: 90,
    phrase: (n) => (n === 1 ? "watched all of Shrek" : `watched Shrek ${times(n)} back to back`),
  },
  { id: "gatsby", minutes: 190, phrase: (n) => `read The Great Gatsby ${n === 1 ? "cover to cover" : times(n)}` },
  { id: "titanic", minutes: 195, phrase: (n) => (n === 1 ? "sat through all of Titanic" : `sat through Titanic ${times(n)}`) },
  { id: "nyc-dc", minutes: 255, phrase: (n) => `driven from NYC to DC${n === 1 ? "" : ` ${times(n)}`}` },
  {
    id: "potter",
    minutes: 310,
    phrase: (n) => `read the first Harry Potter book ${n === 1 ? "cover to cover" : times(n)}`,
  },
  {
    id: "rings",
    minutes: 682,
    phrase: (n) => `watched the extended Lord of the Rings trilogy ${times(n)}`,
  },
  { id: "nyc-la", minutes: 41 * 60, phrase: (n) => `driven from NYC to LA${n === 1 ? "" : ` ${times(n)}`}` },
  { id: "breaking-bad", minutes: 62 * 47, phrase: (n) => `watched all of Breaking Bad ${times(n)}` },
  { id: "friends", minutes: 236 * 22, phrase: (n) => `watched every episode of Friends ${times(n)}` },
];
/** Fewer whole repeats than this reads as a stretch; more stops meaning anything. */
const MIN_COUNT = 1,
  MAX_COUNT = 20;

export interface Perspective {
  comparison: string;
  count: number;
  leftoverMs: number;
  /** "You could have watched Shrek 5 times back to back and still had about 30 minutes left." */
  text: string;
}

/** "about 30 minutes", "about 1 hour 20 minutes": rounded, since the point isn't precision. */
export function roughDuration(ms: number): string {
  const minutes = ms / MINUTE;
  if (minutes < 60) {
    const m = Math.max(5, Math.round(minutes / 5) * 5);
    return m === 60 ? "about an hour" : `about ${m} minutes`;
  }
  const rounded = Math.round(minutes / 10) * 10;
  const h = Math.floor(rounded / 60),
    m = rounded % 60;
  return `about ${h === 1 ? "an hour" : `${h} hours`}${m ? ` ${m} minutes` : ""}`;
}

function hash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/**
 * The time as something else it could have been. The pick depends only on `seed` (the week and
 * website), so a report reads the same every time it opens; `used` keeps one report from
 * repeating a comparison while others fit. Under 7 minutes there's nothing to say.
 */
export function perspective(ms: number, seed: string, used: Set<string> = new Set()): Perspective | undefined {
  const fits = COMPARISONS.filter((c) => {
    const n = Math.floor(ms / (c.minutes * MINUTE));
    return n >= MIN_COUNT && n <= MAX_COUNT;
  });
  if (!fits.length) {
    // Every episode of Friends more than 20 times over: say it anyway.
    const last = COMPARISONS[COMPARISONS.length - 1];
    if (ms < last.minutes * MINUTE) return;
    fits.push(last);
  }
  const fresh = fits.filter((c) => !used.has(c.id));
  const pool = fresh.length ? fresh : fits;
  const choice = pool[hash(seed) % pool.length];
  used.add(choice.id);
  const unit = choice.minutes * MINUTE;
  const count = Math.floor(ms / unit);
  const leftoverMs = ms - count * unit;
  const rest = leftoverMs >= 5 * MINUTE ? ` and still had ${roughDuration(leftoverMs)} left` : "";
  return {
    comparison: choice.id,
    count,
    leftoverMs,
    text: `You could have ${choice.phrase(count)}${rest}.`,
  };
}
