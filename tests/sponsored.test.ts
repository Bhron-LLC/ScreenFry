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

  it("hides YouTube's ad cards in the home grid and search", () => {
    const feeds = createDefaultState().feedSettings;
    expect(buildBlockingCss(feeds, home)).toContain(adCell);
    expect(buildBlockingCss(feeds, search)).toContain("ytd-search-pyv-renderer");
    expect(buildBlockingCss(feeds, home)).not.toContain("ytd-search-pyv-renderer");
    expect(buildBlockingCss(feeds, "https://www.youtube.com/feed/subscriptions")).toContain("ytd-ad-slot-renderer");
    // Turned off: nothing at all.
    feeds.sites.youtube.sponsored = false;
    expect(buildBlockingCss(feeds, home)).toBe("");
    expect(buildBlockingCss(feeds, watch)).toBe("");
  });

  it("hides the ad cards beside a video only while its recommendations show", () => {
    const sideAd = "ytd-watch-flexy #related ytd-ad-slot-renderer";
    const feeds = createDefaultState().feedSettings;
    for (const page of [watch, "https://www.youtube.com/live/abc"]) expect(buildBlockingCss(feeds, page)).toContain(sideAd);
    for (const page of ["https://www.youtube.com/shorts/abc", "https://www.youtube.com/embed/abc"])
      expect(buildBlockingCss(feeds, page)).toBe("");
    // Recommendations hidden: the ads are inside them, so there's no ad rule at all.
    feeds.sites.youtube.recommendations = true;
    expect(buildBlockingCss(feeds, watch)).not.toContain("ad-slot");

    // Fry Time brings the recommendations back, and the ad rule with them.
    const s = stateWith([rule({ dailyAllowance: undefined })], {
      windows: [{ id: "fry", label: "Fry", enabled: true, domains: ["youtube.com"], days: [0, 1, 2, 3, 4, 5, 6], startMinute: 19 * 60, endMinute: 21 * 60, mode: "free" }],
    });
    s.feedSettings.sites.youtube.recommendations = true;
    expect(buildBlockingCss(effectiveFeedSettings(s, watch, at(2026, 10, 3, 18, 0)), watch)).not.toContain(sideAd);
    expect(buildBlockingCss(effectiveFeedSettings(s, watch, at(2026, 10, 3, 19, 30)), watch)).toContain(sideAd);
  });

  // YouTube adds each of these to an otherwise empty part of <body>, checks whether it's hidden,
  // and removes it (read from its page code, December 2026). A hidden decoy brings up its
  // "ad blockers aren't allowed" message, on any page. Only the element itself counts.
  it("never hides one of YouTube's decoy ad boxes", () => {
    const decoys = [/#player-ads$/, /\.ytd-ad-slot-renderer$/, /(^|\s)ytlr-banner-cta-renderer$/];
    const feeds = createDefaultState().feedSettings;
    feeds.sites.youtube.ads = true;
    for (const page of [home, search, watch, "https://www.youtube.com/live/abc", "https://www.youtube.com/feed/subscriptions", "https://www.youtube.com/@someone"])
      for (const line of buildBlockingCss(feeds, page).split("\n"))
        for (const decoy of decoys) expect(line.replace(/\{.*$/, "")).not.toMatch(decoy);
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

/** A tiny stand-in for a page: just what markLabelledPosts touches. */
class FakeElement {
  attrs = new Map<string, string>();
  constructor(
    public kind: string,
    attrs: Record<string, string> = {},
    public textContent = "",
    public children: FakeElement[] = [],
    public ownerDocument?: FakeDoc,
  ) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  querySelectorAll(selector: string): FakeElement[] {
    const all = this.children.flatMap((c) => [c, ...c.querySelectorAll("*")]);
    return selector === "*" ? all : all.filter((e) => selector.split(",").some((s) => e.kind === s.trim()));
  }
}
class FakeDoc {
  ids = new Map<string, FakeElement>();
  getElementById(id: string) {
    return this.ids.get(id) ?? null;
  }
}

describe("Facebook's text-only ad label", () => {
  it("hides a post whose label says Ad, never an ordinary post with a timestamp", async () => {
    const { markLabelledPosts, activeLabelRules, SPONSORED_MARK, buildBlockingCss } = await import("@feeds/index");
    const feeds = createDefaultState().feedSettings;
    const rules = activeLabelRules(feeds, "https://www.facebook.com/");
    expect(rules).toHaveLength(1);
    expect(buildBlockingCss(feeds, "https://www.facebook.com/")).toContain(`[aria-posinset][${SPONSORED_MARK}]`);
    // Stand-ins named after the rule's own selectors.
    const rule = { ...rules[0], posts: "post", labels: "label" };
    const doc = new FakeDoc();
    doc.ids.set("a", new FakeElement("span", {}, "Ad"));
    doc.ids.set("t", new FakeElement("span", {}, "3 days ago"));
    const label = (id: string) => new FakeElement("label", { "aria-labelledby": id }, "", [], doc);
    const ad = new FakeElement("post", {}, "", [label("a")]);
    const ordinary = new FakeElement("post", {}, "", [label("t")]);
    const page = new FakeElement("body", {}, "", [ad, ordinary]);
    expect(markLabelledPosts(page as never, [rule])).toBe(1);
    expect(ad.hasAttribute(SPONSORED_MARK)).toBe(true);
    expect(ordinary.hasAttribute(SPONSORED_MARK)).toBe(false);
    // A post that stops being an ad (Facebook reuses post slots) is shown again.
    doc.ids.set("a", new FakeElement("span", {}, "an hour ago"));
    markLabelledPosts(page as never, [rule]);
    expect(ad.hasAttribute(SPONSORED_MARK)).toBe(false);
    // Turned off, or the home feed hidden anyway: no label reading at all.
    feeds.sites.facebook.sponsored = false;
    expect(activeLabelRules(feeds, "https://www.facebook.com/")).toEqual([]);
    feeds.sites.facebook.sponsored = true;
    feeds.sites.facebook.feed = true;
    expect(activeLabelRules(feeds, "https://www.facebook.com/")).toEqual([]);
  });
});
