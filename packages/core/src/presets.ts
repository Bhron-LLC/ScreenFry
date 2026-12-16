import { siteDefinitions } from "@feeds/index";
import { LOADOUT_COUNT, type AccessWindow, type AppState, type DayOfWeek, type EarnGoal } from "@shared/index";
import {
  copyToLoadout,
  loadoutSettings,
  markPresetsOffered,
  setLoadoutFromCode,
  type ActionContext,
  type ActionResult,
  type SettingsExport,
} from "./actions";
import { createDefaultState } from "./defaults";
import { encodeShareCode } from "./share";

/** A ready-made setup: offered the first time the settings page opens, and from Websites. */
export interface Preset {
  id: "popular" | "strict" | "chill" | "short-free" | "bhron";
  name: string;
  summary: string;
  /** What it does, in a few short lines. */
  points: string[];
  /** The setup, in the shape a share code holds (applied the same way as a pasted code). */
  settings(): Pick<SettingsExport, "rules" | "windows" | "earnGoals" | "feedSettings" | "warningsEnabled">;
}

const EVERY_DAY: DayOfWeek[] = [0, 1, 2, 3, 4, 5, 6];

/** A fresh install's setup, to build each preset on. */
function base() {
  const { rules, feedSettings, warningsEnabled } = createDefaultState();
  return { rules, windows: [] as AccessWindow[], earnGoals: [] as EarnGoal[], feedSettings, warningsEnabled };
}

/**
 * Hides every feed, and blocks Shorts, Reels and video feeds in research mode on every website:
 * one opened from a link still plays, but nothing past it does (Samir's choice for Most popular,
 * over blocking them entirely).
 */
function hideFeedsAndShorts(feedSettings: ReturnType<typeof base>["feedSettings"]) {
  for (const site of siteDefinitions) {
    const on = feedSettings.sites[site.site];
    for (const [key, element] of Object.entries(site.elements))
      if (element.group === "Feeds" && !element.requires) on[key] = true;
    if (site.shortForm) on[site.shortForm.setting] = true;
    if (site.research) on[site.research.setting] = true;
  }
}

/**
 * Bhron mode: Samir's own setup (his Safari loadout, Dec 16 2026). The switches it turns on,
 * by website; everything else stays as on a fresh install.
 */
const BHRON_SWITCHES: Partial<Record<string, string[]>> = {
  // fullscreenGrid (Hide recommendations in full screen) is a beta switch: ignored until it ships.
  youtube: ["home", "subscriptions", "recommendations", "endscreen", "fullscreenGrid", "shorts", "shortsFromLinks", "shortsButton", "subscriptionsButton"],
  instagram: ["home", "stories", "reels", "reelsFromLinks"],
  x: ["forYou", "following", "trending", "suggestions", "premium", "exploreButton", "videoFeed", "videoFeedFromLinks"],
  reddit: ["home", "popular", "subreddits", "sidebar"],
  substack: ["home", "notes", "exploreButton"],
  tiktok: ["forYou", "following", "singleVideo", "recommendedVideos", "suggestedAccounts", "exploreButton", "followingButton", "liveButton"],
  facebook: ["feed", "stories", "rightRail", "marketplaceButton", "gamingButton"],
  linkedin: ["feed"],
};
/** Bhron mode's evening Fry Time, in minutes a day per website. */
const BHRON_BRAINROT: Record<string, number> = { youtube: 10, instagram: 3, reddit: 5, x: 2, substack: 5, linkedin: 3 };
/** Bhron mode's study sites: an hour on either earns Fry Time. */
const BHRON_STUDY = ["uworld.com", "mehlmanmedical.com"];

/** TikTok is short videos all the way through, so "no Shorts" blocks it. */
const SHORT_VIDEO_ONLY = new Set(["tiktok"]);

export const PRESETS: Preset[] = [
  {
    id: "popular",
    name: "Most popular",
    summary: "No feeds, Shorts only from links, and an evening break.",
    points: [
      "Every feed hidden and Shorts, Reels and video feeds blocked, on every website.",
      "Research mode: a Short or Reel opened from a link still plays, but you can’t scroll on to the next one.",
      "Fry Time from 6 pm to midnight: feeds come back for 30 minutes a day on each website.",
      "Search, links, profiles and messages keep working.",
    ],
    settings() {
      const setup = base();
      hideFeedsAndShorts(setup.feedSettings);
      setup.windows = [
        {
          id: "preset-evening-fry-time",
          label: "Evening Fry Time",
          enabled: true,
          domains: siteDefinitions.map((s) => s.domains[0]),
          days: EVERY_DAY,
          startMinute: 18 * 60,
          endMinute: 24 * 60,
          mode: "free",
          freeMinutes: 30,
        },
      ];
      return setup;
    },
  },
  {
    id: "strict",
    name: "Strict mode",
    summary: "Every website blocked.",
    points: [
      "YouTube, Instagram, X, Reddit, Substack, TikTok, Facebook, LinkedIn and Quora are blocked all day.",
      "Turn one back on from its page whenever you need it.",
    ],
    settings() {
      const setup = base();
      setup.rules = setup.rules.map((r) => ({ ...r, blocked: true }));
      return setup;
    },
  },
  {
    id: "chill",
    name: "Chill mode",
    summary: "One hour a day on each website.",
    points: [
      "A 1-hour daily limit on every website, reset at midnight.",
      "Feeds stay as they are; change any website's controls later.",
    ],
    settings() {
      const setup = base();
      setup.rules = setup.rules.map((r) => ({ ...r, dailyAllowance: { defaultMinutes: 60 } }));
      return setup;
    },
  },
  {
    id: "short-free",
    name: "Short-free",
    summary: "No Shorts, Reels or video feeds.",
    points: [
      "Shorts, Reels and endless video feeds blocked on every website, even from links.",
      "TikTok is blocked, since it's all short videos.",
      "Everything else stays as it is.",
    ],
    settings() {
      const setup = base();
      for (const site of siteDefinitions)
        if (site.shortForm) setup.feedSettings.sites[site.site][site.shortForm.setting] = true;
      setup.rules = setup.rules.map((r) => (SHORT_VIDEO_ONLY.has(r.id) ? { ...r, blocked: true } : r));
      return setup;
    },
  },
  {
    id: "bhron",
    name: "Bhron mode",
    summary: "Samir’s own setup: research mode, an evening break, and Fry Time earned by studying.",
    points: [
      "Feeds hidden on YouTube, Instagram, X, Reddit, Substack, TikTok, Facebook and LinkedIn; Shorts, Reels and video feeds open from links only.",
      "Brainrot, 6 pm to 3 am: a few minutes of feeds a day (YouTube 10, Reddit and Substack 5, Instagram and LinkedIn 3, X 2).",
      "An hour on UWorld or Mehlman Medical earns 3, then 5, then 7 minutes of Fry Time on YouTube, Instagram, X and Reddit, up to 3 times a day.",
    ],
    settings() {
      const setup = base();
      for (const [site, keys] of Object.entries(BHRON_SWITCHES))
        for (const key of keys ?? []) {
          const on = setup.feedSettings.sites[site as keyof typeof setup.feedSettings.sites];
          // Only switches this version has.
          if (key in on) on[key] = true;
        }
      const domainsOf = (ids: string[]) => setup.rules.filter((r) => ids.includes(r.id)).flatMap((r) => r.domains);
      setup.windows = [
        {
          id: "preset-bhron-brainrot",
          label: "Brainrot",
          enabled: true,
          domains: domainsOf(Object.keys(BHRON_BRAINROT)),
          days: EVERY_DAY,
          startMinute: 18 * 60,
          endMinute: 3 * 60,
          mode: "free",
          freeMinutesBySite: { ...BHRON_BRAINROT },
        },
      ];
      setup.earnGoals = BHRON_STUDY.map((domain) => ({
        id: `preset-bhron-${domain}`,
        label: `Earn it on ${domain}`,
        enabled: true,
        minutes: 60,
        goalDomains: [domain],
        lockedDomains: domainsOf(["youtube", "instagram", "x", "reddit"]),
        reward: "fry",
        repeats: 3,
        fryMinutes: 3,
        fryMinutesSchedule: [3, 5, 7],
      }));
      return setup;
    },
  },
];

export const presetById = (id: unknown): Preset | undefined => PRESETS.find((p) => p.id === id);

/**
 * Before a preset replaces the setup in use: whether that setup has anything in it (a fresh
 * install's doesn't), and the empty loadout it can be saved in first, if there is one.
 */
export async function presetBackup(state: AppState, now: number): Promise<{ changed: boolean; empty?: number }> {
  const setupOf = (s: AppState) => {
    const { rules, windows, earnGoals, feedSettings } = loadoutSettings(s, s.activeLoadout ?? 0, now)!;
    return { rules, windows, earnGoals, feedSettings, warningsEnabled: s.warningsEnabled };
  };
  const changed = (await encodeShareCode(setupOf(state))) !== (await encodeShareCode(setupOf(createDefaultState())));
  const active = state.activeLoadout ?? 0;
  const empty = Array.from({ length: LOADOUT_COUNT }, (_, i) => i).find((i) => i !== active && !state.loadouts?.[i]);
  return { changed, empty };
}

/** Why a preset from the Mac app wasn't used: nowhere to keep the setup it would replace. */
export const PRESET_NEEDS_EMPTY_LOADOUT =
  "Every loadout is full here, so ScreenFry didn’t replace your setup with the preset. Empty a loadout on the Share page, or choose the preset in ScreenFry’s settings here.";

/**
 * Uses a preset as the live setup, as the Mac app asks: the current setup goes into an empty
 * loadout first when it has anything in it, and with every loadout full nothing changes (the
 * app promises the setup is kept). Needs the settings password when one is on.
 */
export async function applyPreset(
  ctx: ActionContext,
  preset: Preset,
): Promise<ActionResult<{ state: AppState; savedTo?: number }>> {
  const state = await ctx.store.get();
  const { changed, empty } = await presetBackup(state, ctx.now());
  if (changed && empty === undefined) return { ok: false, error: PRESET_NEEDS_EMPTY_LOADOUT };
  const savedTo = changed ? empty : undefined;
  if (savedTo !== undefined) {
    const saved = await copyToLoadout(ctx, savedTo);
    if (!saved.ok) return saved;
  }
  const r = await setLoadoutFromCode(ctx, state.activeLoadout ?? 0, await encodeShareCode(preset.settings()));
  if (!r.ok) return r;
  const marked = await markPresetsOffered(ctx);
  return { ok: true, data: { state: marked.ok ? marked.data : r.data, savedTo } };
}
