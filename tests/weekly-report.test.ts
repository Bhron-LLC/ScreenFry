import { describe, expect, it } from "vitest";
import * as actions from "@core/actions";
import { createDefaultState, migrateState } from "@core/defaults";
import { MemoryStateStore } from "@core/store";
import {
  COMPARISONS,
  perspective,
  roughDuration,
  startOfWeek,
  weeklyReport,
} from "@core/report";
import { openScreenFryPage } from "@browser/urls";
import { at, Clock, MIN, setUsage } from "./helpers";

const HOUR = 60 * MIN;
// Wednesday, December 23, 2026 (America/New_York in tests).
const WEDNESDAY = at(2026, 11, 23, 15);

describe("weekly report", () => {
  it("weeks run Monday to Sunday in local time", () => {
    expect(startOfWeek(new Date(WEDNESDAY)).getTime()).toBe(at(2026, 11, 21));
    expect(startOfWeek(new Date(at(2026, 11, 27, 23))).getTime()).toBe(at(2026, 11, 21)); // Sunday
    expect(startOfWeek(new Date(at(2026, 11, 28, 0, 1))).getTime()).toBe(at(2026, 11, 28)); // Monday
  });

  it("weeks across a daylight-saving change still have seven days", () => {
    // Clocks went back on Sunday, November 1, 2026.
    const report = weeklyReport(createDefaultState(), at(2026, 10, 1, 12));
    expect(report.days).toEqual([
      "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01",
    ]);
  });

  it("adds up each website, with daily averages over the days so far", () => {
    const state = createDefaultState();
    setUsage(state, 3 * HOUR, "x", at(2026, 11, 21, 10)); // Monday
    setUsage(state, 4 * HOUR, "x", at(2026, 11, 22, 10)); // Tuesday
    setUsage(state, 1 * HOUR, "x", WEDNESDAY);
    setUsage(state, 30 * MIN, "youtube", WEDNESDAY);
    const report = weeklyReport(state, WEDNESDAY);
    expect(report.current).toBe(true);
    expect(report.daysCounted).toBe(3);
    expect(report.totalMs).toBe(8.5 * HOUR);
    expect(report.averageMs).toBeCloseTo((8.5 * HOUR) / 3);
    expect(report.sites.map((s) => [s.id, s.totalMs])).toEqual([
      ["x", 8 * HOUR],
      ["youtube", 30 * MIN],
    ]);
    const x = report.sites[0];
    expect(x.label).toBe("X");
    expect(x.dailyMs.slice(0, 3)).toEqual([3 * HOUR, 4 * HOUR, 1 * HOUR]);
    expect(x.busiestDay).toBe(1);
    expect(report.dailyMs[2]).toBe(1.5 * HOUR);
    expect(report.busiestDay).toBe(1);
    // 8.5 h of 3 × 16 waking hours.
    expect(report.wakingShare).toBeCloseTo(8.5 / 48);
  });

  it("past weeks average over seven days and compare with the week before", () => {
    const state = createDefaultState();
    setUsage(state, 7 * HOUR, "reddit", at(2026, 11, 16, 9)); // week of Dec 14
    setUsage(state, 2 * HOUR, "reddit", at(2026, 11, 9, 9)); // week of Dec 7
    const last = weeklyReport(state, WEDNESDAY, 1);
    expect(last.current).toBe(false);
    expect(last.weekStart).toBe("2026-12-14");
    expect(last.daysCounted).toBe(7);
    expect(last.averageMs).toBe(HOUR);
    expect(last.previousTotalMs).toBe(2 * HOUR);
    expect(last.sites[0].previousMs).toBe(2 * HOUR);
    expect(last.sites[0].daysPerYear).toBeCloseTo(365 / 24);
  });

  it("skips usage for rules that no longer exist and aren't a launch website", () => {
    const state = createDefaultState();
    setUsage(state, HOUR, "deleted-custom-rule", WEDNESDAY);
    setUsage(state, HOUR, "youtube", WEDNESDAY);
    const report = weeklyReport(state, WEDNESDAY);
    expect(report.sites.map((s) => s.id)).toEqual(["youtube"]);
    expect(report.totalMs).toBe(HOUR);
  });

  it("an empty week has no perspective and doesn't divide by zero", () => {
    const report = weeklyReport(createDefaultState(), at(2026, 11, 21, 0, 5));
    expect(report.daysCounted).toBe(1);
    expect(report.totalMs).toBe(0);
    expect(report.sites).toEqual([]);
    expect(report.perspective).toBeUndefined();
  });

  it("can go back only as far as usage is kept", () => {
    const state = createDefaultState();
    expect(weeklyReport(state, WEDNESDAY, 1).hasEarlierWeek).toBe(true);
    expect(weeklyReport(state, WEDNESDAY, 17).hasEarlierWeek).toBe(false);
  });

  it("reads the same every time it opens", () => {
    const state = createDefaultState();
    setUsage(state, 5 * HOUR, "instagram", WEDNESDAY);
    setUsage(state, 3 * HOUR, "tiktok", WEDNESDAY);
    const a = weeklyReport(state, WEDNESDAY),
      b = weeklyReport(state, WEDNESDAY + 2 * MIN);
    expect(a.sites.map((s) => s.perspective?.text)).toEqual(b.sites.map((s) => s.perspective?.text));
    // Two websites with room for different comparisons don't repeat one.
    expect(a.sites[0].perspective!.comparison).not.toBe(a.sites[1].perspective!.comparison);
  });
});

describe("perspective", () => {
  const shrekOnly = (ms: number) => {
    for (let i = 0; i < 500; i++) {
      const p = perspective(ms, `seed-${i}`);
      if (p?.comparison === "shrek") return p;
    }
    throw new Error("Shrek never came up");
  };

  it("8 hours is Shrek 5 times back to back with about half an hour left", () => {
    expect(shrekOnly(8 * HOUR).text).toBe(
      "You could have watched Shrek 5 times back to back and still had about 30 minutes left.",
    );
  });

  it("says once and twice, and leaves out a few spare minutes", () => {
    expect(shrekOnly(92 * MIN).text).toBe("You could have watched all of Shrek.");
    expect(shrekOnly(3 * HOUR + 1 * MIN).text).toBe("You could have watched Shrek twice back to back.");
  });

  it("every comparison it picks fits between 1 and 20 times", () => {
    for (const minutes of [7, 19, 45, 90, 200, 480, 1500, 3000, 6000, 20000]) {
      for (let i = 0; i < 40; i++) {
        const p = perspective(minutes * MIN, `${minutes}-${i}`)!;
        const unit = COMPARISONS.find((c) => c.id === p.comparison)!.minutes;
        expect(p.count).toBe(Math.floor(minutes / unit));
        expect(p.count).toBeGreaterThanOrEqual(1);
        expect(p.count).toBeLessThanOrEqual(20);
        expect(p.leftoverMs).toBe(minutes * MIN - p.count * unit * MIN);
      }
    }
  });

  it("has nothing to say about a few minutes, and still says something about weeks", () => {
    expect(perspective(5 * MIN, "x")).toBeUndefined();
    const huge = perspective(2000 * HOUR, "x")!;
    expect(huge.comparison).toBe("friends");
    expect(huge.text).toMatch(/^You could have watched every episode of Friends 23 times/);
  });

  it("counts read naturally", () => {
    const pick = (ms: number, id: string) => {
      for (let i = 0; i < 500; i++) {
        const p = perspective(ms, `w-${i}`);
        if (p?.comparison === id) return p.text;
      }
    };
    expect(pick(265 * MIN, "nyc-dc")).toBe("You could have driven from NYC to DC and still had about 10 minutes left.");
    expect(pick(510 * MIN, "nyc-dc")).toBe("You could have driven from NYC to DC twice.");
    expect(pick(190 * MIN, "gatsby")).toBe("You could have read The Great Gatsby cover to cover.");
    expect(pick(22 * MIN, "office")).toBe("You could have watched an episode of The Office.");
    expect(pick(66 * MIN, "office")).toBe("You could have watched three episodes of The Office.");
    expect(pick(18 * 7 * MIN, "bluey")).toBe("You could have watched 18 episodes of Bluey.");
  });

  it("rounds what's left over", () => {
    expect(roughDuration(3 * MIN)).toBe("about 5 minutes");
    expect(roughDuration(28 * MIN)).toBe("about 30 minutes");
    expect(roughDuration(58 * MIN)).toBe("about an hour");
    expect(roughDuration(84 * MIN)).toBe("about an hour 20 minutes");
    expect(roughDuration(185 * MIN)).toBe("about 3 hours 10 minutes");
  });
});

describe("weekly report announcement", () => {
  it("a fresh install has already seen it; an update hasn't", () => {
    expect(createDefaultState().announcementsSeen).toContain("weekly-report");
    expect(migrateState(undefined).announcementsSeen).toContain("weekly-report");
    const updated = migrateState({ ...createDefaultState(), announcementsSeen: undefined });
    expect(updated.announcementsSeen).toEqual([]);
  });

  it("is remembered once seen, without the settings password", async () => {
    const state = migrateState({ ...createDefaultState(), announcementsSeen: undefined });
    state.settingsPassword = { algorithm: "PBKDF2-SHA-256", iterations: 1, salt: "", verifier: "" };
    const store = new MemoryStateStore(state);
    const ctx = { store, now: new Clock(WEDNESDAY).now };
    const r = await actions.markAnnouncementSeen(ctx, "weekly-report");
    expect(r.ok).toBe(true);
    await actions.markAnnouncementSeen(ctx, "weekly-report");
    expect((await store.reopen().get()).announcementsSeen).toEqual(["weekly-report"]);
  });

  it("the Mac app can open the report page", () => {
    expect(openScreenFryPage("https://open.screenfry.invalid/report")).toBe("report");
  });
});
