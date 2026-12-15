import { describe, expect, it } from "vitest";
import { createDefaultState, migrateState } from "@core/defaults";
import { decodeShareCode, encodeShareCode } from "@core/share";
import { setupWebsites } from "@core/library";
import { buildBlockingCss, siteDefinitions } from "@feeds/index";
import { effectiveFeedSettings, fryTimeHasEffect } from "@policy/index";
import { at, rule, stateWith } from "./helpers";
import type { AccessWindow, AppState, FeedSettings } from "@shared/index";

const home = "https://www.youtube.com/";
const search = "https://www.youtube.com/results?search_query=tes";
const watch = "https://www.youtube.com/watch?v=abc";
const adCell = "ytd-rich-item-renderer:has(ytd-ad-slot-renderer)";
const shareable = (s: AppState) => ({
  rules: s.rules,
  windows: s.windows,
  earnGoals: s.earnGoals,
  feedSettings: s.feedSettings,
  warningsEnabled: s.warningsEnabled,
});

describe("Hide sponsored posts and ads", () => {
  it("is on for every website with ads, from a fresh install", () => {
    const s = createDefaultState();
    for (const site of siteDefinitions) {
      if (site.site === "substack") expect(site.elements.sponsored).toBeUndefined();
      else expect(s.feedSettings.sites[site.site].sponsored).toBe(true);
    }
  });

  it("comes on for people who already use ScreenFry, and stays off once turned off", () => {
    const old = createDefaultState() as unknown as { feedSettings: FeedSettings };
    for (const site of Object.values(old.feedSettings.sites)) delete site.sponsored;
    old.feedSettings.sites.youtube.home = true;
    const upgraded = migrateState(old);
    expect(upgraded.feedSettings.sites.youtube.sponsored).toBe(true);
    expect(upgraded.feedSettings.sites.youtube.home).toBe(true);

    upgraded.feedSettings.sites.youtube.sponsored = false;
    expect(migrateState(structuredClone(upgraded)).feedSettings.sites.youtube.sponsored).toBe(false);
  });

  it("hides YouTube's ad cards in the home grid, search and beside the player", () => {
    const feeds = createDefaultState().feedSettings;
    expect(buildBlockingCss(feeds, home)).toContain(adCell);
    expect(buildBlockingCss(feeds, search)).toContain("ytd-search-pyv-renderer");
    expect(buildBlockingCss(feeds, home)).not.toContain("ytd-search-pyv-renderer");
    expect(buildBlockingCss(feeds, watch)).toContain("#player-ads");
    // Turned off: nothing at all.
    feeds.sites.youtube.sponsored = false;
    expect(buildBlockingCss(feeds, home)).toBe("");
  });

  it("skips the home grid's ad rules when the home feed is hidden anyway", () => {
    const feeds = createDefaultState().feedSettings;
    feeds.sites.youtube.home = true;
    const css = buildBlockingCss(feeds, home);
    expect(css).toContain('ytd-browse[page-subtype="home"]');
    expect(css).not.toContain(adCell);
  });

  it("stays on during Fry Time, which can't pause it", () => {
    const evening: AccessWindow = {
      id: "evening",
      label: "Fry",
      enabled: true,
      domains: ["youtube.com"],
      days: [0, 1, 2, 3, 4, 5, 6],
      startMinute: 19 * 60,
      endMinute: 21 * 60,
      mode: "free",
    };
    const s = stateWith([rule({ dailyAllowance: undefined })], { windows: [evening] });
    const during = at(2026, 10, 3, 19, 30);
    // Only the sponsored switch on: Fry Time has nothing to pause there.
    expect(fryTimeHasEffect(s, home, during)).toBe(false);
    s.feedSettings.sites.youtube.home = true;
    expect(fryTimeHasEffect(s, home, during)).toBe(true);
    const paused = effectiveFeedSettings(s, home, during).sites.youtube;
    expect(paused.home).toBe(false);
    expect(paused.sponsored).toBe(true);
  });

  it("travels in share codes only when it's turned off", async () => {
    const s = createDefaultState();
    expect(setupWebsites(shareable(s))).toEqual([]);
    const plain = await encodeShareCode(shareable(s));
    const back = (await decodeShareCode(plain)) as { feedSettings: FeedSettings };
    expect(back.feedSettings.sites.youtube.sponsored).toBe(true);

    s.feedSettings.sites.youtube.sponsored = false;
    expect(setupWebsites(shareable(s))).toEqual(["youtube"]);
    const off = (await decodeShareCode(await encodeShareCode(shareable(s)))) as { feedSettings: FeedSettings };
    expect(off.feedSettings.sites.youtube.sponsored).toBe(false);
    expect(off.feedSettings.sites.reddit.sponsored).toBe(true);
  });
});
