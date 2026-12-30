/** Feed selectors adapted in part from Saner Social Media, MIT, Tobias Dalhof.
 * See apps/extension/public/THIRD_PARTY_NOTICES.txt for attribution and the complete license.
 * Button labels/grouping follow observed SocialFocus behavior; its source/assets are not used.
 */
import type { FeedSettings, FeedSite } from "@shared/index";
import { hostMatchesDomain } from "@core/domains";
export interface FeedElement {
  label: string;
  group: string;
  selectors: string[];
  when?: (url: URL) => boolean;
  pauseMedia?: boolean;
  /** One line under the switch explaining what it does. */
  note?: string;
  /** Another switch that must be on for this one to apply; the UI indents it under that one. */
  requires?: string;
  /** On for everyone until turned off (other switches start off). */
  defaultOn?: boolean;
  /** Fry Time leaves it on (it pauses only the other switches). */
  keptInFryTime?: boolean;
  /**
   * Selectors by page area, instead of `selectors`: each applies where `when` says, and not
   * where a switch in `coveredBy` already hides that whole area (a hidden home feed needs no
   * ad hiding inside it).
   */
  parts?: FeedPart[];
  /** More CSS than hiding (for example a layout variable), added while the switch is on. */
  css?: string;
  /**
   * Keys and scrolling the content script swallows while this website's player is full
   * screen, so they can't open what the switch hides (YouTube's grid of more videos).
   */
  fullscreenGuard?: FullscreenGuard;
}
export interface FullscreenGuard {
  /** The player; the guard works only while it (or what holds it) is full screen. */
  player: string;
  /** Unmodified keys to swallow, lowercase (`event.key`). */
  keys: string[];
  /** Also swallow scrolling down. */
  wheel?: boolean;
}
export interface FeedPart {
  selectors: string[];
  when?: (url: URL) => boolean;
  coveredBy?: string[];
  /**
   * For websites that mark an ad only with a small text label (Facebook's "Ad"): the content
   * script reads just that label in each post (Samir's choice) and marks the post with
   * SPONSORED_MARK, which this part's CSS hides. Nothing else on the page is read, and the
   * label is never stored or sent.
   */
  labelled?: LabelRule;
}
export interface LabelRule {
  /** Each post. */
  posts: string;
  /** The label inside a post; its text, aria-label or aria-labelledby target is compared. */
  labels: string;
  /** Exact label texts that mean an ad. */
  texts: string[];
}
/** Set on a post whose label says it's an ad (see FeedPart.labelled). */
export const SPONSORED_MARK = "data-screenfry-ad";
/** Blocks a short-form video format (Shorts, Reels…) entirely when its setting is on. */
export interface ShortFormDefinition {
  /** Key in `elements` whose switch turns the block on, e.g. "shorts". */
  setting: string;
  /** Shown on the blocked page, e.g. "YouTube Shorts". */
  label: string;
  /** First path segment(s) of short-form URLs, as a regex fragment, e.g. "shorts" or "reels?". */
  pathSegment: string;
  /** Players that mean short-form is playing even without a short-form URL (modals, SPA). */
  playerSelectors: string[];
  /** A real short-form path, used by tests, e.g. "/shorts/abc". */
  examplePath: string;
}
/**
 * Research mode: a short-form video opened from a link plays, but nothing past it does. The
 * first video a page reaches becomes "the linked video"; scrolling or clicking to another
 * video, or on to its creator's profile, shows the blocked screen until the page is loaded
 * fresh. Pages visited before the linked video stay reachable (for example, back to search).
 */
export interface ResearchDefinition {
  /** Key in `elements` whose switch turns research mode on. */
  setting: string;
  /** The "block entirely" setting research mode loosens; it only applies while that is on. */
  requires?: string;
  /** The short-form video at this address, if any. Query strings never make a new video. */
  videoId: (url: URL) => string | undefined;
  /** Where the wheel, touch or arrow keys would move on to another video. */
  scrollSelectors: string[];
  /** Panels that keep scrolling inside a guarded player, such as comments. */
  keepScrolling?: string[];
}
/**
 * The single registry of supported websites. Adding a website means adding one entry here
 * (plus its id in the FeedSite type); the dashboard, popup, windows picker, default rules,
 * network rules and short-form blocking all read from this list. See docs/ADDING_A_SITE.md.
 */
export interface SiteDefinition {
  site: FeedSite;
  name: string;
  /** Main domain first; the rest are aliases and embed domains. Subdomains always match. */
  domains: string[];
  /** Brand color and a one-character mark for the site's avatar in the UI. */
  color: string;
  symbol: string;
  elements: Record<string, FeedElement>;
  shortForm?: ShortFormDefinition;
  research?: ResearchDefinition;
  /**
   * Elements that draw part of the page inside their own (open) shadow root, such as a video
   * player's end screen. The hiding CSS is copied into them too, since page styles stop there.
   */
  shadowHosts?: string[];
}
const path = (url: URL) => url.pathname.replace(/\/+$/, "") || "/";
const at =
  (...paths: string[]) =>
  (url: URL) =>
    paths.includes(path(url));
/** YouTube pages without a video player: feeds, search, channels. */
const awayFromPlayer = (url: URL) => !/^\/(watch|live|shorts|embed|clip)(\/|$)/.test(url.pathname);
/** YouTube's pages for one video, with recommendations beside it. */
const besidePlayer = (url: URL) => /^\/(watch|live)(\/|$)/.test(url.pathname);
const element = (
  label: string,
  group: string,
  selectors: string[],
  when?: (url: URL) => boolean,
  pauseMedia = false,
): FeedElement => ({ label, group, selectors, when, pauseMedia });
/**
 * "Hide sponsored posts and ads" (Samir's request): on for everyone, kept during Fry Time,
 * across feeds, search and recommendations. Matched by the websites' own ad elements and
 * attributes, never by reading page text.
 */
const sponsoredElement = (parts: FeedPart[]): FeedElement => ({
  label: "Hide sponsored posts and ads",
  group: "Ads",
  selectors: [],
  parts,
  defaultOn: true,
  keptInFryTime: true,
  note: "On unless you turn it off. Hides posts and videos marked Sponsored, Promoted or Ad in feeds, search and recommendations, even during Fry Time.",
});
const idFrom = (pattern: RegExp) => (url: URL) => pattern.exec(url.pathname)?.[1];
/** Research mode's switch, indented under the "block entirely" switch it loosens. */
const researchElement = (
  noun: string,
  requires: string | undefined,
  selectors: string[],
  when?: (url: URL) => boolean,
): FeedElement => ({
  label: `Research mode: open ${noun} from links only`,
  group: "Short-form video",
  selectors,
  when,
  requires,
  note: `${requires ? `Unlike blocking ${noun} entirely, a` : "A"} ${noun.replace(/s$/, "")} opened from a link still plays. You can’t scroll on to the next one or open its creator’s page; load the page again to open another link.`,
});
/** A Facebook tab in the top bar and its entry in the left menu, by link address. */
const fbTab = (path: string) => [
  `[role="banner"] [role="navigation"] span:has(> div > a[href^="${path}"])`,
  `[role="navigation"] li:has(a[href^="https://www.facebook.com${path}"])`,
];
export const siteDefinitions: SiteDefinition[] = [
  {
    site: "youtube",
    color: "#e34436",
    symbol: "▶",
    name: "YouTube",
    domains: ["youtube.com", "youtube-nocookie.com"],
    shortForm: {
      setting: "shorts",
      label: "YouTube Shorts",
      pathSegment: "shorts",
      examplePath: "/shorts/abc",
      playerSelectors: [
        "ytd-reel-video-renderer[is-active] video",
        "ytd-shorts:not([hidden]) ytd-reel-video-renderer[is-active]",
        '[data-testid="shorts-player"] video',
      ],
    },
    research: {
      setting: "shortsFromLinks",
      requires: "shorts",
      videoId: idFrom(/^\/shorts\/([^/?#]+)/),
      scrollSelectors: ["ytd-shorts", "#shorts-container", "ytm-shorts", "video"],
      keepScrolling: ["ytd-engagement-panel-section-list-renderer", "#comments"],
    },
    elements: {
      sponsored: sponsoredElement([
        // The home grid: hide an ad's whole cell, so no gap is left.
        {
          selectors: [
            "ytd-rich-item-renderer:has(ytd-ad-slot-renderer)",
            "ytd-rich-section-renderer:has(ytd-statement-banner-renderer, ytd-brand-video-shelf-renderer, ytd-brand-video-singleton-renderer)",
            "#masthead-ad",
            "ytd-primetime-promo-renderer",
          ],
          when: at("/"),
          coveredBy: ["home"],
        },
        // Search results.
        {
          selectors: [
            "ytd-search-pyv-renderer",
            "ytd-promoted-video-renderer",
            "ytd-promoted-sparkles-text-search-renderer",
          ],
          when: at("/results"),
        },
        // Ad cards among the videos beside the player, so in practice during Fry Time: when the
        // recommendations are hidden, these are too. Only the cards, by element name: YouTube
        // plants empty decoys (#player-ads, .ytd-ad-slot-renderer and others, listed in
        // tests/sponsored.test.ts) and shows its "ad blockers aren't allowed" message when one is
        // hidden. Never hide those; an earlier version hid #player-ads, and the message came up.
        {
          selectors: [
            "ytd-watch-flexy #related ytd-ad-slot-renderer",
            "ytd-watch-flexy #related ytd-in-feed-ad-layout-renderer",
          ],
          when: besidePlayer,
          coveredBy: ["recommendations"],
        },
        // Other feeds, and the mobile site.
        {
          selectors: [
            "ytd-ad-slot-renderer",
            "ytd-in-feed-ad-layout-renderer",
            "ytd-promoted-sparkles-web-renderer",
            "ytd-display-ad-renderer",
            "ytm-rich-item-renderer:has(ad-slot-renderer)",
            "ytm-promoted-sparkles-web-renderer",
            "ad-slot-renderer",
          ],
          when: awayFromPlayer,
        },
      ]),
      home: element(
        "Hide home feed",
        "Feeds",
        [
          'ytd-browse[page-subtype="home"] #primary',
          "ytm-browse ytm-rich-grid-renderer",
        ],
        at("/"),
        true,
      ),
      subscriptions: element(
        "Hide subscriptions feed",
        "Feeds",
        ['ytd-browse[page-subtype="subscriptions"] #primary'],
        at("/feed/subscriptions"),
        true,
      ),
      // While watching: the "Up next" column beside the player, which YouTube moves below
      // the video in narrow windows. Live chat and playlist panels stay visible.
      recommendations: element(
        "Hide recommended videos beside the player",
        "Video page",
        [
          "ytd-watch-flexy #related",
          "#secondary #related",
          "ytd-watch-next-secondary-results-renderer",
          "ytd-watch-flexy yt-related-chip-cloud-renderer",
          "#secondary yt-lockup-view-model",
          "#secondary ytd-compact-video-renderer",
          "#secondary ytd-compact-radio-renderer",
          "#secondary ytd-compact-playlist-renderer",
          'ytm-item-section-renderer[section-identifier="related-items"]',
        ],
      ),
      comments: element("Hide comments", "Video page", [
        "ytd-comments#comments",
        "ytm-comment-section-renderer",
      ]),
      endscreen: element("Hide endscreen recommendations", "Video page", [
        ".ytp-endscreen-content",
        ".ytp-ce-element",
        ".ytp-fullscreen-grid-main-content",
      ]),
      // Full screen, V (or scrolling down) opens a grid of more videos over the player, and
      // its strip peeks in at the bottom. Opening it also hides the controls and captions,
      // so the keys are stopped rather than the grid only hidden (Samir's request).
      fullscreenGrid: {
        ...element("Hide recommendations in full screen", "Video page", [
          ".ytp-fullscreen-grid",
          ".ytp-fullscreen-grid-expand-button",
          ".ytp-fullscreen-grid-hover-overlay",
        ]),
        note: "In full screen, V and scrolling down no longer bring up YouTube's grid of more videos.",
        css: ".html5-video-player{--ytp-grid-peek-height:0px!important}",
        fullscreenGuard: { player: ".html5-video-player", keys: ["v"], wheel: true },
      },
      shorts: element(
        "Block Shorts entirely",
        "Short-form video",
        [
          "ytd-reel-shelf-renderer",
          "ytm-reel-shelf-renderer",
          "ytd-rich-shelf-renderer[is-shorts]",
          "ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])",
          'yt-lockup-view-model:has(a[href*="/shorts/"])',
          'ytd-video-renderer:has(a[href*="/shorts/"])',
          'grid-shelf-view-model:has(a[href*="/shorts/"])',
          'a[href^="/shorts"]',
          // Sidebar and mini-guide entries use a title/label rather than a /shorts/ href.
          'ytd-guide-entry-renderer:has(a[href^="/shorts"])',
          'ytd-guide-entry-renderer:has(a#endpoint[title="Shorts"])',
          'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
          'ytd-pivot-bar-item-renderer:has([title="Shorts"])',
          "ytd-shorts",
          "ytm-shorts-lockup-view-model",
          "ytm-shorts",
        ],
        undefined,
        true,
      ),
      shortsFromLinks: researchElement(
        "Shorts",
        "shorts",
        ["#navigation-button-up", "#navigation-button-down", "ytd-shorts .navigation-container"],
        (url) => url.pathname.startsWith("/shorts/"),
      ),
      // Just the Shorts entries in the menus, for people who keep Shorts but not the button.
      shortsButton: element("Hide Shorts button", "Navigation", [
        'ytd-guide-entry-renderer:has(a[href^="/shorts"])',
        'ytd-guide-entry-renderer:has(a#endpoint[title="Shorts"])',
        'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
        'ytd-pivot-bar-item-renderer:has([title="Shorts"])',
      ]),
      exploreButton: element("Hide Explore button", "Navigation", [
        'ytd-guide-entry-renderer:has(a[href="/feed/explore"])',
        'a[href="/feed/explore"]',
      ]),
      subscriptionsButton: element("Hide Subscriptions button", "Navigation", [
        'ytd-guide-entry-renderer:has(a[href="/feed/subscriptions"])',
        'ytd-mini-guide-entry-renderer:has(a[href="/feed/subscriptions"])',
      ]),
      notificationsButton: element("Hide Notifications button", "Navigation", [
        "ytd-notification-topbar-button-renderer",
      ]),
      thumbnails: element("Hide thumbnails", "Appearance", [
        "ytd-thumbnail img",
        "yt-thumbnail-view-model img",
      ]),
      ads: element("Hide banner ads", "Appearance", [
        "ytd-ad-slot-renderer",
        "ytd-banner-promo-renderer",
        "ytd-display-ad-renderer",
      ], awayFromPlayer),
    },
  },
  {
    site: "instagram",
    color: "#b84783",
    symbol: "◎",
    name: "Instagram",
    domains: ["instagram.com", "instagr.am"],
    shortForm: {
      setting: "reels",
      label: "Instagram Reels",
      pathSegment: "reels?",
      examplePath: "/reel/abc",
      playerSelectors: ['[data-testid="reels-viewer"] video'],
    },
    research: {
      setting: "reelsFromLinks",
      requires: "reels",
      videoId: idFrom(/^\/reels?\/(?!audio\/)([^/?#]+)/),
      scrollSelectors: ["main", "video"],
      keepScrolling: ['[role="dialog"]'],
    },
    elements: {
      // Sponsored posts link to their advertiser's ad details; matched by that link, not text.
      sponsored: sponsoredElement([
        {
          selectors: ['article:has(a[href*="/ads/about"])', 'article:has(a[aria-label="Sponsored"])'],
          coveredBy: ["home"],
        },
      ]),
      home: element(
        "Hide home feed",
        "Home page",
        ['main[role="main"] > *', "main > article"],
        at("/"),
        true,
      ),
      stories: element(
        "Hide Stories",
        "Home page",
        [
          '[role="menu"]:has([role="menuitem"])',
          '[data-testid="stories-tray"]',
          'section:has(button[aria-label="Your story"])',
        ],
        at("/"),
        true,
      ),
      explore: element(
        "Hide Explore feed",
        "Feeds",
        ['main[role="main"] > *', "main > div"],
        at("/explore"),
        true,
      ),
      reels: element(
        "Block Reels entirely",
        "Short-form video",
        [
          'a[href^="/reel/"]',
          'a[href="/reels/"]',
          '[data-testid="reels-viewer"]',
        ],
        undefined,
        true,
      ),
      // The arrows beside a linked reel move on to the next one without changing the address.
      reelsFromLinks: researchElement("Reels", "reels", [
        '[aria-label="Reels navigation controls"]',
        '[aria-label="Navigate to next Reel"]',
        '[aria-label="Navigate to previous Reel"]',
      ]),
      homeButton: element("Hide Home button", "Navigation", [
        'nav a[href="/"]',
        'a:has(svg[aria-label="Home"])',
      ]),
      searchButton: element("Hide Search button", "Navigation", [
        'a:has(svg[aria-label="Search"])',
      ]),
      exploreButton: element("Hide Explore button", "Navigation", [
        'a[href="/explore/"]',
      ]),
      reelsButton: element("Hide Reels button", "Navigation", [
        'a[href="/reels/"]',
        'a:has(svg[aria-label="Reels"])',
      ]),
      messagesButton: element("Hide Messages button", "Navigation", [
        'a[href^="/direct/"]',
      ]),
      notificationsButton: element("Hide Notifications button", "Navigation", [
        'a:has(svg[aria-label="Notifications"])',
      ]),
      createButton: element("Hide Create button", "Navigation", [
        'a:has(svg[aria-label="New post"])',
      ]),
      suggestions: element(
        "Hide suggested accounts",
        "Sidebar",
        ["aside", '[data-testid="suggested-users"]'],
        at("/"),
      ),
    },
  },
  {
    site: "x",
    color: "#333b46",
    symbol: "𝕏",
    name: "X",
    domains: ["x.com", "twitter.com"],
    // X opens videos in a full-screen viewer you can scroll through endlessly:
    // /<account>/status/<id>/video/<n>. Ordinary posts with a video stay as they are.
    shortForm: {
      setting: "videoFeed",
      label: "X video feed",
      pathSegment: "[^/]+/status/[0-9]+/video",
      examplePath: "/someone/status/123/video/1",
      playerSelectors: ['[aria-modal="true"] [data-testid="videoPlayer"]'],
    },
    research: {
      setting: "videoFeedFromLinks",
      requires: "videoFeed",
      videoId: idFrom(/^\/[^/]+\/status\/([0-9]+)\/video(?:\/|$)/),
      scrollSelectors: ['[aria-modal="true"]'],
    },
    elements: {
      // Promoted posts sit in their own tracking wrapper directly inside a timeline cell
      // (videos inside ordinary posts use the same wrapper deeper down, so only this shape).
      sponsored: sponsoredElement([
        {
          selectors: ['div[data-testid="cellInnerDiv"]:has(> div > div > [data-testid="placementTracking"])'],
        },
        // X's December 2026 layout: a promoted post's "Ad" label is the only element whose id
        // ends in "-promoted" (every post points at that id, but only ads have it). In feeds,
        // replies and search alike, so the post's whole list row goes.
        {
          selectors: ['li:has([role="article"] [id$="-promoted"])', '[role="article"]:has([id$="-promoted"])'],
        },
        // Promoted trends in the sidebar's "What's happening": their link says src=promoted_trend.
        {
          selectors: [
            'li:has(> div > [data-href*="src=promoted_trend"])',
            '[data-testid="trend"]:has([href*="src=promoted_trend"], [data-href*="src=promoted_trend"])',
          ],
        },
      ]),
      forYou: element(
        "Hide For You feed",
        "Home page",
        [
          'html[data-screenfry-x-tab="0"] [data-testid="primaryColumn"] section[role="region"]',
          // X's December 2026 layout dropped its data-testid markers.
          'html[data-screenfry-x-tab="0"] main section[aria-labelledby]',
        ],
        at("/home"),
        true,
      ),
      following: element(
        "Hide Following feed",
        "Home page",
        [
          'html[data-screenfry-x-tab="1"] [data-testid="primaryColumn"] section[role="region"]',
          'html[data-screenfry-x-tab="1"] main section[aria-labelledby]',
        ],
        at("/home"),
        true,
      ),
      compose: element(
        "Hide Create Post box",
        "Home page",
        [
          '[data-testid="primaryColumn"] [data-testid="tweetTextarea_0_label"]',
          '[data-testid="primaryColumn"] [data-testid="toolBar"]',
          "main form:has(textarea)",
        ],
        at("/home"),
      ),
      trending: element("Hide trends and news", "Sidebar", [
        '[data-testid="sidebarColumn"] section',
        // "Today’s News" and live scores sit outside the trends section.
        '[data-testid="sidebarColumn"] [data-testid$="_sidebar"]',
        // The new layout's sidebar is an <aside>: news links to /i/trending, trends to search.
        'aside section:has(a[href^="/i/trending/"])',
        'aside section:has(a[href^="/search"]):not(:has(a[href^="/i/connect_people"]))',
      ]),
      suggestions: element("Hide Who to follow", "Sidebar", [
        '[data-testid="sidebarColumn"] aside',
        'aside section:has(a[href^="/i/connect_people"])',
      ]),
      premium: element("Hide Premium promotions", "Sidebar", [
        '[data-testid="sidebarColumn"] a[href*="/i/premium_sign_up"]',
        'aside section:has(a[href*="/i/premium_sign_up"])',
      ]),
      homeButton: element("Hide Home button", "Navigation", [
        '[data-testid="AppTabBar_Home_Link"]',
        'nav a[href="/home"]',
      ]),
      exploreButton: element("Hide Explore button", "Navigation", [
        '[data-testid="AppTabBar_Explore_Link"]',
        'nav a[href="/explore"]',
      ]),
      notificationsButton: element("Hide Notifications button", "Navigation", [
        '[data-testid="AppTabBar_Notifications_Link"]',
        'nav a[href="/notifications"]',
      ]),
      messagesButton: element("Hide Messages button", "Navigation", [
        '[data-testid="AppTabBar_DirectMessage_Link"]',
        'nav a[href="/messages"]',
        'nav a[href="/i/chat"]',
      ]),
      grokButton: element("Hide Grok button", "Navigation", [
        'a[href="/i/grok"]',
      ]),
      videos: element(
        "Block video playback",
        "Video",
        ['[data-testid="videoPlayer"]', "video"],
        undefined,
        true,
      ),
      videoFeed: element(
        "Block the video feed entirely",
        "Short-form video",
        ['[aria-modal="true"] [data-testid="videoPlayer"]'],
        undefined,
        true,
      ),
      videoFeedFromLinks: researchElement("videos", "videoFeed", []),
    },
  },
  {
    site: "reddit",
    color: "#db5827",
    symbol: "r",
    name: "Reddit",
    domains: ["reddit.com"],
    elements: {
      sponsored: sponsoredElement([
        {
          selectors: [
            "shreddit-ad-post",
            "article:has(> shreddit-ad-post)",
            "shreddit-comments-page-ad",
            "shreddit-sidebar-ad",
            "shreddit-dynamic-ad-link",
            // Old Reddit.
            ".promotedlink",
            ".link.promoted",
          ],
        },
      ]),
      home: element(
        "Hide home feed",
        "Feeds",
        ["shreddit-feed", "#siteTable"],
        at("/", "/best", "/hot", "/new", "/top", "/rising"),
        true,
      ),
      popular: element(
        "Hide Popular and All feeds",
        "Feeds",
        ["shreddit-feed", "#siteTable"],
        at("/r/popular", "/r/all"),
        true,
      ),
      subreddits: element(
        "Hide subreddit feeds",
        "Feeds",
        ["shreddit-feed", "#siteTable"],
        (u) => /^\/r\/[^/]+(?:\/(?:hot|new|top|rising))?\/?$/.test(u.pathname),
        true,
      ),
      recommendations: element("Hide recommended posts", "Sidebar", [
        'faceplate-tracker[source="recommendation"]',
        "shreddit-recent-posts",
        "pdp-right-rail community-recommendation",
      ]),
      recentPosts: element("Hide Recent Posts", "Sidebar", [
        "recent-posts",
        "shreddit-recent-posts",
        "#right-sidebar-container recent-posts",
      ]),
      sidebar: element("Hide left sidebar", "Navigation", [
        "#left-sidebar-container",
      ]),
      chatButton: element("Hide Chat button", "Navigation", [
        'a[href^="https://chat.reddit.com"]',
        'button[aria-label="Open chat"]',
      ]),
      notificationsButton: element("Hide Notifications button", "Navigation", [
        'a[href="/notifications"]',
        'a[href="/notifications/"]',
        'a[href="/message/inbox/"]',
      ]),
      createButton: element("Hide Create Post button", "Navigation", [
        'a[href="/submit"]',
        'a[href$="/submit/"]',
      ]),
      comments: element("Hide comments", "Posts", [
        "shreddit-comment-tree",
        ".commentarea",
      ]),
      votes: element("Hide voting controls", "Posts", [
        '[slot="vote-button"]',
        ".midcol",
      ]),
      videos: element(
        "Block video playback",
        "Video",
        ["shreddit-player", "video"],
        undefined,
        true,
      ),
      // The "Suggested videos" panel over the player when a video ends: a header with a close
      // button, then a list of video posts.
      suggestedVideos: element("Hide suggested videos after a video", "Video", [
        "div:has(> .overlay-header + .overlay-recommendations)",
        ".overlay-header:has(+ .overlay-recommendations)",
        ".overlay-recommendations",
      ]),
    },
    shadowHosts: ["shreddit-player-2", "shreddit-player"],
  },
  {
    site: "substack",
    color: "#e57c34",
    symbol: "≡",
    name: "Substack",
    domains: ["substack.com"],
    elements: {
      home: element(
        "Hide Home feed",
        "Feeds",
        [
          'main [role="feed"]',
          '[data-testid="home-feed"]',
          '[class*="reader2-home"] [class*="feed"]',
          '[class*="reader2-home"] [class*="timeline"]',
          "main > div",
        ],
        at("/", "/home"),
        true,
      ),
      notes: element(
        "Hide Notes feed",
        "Feeds",
        ['main [role="feed"]', '[data-testid="notes-feed"]', "main > div"],
        at("/notes"),
        true,
      ),
      homeButton: element("Hide Home button", "Navigation", [
        '[role="navigation"] a[aria-label="Home"]',
        '[role="navigation"] a[href="/home"]',
      ]),
      subscriptionsButton: element("Hide Subscriptions button", "Navigation", [
        '[role="navigation"] a[aria-label="Subscriptions"]',
        '[role="navigation"] a[href^="/subscriptions"]',
      ]),
      exploreButton: element("Hide Explore button", "Navigation", [
        '[role="navigation"] a[aria-label="Explore"]',
        'a[href="/explore"]',
        'a[href="/discover"]',
      ]),
      notificationsButton: element("Hide Activity button", "Navigation", [
        '[role="navigation"] a[aria-label="Activity"]',
        'a[href="/activity"]',
      ]),
      chatButton: element("Hide Chat button", "Navigation", [
        '[role="navigation"] a[aria-label="Chat"]',
        'a[href="/chat"]',
      ]),
      videos: element(
        "Block video playback",
        "Video",
        ["video", '[data-testid="video-player"]'],
        undefined,
        true,
      ),
    },
  },
  {
    // Selectors use TikTok's data-e2e test attributes, which change less often than class
    // names. Not yet verified against live signed-in TikTok.
    site: "tiktok",
    color: "#fe2c55",
    symbol: "♪",
    name: "TikTok",
    domains: ["tiktok.com"],
    // TikTok is all short videos, so research mode stands on its own.
    research: {
      setting: "singleVideo",
      videoId: idFrom(/^\/@[^/]+\/(?:video|photo)\/([^/?#]+)/),
      scrollSelectors: [
        "video",
        '[data-e2e="browse-video"]',
        '[data-e2e="feed-video"]',
        '[data-e2e="recommend-list-item-container"]',
        "#column-list-container",
      ],
      keepScrolling: ['[data-e2e*="comment"]', '[class*="RightPanel"]'],
    },
    elements: {
      sponsored: sponsoredElement([
        {
          selectors: [
            '[data-e2e="recommend-list-item-container"]:has([data-e2e="ad-tag"])',
            'article:has([data-e2e="ad-tag"])',
          ],
        },
      ]),
      forYou: element(
        "Hide For You feed",
        "Feeds",
        [
          "#main-content-homepage_hot",
          '[data-e2e="recommend-list-item-container"]',
        ],
        at("/", "/foryou", "/en"),
        true,
      ),
      following: element(
        "Hide Following feed",
        "Feeds",
        [
          '[data-e2e="recommend-list-item-container"]',
          "#main-content-following",
        ],
        at("/following"),
        true,
      ),
      explore: element(
        "Hide Explore feed",
        "Feeds",
        ['[data-e2e="explore-item-list"]', "#main-content-explore_page"],
        at("/explore"),
        true,
      ),
      singleVideo: researchElement(
        "videos",
        undefined,
        [
          '[data-e2e="arrow-left"]',
          '[data-e2e="arrow-right"]',
          '[data-e2e="browse-video-prev"]',
          '[data-e2e="browse-video-next"]',
          '[data-e2e="feed-navigation-prev"]',
          '[data-e2e="feed-navigation-next"]',
        ],
        (url) => /\/@[^/]+\/(video|photo)\/[^/]+/.test(url.pathname),
      ),
      comments: element("Hide comments", "Video page", [
        '[data-e2e="comment-list"]',
        '[data-e2e="search-comment-container"]',
        '[data-e2e="browse-comment"]',
      ]),
      recommendedVideos: element(
        "Hide “You may like” recommended videos",
        "Sidebar",
        [
          '[data-e2e="browse-video-recommend"]',
          '[data-e2e="recommend-video-list"]',
          '[data-e2e="related-video"]',
          '[data-e2e="video-detail-related-video"]',
          '[class*="--DivRelatedTabContainer"]',
          // The "You may like" tab beside Comments.
          '[class*="RightPanel"] [class*="tux-tabbar__item-container"] > :nth-child(2)',
        ],
        (url) => /\/@[^/]+\/video\/[^/]+/.test(url.pathname),
      ),
      suggestedAccounts: element("Hide suggested accounts", "Sidebar", [
        '[data-e2e="recommend-user"]',
        '[data-e2e="suggest-accounts"]',
        // Profile pages: the "Suggested accounts" button and its cards.
        '[data-e2e="show-suggested-accounts"]',
        '[class*="--DivUserCardListContainer"]',
      ]),
      forYouButton: element("Hide For You button", "Navigation", [
        '[data-e2e="nav-foryou"]',
      ]),
      exploreButton: element("Hide Explore button", "Navigation", [
        '[data-e2e="nav-explore"]',
        'a[href="/explore"]',
      ]),
      followingButton: element("Hide Following button", "Navigation", [
        '[data-e2e="nav-following"]',
        'a[href="/following"]',
      ]),
      liveButton: element("Hide LIVE button", "Navigation", [
        '[data-e2e="nav-live"]',
        'a[href="/live"]',
      ]),
      messagesButton: element("Hide Messages button", "Navigation", [
        '[data-e2e="nav-messages"]',
        'a[href^="/messages"]',
      ]),
      activityButton: element("Hide Activity button", "Navigation", [
        '[data-e2e="nav-activity"]',
        '[data-e2e="inbox-icon"]',
      ]),
      uploadButton: element("Hide Upload button", "Navigation", [
        '[data-e2e="nav-upload"]',
        '[data-e2e="upload-icon"]',
        'a[href*="/upload"]',
      ]),
    },
  },
  {
    site: "facebook",
    color: "#1877f2",
    symbol: "f",
    name: "Facebook",
    domains: ["facebook.com", "fb.com", "fb.watch"],
    shortForm: {
      setting: "reels",
      label: "Facebook Reels",
      pathSegment: "reels?",
      examplePath: "/reel/123",
      playerSelectors: ['[aria-label="Reels"] video', 'div[data-pagelet*="Reels"] video'],
    },
    research: {
      setting: "reelsFromLinks",
      requires: "reels",
      videoId: idFrom(/^\/reels?\/([0-9]+)/),
      scrollSelectors: ['[role="main"]', "video"],
      keepScrolling: ['[role="complementary"]', '[role="dialog"]'],
    },
    // Checked against signed-in Facebook (Nov 2026): class names are generated, so these use
    // roles, labels, headings and link addresses.
    elements: {
      // Facebook draws a post's "Ad" label as a picture, in the same kind of link as an
      // ordinary post's timestamp; only the label's hidden text tells them apart, so this
      // reads that label (Samir's choice; tested December 2026).
      sponsored: sponsoredElement([
        {
          selectors: [],
          labelled: {
            posts: "[aria-posinset]",
            // Any hidden label in the post: Facebook moves the "Ad" label between layouts.
            labels: '[aria-labelledby], a[aria-label="Sponsored"], a[aria-label="Ad"]',
            texts: ["Ad", "Sponsored"],
          },
          coveredBy: ["feed"],
        },
      ]),
      feed: element(
        "Hide home feed",
        "Home page",
        [
          // The column of posts under its "Feed posts" heading; Stories and the post box are
          // regions of their own.
          '[role="main"] div:has(> h3):not([role="region"]):not([role="region"] *)',
          '[role="main"] [role="feed"]',
        ],
        at("/", "/home.php"),
        true,
      ),
      stories: element("Hide Stories", "Home page", ['[role="region"][aria-label="Stories"]', '[aria-label="Stories"]'], at("/", "/home.php")),
      rightRail: element("Hide sponsored and contacts sidebar", "Home page", ['[role="complementary"]'], at("/", "/home.php")),
      watch: element("Hide Video feed", "Video", ['[role="main"]'], (url) => /^\/(watch|video)(\/|$)/i.test(url.pathname), true),
      reels: element("Block Reels entirely", "Short-form video", [...fbTab("/reel"), '[aria-label="Reels"]', 'div[data-pagelet*="Reels"]'], undefined, true),
      reelsFromLinks: researchElement("Reels", "reels", []),
      reelsButton: element("Hide Reels button", "Navigation", fbTab("/reel")),
      groupsButton: element("Hide Groups button", "Navigation", fbTab("/groups/")),
      marketplaceButton: element("Hide Marketplace button", "Navigation", fbTab("/marketplace")),
      gamingButton: element("Hide Gaming button", "Navigation", fbTab("/gaming")),
      notificationsButton: element("Hide Notifications button", "Navigation", [
        '[role="banner"] [role="navigation"] > div:has([role="button"][aria-label^="Notifications"])',
        '[role="banner"] [role="button"][aria-label^="Notifications"]',
      ]),
    },
  },
  {
    site: "linkedin",
    color: "#0a66c2",
    symbol: "L",
    name: "LinkedIn",
    domains: ["linkedin.com", "lnkd.in"],
    // Checked against signed-in LinkedIn (Nov 2026): its redesign uses generated class names,
    // so these use test ids, the right column's label and link addresses. The floating
    // Messaging bar lives in a sealed part of the page that styles can't reach.
    elements: {
      sponsored: sponsoredElement([
        {
          selectors: [
            ".ad-banner-container",
            "[data-ad-banner]",
            'div[data-id^="urn:li:sponsored"]',
          ],
        },
      ]),
      feed: element(
        "Hide home feed",
        "Home page",
        ['[data-testid="mainFeed"]', '[data-finite-scroll-hotkey-context="FEED"]'],
        at("/feed"),
        true,
      ),
      news: element("Hide LinkedIn News", "Sidebar", [
        'aside[aria-label="Aside"] [data-display-contents="true"]:has(a[href*="/news/"])',
        "#feed-news-module",
      ]),
      games: element("Hide Today’s puzzles", "Sidebar", [
        'aside[aria-label="Aside"] [data-display-contents="true"]:has(a[href*="/games/"])',
      ]),
      notificationsButton: element("Hide Notifications button", "Navigation", [
        '[data-testid="primary-nav"] li:has(> a[href*="/notifications/"])',
      ]),
      messagingButton: element("Hide Messaging button", "Navigation", [
        '[data-testid="primary-nav"] li:has(> a[href*="/messaging/"])',
      ]),
      videos: element("Block video playback", "Video", ["video"], undefined, true),
    },
  },
  {
    site: "quora",
    color: "#b92b27",
    symbol: "Q",
    name: "Quora",
    domains: ["quora.com"],
    // Checked against signed-in Quora (Nov 2026): it marks its parts with "dom_annotate_*"
    // classes, and its top bar links use full addresses.
    elements: {
      sponsored: sponsoredElement([
        {
          selectors: [
            '[class*="dom_annotate_ad_"]',
            ".dom_annotate_google_ad",
            '[class*="dom_annotate_multifeed_bundle_"][class*="AdBundle"]',
          ],
        },
      ]),
      home: element("Hide home feed", "Feeds", [".dom_annotate_multifeed_home", "#mainContent"], at("/"), true),
      following: element(
        "Hide Following feed",
        "Feeds",
        ["#mainContent"],
        at("/following"),
        true,
      ),
      relatedQuestions: element("Hide related questions", "Question page", [".dom_annotate_related_questions"]),
      ads: element("Hide ads and promoted answers", "Question page", [
        ".dom_annotate_ad_promoted_answer",
        ".dom_annotate_ad_image_ad",
        ".dom_annotate_google_ad",
        ".dom_annotate_multifeed_bundle_BrandSafetyAdBundle",
      ]),
      spacesSidebar: element("Hide Spaces sidebar", "Sidebar", [".dom_annotate_feed_switcher"]),
      followingButton: element("Hide Following button", "Navigation", ['a[href$="quora.com/following"]']),
      answerButton: element("Hide Answer button", "Navigation", ['a[href$="quora.com/answer"]']),
      spacesButton: element("Hide Spaces button", "Navigation", ['a[href$="quora.com/spaces"]']),
      notificationsButton: element("Hide Notifications button", "Navigation", ['a[href$="quora.com/notifications"]']),
      videos: element("Block video playback", "Video", ["video"], undefined, true),
    },
  },
];
export function siteFor(host: string): SiteDefinition | undefined {
  return siteDefinitions.find((site) =>
    site.domains.some((domain) => hostMatchesDomain(host, domain)),
  );
}
/**
 * Selectors that name the page through the website's own mark (YouTube's page-subtype) stay
 * on at every address, whatever `when` says. The address alone isn't enough: YouTube changes
 * it first and leaves the old page up until the next one loads, which showed the hidden home
 * feed for a second after every search.
 */
const marksPage = (selector: string) => selector.includes("[page-subtype=");
export function enabledElements(
  settings: FeedSettings,
  href: string,
): FeedElement[] {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return [];
  }
  if (!settings.globalEnabled) return [];
  const site = siteFor(url.hostname);
  if (!site) return [];
  const on = settings.sites[site.site] ?? {};
  // On a video research mode lets through, the "block entirely" rules would hide its player.
  const research = researchMode(settings, url.hostname);
  const lifted = research?.requires && research.videoId(url) ? research.requires : undefined;
  return Object.entries(site.elements)
    .filter(
      ([key, value]) =>
        on[key] &&
        key !== lifted &&
        (!value.requires || on[value.requires]) &&
        (!value.when || value.when(url) || value.selectors.some(marksPage)),
    )
    .map(([, value]) =>
      value.when && !value.when(url)
        ? { ...value, selectors: value.selectors.filter(marksPage) }
        : value,
    );
}
/** The site's research mode, when it is switched on (and so is the block it loosens). */
export function researchMode(
  settings: FeedSettings,
  host: string,
): ResearchDefinition | undefined {
  if (!settings.globalEnabled) return;
  const site = siteFor(host);
  const research = site?.research;
  const on = site && settings.sites[site.site];
  return research && on?.[research.setting] && (!research.requires || on[research.requires])
    ? research
    : undefined;
}
export function activeSelectors(settings: FeedSettings, href: string): string[] {
  const elements = enabledElements(settings, href);
  if (!elements.some((e) => e.parts)) return elements.flatMap((value) => value.selectors);
  const url = new URL(href);
  const site = siteFor(url.hostname)!;
  // A part isn't needed where another switch already hides its whole area.
  const hiding = new Set(elements.filter((e) => !e.parts).map((e) => e));
  const covers = (key: string) => {
    const other = site.elements[key];
    return Boolean(other && hiding.has(other));
  };
  return elements.flatMap((value) =>
    value.parts
      ? activeParts(value.parts, url, covers).flatMap((part) =>
          part.labelled ? [...part.selectors, `${part.labelled.posts}[${SPONSORED_MARK}]`] : part.selectors,
        )
      : value.selectors,
  );
}
const activeParts = (parts: FeedPart[], url: URL, covers: (key: string) => boolean) =>
  parts.filter((part) => (!part.when || part.when(url)) && !part.coveredBy?.some(covers));
/** The label rules in force on this page (see FeedPart.labelled). */
export function activeLabelRules(settings: FeedSettings, href: string): LabelRule[] {
  const elements = enabledElements(settings, href);
  if (!elements.some((e) => e.parts?.some((p) => p.labelled))) return [];
  const url = new URL(href);
  const site = siteFor(url.hostname)!;
  const hiding = new Set(elements.filter((e) => !e.parts));
  const covers = (key: string) => Boolean(site.elements[key] && hiding.has(site.elements[key]));
  return elements.flatMap((e) => (e.parts ? activeParts(e.parts, url, covers).flatMap((p) => (p.labelled ? [p.labelled] : [])) : []));
}
/**
 * Marks the posts whose own ad label says so, and unmarks any that no longer do. Reads only
 * each post's label (its text, aria-label or aria-labelledby target). Returns how many posts
 * are marked.
 */
// Only what markLabelledPosts touches, so the setup library's Worker (no DOM types) can build
// this file too. A real document fits.
interface LabelNode {
  getAttribute(name: string): string | null;
  textContent: string | null;
  ownerDocument: { getElementById(id: string): { textContent: string | null } | null } | null;
}
interface PostNode {
  querySelectorAll(selector: string): Iterable<LabelNode>;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}
export function markLabelledPosts(
  root: { querySelectorAll(selector: string): Iterable<PostNode> },
  rules: LabelRule[],
): number {
  let marked = 0;
  for (const rule of rules) {
    const texts = new Set(rule.texts);
    for (const post of root.querySelectorAll(rule.posts)) {
      const ad = [...post.querySelectorAll(rule.labels)].some((label) => {
        // A label may point at several pieces (aria-labelledby="a b"): any piece can be the label.
        const ids = label.getAttribute("aria-labelledby")?.split(/\s+/).filter(Boolean);
        const pieces = ids?.length
          ? ids.map((id: string) => label.ownerDocument?.getElementById(id)?.textContent ?? "")
          : [label.getAttribute("aria-label") ?? label.textContent ?? ""];
        return pieces.some((text: string) => texts.has(text.trim()));
      });
      if (ad) {
        marked++;
        if (!post.hasAttribute(SPONSORED_MARK)) post.setAttribute(SPONSORED_MARK, "");
      } else if (post.hasAttribute(SPONSORED_MARK)) post.removeAttribute(SPONSORED_MARK);
    }
  }
  return marked;
}
export const buildBlockingCss = (settings: FeedSettings, href: string) =>
  [
    ...activeSelectors(settings, href).map((selector) => `${selector}{display:none!important}`),
    ...enabledElements(settings, href).flatMap((e) => (e.css ? [e.css] : [])),
  ].join("\n");
/** The full-screen guard in force on this page, if any (FeedElement.fullscreenGuard). */
export const activeFullscreenGuard = (settings: FeedSettings, href: string) =>
  enabledElements(settings, href).find((e) => e.fullscreenGuard)?.fullscreenGuard;
/** Whether a key or wheel event should be swallowed by the guard (see FeedElement). */
export function swallowedInFullscreen(
  guard: FullscreenGuard | undefined,
  // Only what this needs from the full-screen element, so the setup library's Worker (no DOM
  // types) can build this file too.
  fullscreen: { matches(selector: string): boolean; querySelector(selector: string): unknown } | null,
  event: { type: string; key?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; deltaY?: number; editable?: boolean },
): boolean {
  if (!guard || !fullscreen) return false;
  if (!fullscreen.matches(guard.player) && !fullscreen.querySelector(guard.player)) return false;
  if (event.type === "keydown")
    return !event.ctrlKey && !event.metaKey && !event.altKey && !event.editable && guard.keys.includes((event.key ?? "").toLowerCase());
  return event.type === "wheel" && Boolean(guard.wheel) && (event.deltaY ?? 0) > 0;
}
/** The site's short-form definition, when its "block entirely" setting is on. */
export function activeShortForm(
  settings: FeedSettings,
  host: string,
): ShortFormDefinition | undefined {
  if (!settings.globalEnabled) return;
  const site = siteFor(host);
  const short = site?.shortForm;
  if (researchMode(settings, host)) return;
  return short && settings.sites[site.site]?.[short.setting]
    ? short
    : undefined;
}
/** Matches a short-form URL path such as /shorts/abc or /reel/abc. */
export const shortFormPath = (short: ShortFormDefinition) =>
  new RegExp(`^/(?:${short.pathSegment})(?:/|$)`, "i");
/** These are content restrictions, not URL rewrites into a different player. */
export function shortFormBlock(
  settings: FeedSettings,
  href: string,
): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return;
  }
  const short = activeShortForm(settings, url.hostname);
  if (short) return shortFormPath(short).test(url.pathname) ? short.label : undefined;
  // Research mode opens a linked video, never the feed itself (Instagram's /reels/).
  const research = researchMode(settings, url.hostname);
  const loosened = research?.requires ? siteFor(url.hostname)?.shortForm : undefined;
  return loosened && shortFormPath(loosened).test(url.pathname) && !research!.videoId(url)
    ? loosened.label
    : undefined;
}
/** Every short-form label, for pages that must recognise one. */
export const shortFormLabels = siteDefinitions.flatMap((s) =>
  s.shortForm ? [s.shortForm.label] : [],
);
export function feedLabels(site: FeedSite): Record<string, string> {
  return Object.fromEntries(
    Object.entries(siteDefinitions.find((s) => s.site === site)!.elements).map(
      ([key, value]) => [key, value.label],
    ),
  );
}
