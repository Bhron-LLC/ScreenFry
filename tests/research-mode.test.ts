import { describe, expect, it } from "vitest";
import { createDefaultState, migrateState } from "@core/defaults";
import {
  activeShortForm,
  buildBlockingCss,
  researchMode,
  shortFormBlock,
  siteDefinitions,
  siteFor,
} from "@feeds/index";

const id = (href: string) => {
  const url = new URL(href);
  return siteFor(url.hostname)!.research!.videoId(url);
};

describe("research mode", () => {
  it("is offered under every block-entirely switch, and on its own for TikTok", () => {
    for (const site of siteDefinitions.filter((s) => s.shortForm)) {
      const research = site.research!;
      expect(research.requires).toBe(site.shortForm!.setting);
      const element = site.elements[research.setting];
      expect(element.requires).toBe(site.shortForm!.setting);
      expect(element.note).toMatch(/link/);
      // Listed right under the switch it loosens.
      const keys = Object.keys(site.elements);
      expect(keys.indexOf(research.setting)).toBe(keys.indexOf(research.requires!) + 1);
    }
    const tiktok = siteFor("tiktok.com")!;
    expect(tiktok.research?.setting).toBe("singleVideo");
    expect(tiktok.research?.requires).toBeUndefined();
  });

  it("knows which video an address is", () => {
    expect(id("https://www.youtube.com/shorts/abc?feature=share")).toBe("abc");
    expect(id("https://www.youtube.com/watch?v=abc")).toBeUndefined();
    expect(id("https://www.instagram.com/reel/C1x/")).toBe("C1x");
    expect(id("https://x.com/someone/status/123/video/1")).toBe("123");
    expect(id("https://x.com/someone/status/123")).toBeUndefined();
    expect(id("https://www.facebook.com/reel/987654")).toBe("987654");
    expect(id("https://www.tiktok.com/@a/video/42?is_from_webapp=1")).toBe("42");
    expect(id("https://www.tiktok.com/@a")).toBeUndefined();
  });

  it("only applies while the block it loosens is on", () => {
    const { feedSettings } = createDefaultState();
    feedSettings.sites.youtube.shortsFromLinks = true;
    expect(researchMode(feedSettings, "www.youtube.com")).toBeUndefined();
    feedSettings.sites.youtube.shorts = true;
    expect(researchMode(feedSettings, "www.youtube.com")?.setting).toBe("shortsFromLinks");
  });

  it("lets a linked Short's page through while Shorts stay hidden everywhere else", () => {
    const { feedSettings } = createDefaultState();
    feedSettings.sites.youtube.shorts = true;
    expect(shortFormBlock(feedSettings, "https://www.youtube.com/shorts/abc")).toBe("YouTube Shorts");
    expect(buildBlockingCss(feedSettings, "https://www.youtube.com/")).toContain("ytd-reel-shelf-renderer");

    feedSettings.sites.youtube.shortsFromLinks = true;
    // The content script decides Shorts pages itself, so no network redirect or policy block.
    expect(activeShortForm(feedSettings, "www.youtube.com")).toBeUndefined();
    expect(shortFormBlock(feedSettings, "https://www.youtube.com/shorts/abc")).toBeUndefined();
    const shortsPage = buildBlockingCss(feedSettings, "https://www.youtube.com/shorts/abc");
    expect(shortsPage).not.toContain("ytd-shorts{");
    expect(shortsPage).toContain("#navigation-button-down");
    // Shelves and buttons stay hidden on every other page.
    expect(buildBlockingCss(feedSettings, "https://www.youtube.com/")).toContain("ytd-reel-shelf-renderer");
  });

  it("opens a linked reel but never Instagram's Reels feed, and hides the arrows to the next reel", () => {
    const { feedSettings } = createDefaultState();
    feedSettings.sites.instagram.reels = true;
    feedSettings.sites.instagram.reelsFromLinks = true;
    expect(shortFormBlock(feedSettings, "https://www.instagram.com/reels/DeQ1/")).toBeUndefined();
    expect(shortFormBlock(feedSettings, "https://www.instagram.com/reel/DeQ1/")).toBeUndefined();
    expect(shortFormBlock(feedSettings, "https://www.instagram.com/reels/")).toBe("Instagram Reels");
    expect(shortFormBlock(feedSettings, "https://www.instagram.com/reels/audio/123/")).toBe("Instagram Reels");
    expect(shortFormBlock(feedSettings, "https://www.instagram.com/direct/inbox/")).toBeUndefined();
    expect(buildBlockingCss(feedSettings, "https://www.instagram.com/reels/DeQ1/")).toContain(
      '[aria-label="Navigate to next Reel"]',
    );
    // Without research mode the whole of Reels stays blocked, as before.
    feedSettings.sites.instagram.reelsFromLinks = false;
    expect(shortFormBlock(feedSettings, "https://www.instagram.com/reels/DeQ1/")).toBe("Instagram Reels");
  });
});

describe("renamed and removed controls", () => {
  it("carries Facebook's old Video button switch over to the Reels button", () => {
    const old = createDefaultState() as unknown as { feedSettings: { sites: Record<string, Record<string, boolean>> } };
    old.feedSettings.sites.facebook.videoButton = true;
    old.feedSettings.sites.substack.notesButton = true;
    const migrated = migrateState(old);
    expect(migrated.feedSettings.sites.facebook.reelsButton).toBe(true);
    expect(migrated.feedSettings.sites.facebook.videoButton).toBeUndefined();
    expect(migrated.feedSettings.sites.substack.notesButton).toBeUndefined();
  });

  it("hides Reddit's Recent Posts and Facebook's Groups button", () => {
    const { feedSettings } = createDefaultState();
    feedSettings.sites.reddit.recentPosts = true;
    feedSettings.sites.facebook.groupsButton = true;
    expect(buildBlockingCss(feedSettings, "https://www.reddit.com/")).toContain("recent-posts");
    expect(buildBlockingCss(feedSettings, "https://www.facebook.com/")).toContain('a[href^="/groups/"]');
  });
});

describe("opening ScreenFry from the Mac app", () => {
  it("reads the section from the placeholder address", async () => {
    const { openScreenFryPage } = await import("@browser/urls");
    expect(openScreenFryPage("https://open.screenfry.invalid/settings")).toBe("settings");
    expect(openScreenFryPage("https://open.screenfry.invalid/nonsense")).toBe("websites");
    expect(openScreenFryPage("https://example.com/settings")).toBeUndefined();
    expect(openScreenFryPage(undefined)).toBeUndefined();
  });
});

describe("Reddit's suggested videos", () => {
  it("hides the panel over the player, and reaches inside the player", () => {
    const { feedSettings } = createDefaultState();
    expect(buildBlockingCss(feedSettings, "https://www.reddit.com/r/a/comments/1/b/")).not.toContain("overlay-recommendations");
    feedSettings.sites.reddit.suggestedVideos = true;
    const css = buildBlockingCss(feedSettings, "https://www.reddit.com/r/a/comments/1/b/");
    expect(css).toContain(".overlay-recommendations{display:none!important}");
    expect(css).toContain("div:has(> .overlay-header + .overlay-recommendations)");
    expect(siteFor("reddit.com")?.shadowHosts).toContain("shreddit-player-2");
  });
});

describe("YouTube's full-screen grid of more videos", () => {
  it("hides the grid and stops V and scrolling down in full screen, only when switched on", async () => {
    const { createDefaultState } = await import("@core/defaults");
    const { activeFullscreenGuard, buildBlockingCss, swallowedInFullscreen } = await import("@feeds/index");
    const watch = "https://www.youtube.com/watch?v=abc";
    const feeds = createDefaultState().feedSettings;
    expect(activeFullscreenGuard(feeds, watch)).toBeUndefined();
    expect(buildBlockingCss(feeds, watch)).not.toContain("ytp-fullscreen-grid");
    feeds.sites.youtube.fullscreenGrid = true;
    const css = buildBlockingCss(feeds, watch);
    expect(css).toContain(".ytp-fullscreen-grid{display:none!important}");
    expect(css).toContain("--ytp-grid-peek-height:0px!important");
    const guard = activeFullscreenGuard(feeds, watch);
    // A stand-in for the full-screen element, holding YouTube's player.
    const full = { matches: () => false, querySelector: (s: string) => (s === ".html5-video-player" ? {} : null) } as unknown as Element;
    expect(swallowedInFullscreen(guard, full, { type: "keydown", key: "v" })).toBe(true);
    expect(swallowedInFullscreen(guard, full, { type: "keydown", key: "V" })).toBe(true);
    expect(swallowedInFullscreen(guard, full, { type: "wheel", deltaY: 120 })).toBe(true);
    // Everything else still reaches YouTube: other keys, shortcuts, typing, scrolling up,
    // and anything outside full screen.
    expect(swallowedInFullscreen(guard, full, { type: "keydown", key: "k" })).toBe(false);
    expect(swallowedInFullscreen(guard, full, { type: "keydown", key: "v", metaKey: true })).toBe(false);
    expect(swallowedInFullscreen(guard, full, { type: "keydown", key: "v", editable: true })).toBe(false);
    expect(swallowedInFullscreen(guard, full, { type: "wheel", deltaY: -120 })).toBe(false);
    expect(swallowedInFullscreen(guard, null, { type: "keydown", key: "v" })).toBe(false);
  });
});
