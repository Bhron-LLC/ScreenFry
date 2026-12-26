import type { AppState, FeedSite } from "@shared/index";
import { launchSites } from "./sites";

export const blockId = (site: FeedSite) => `assistant-block-${site}`;
export const limitId = (site: FeedSite) => `limit-${site}`;

/** Each website has two independently editable restrictions. Keep deletion clocks too. */
export function recordLocalEdits(
  before: Pick<AppState, "rules" | "windows">,
  after: AppState,
  now: number,
) {
  function changed(key: string, oldValue: unknown, newValue: unknown) {
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) return;
    const edits = (after.restrictionEdits ??= {});
    (edits[key] ??= {}).localAt = now;
  }
  for (const { id, domain } of launchSites) {
    if (before.rules !== after.rules) {
      const limit = (rules: AppState["rules"]) => {
        const rule = rules.find((r) => r.domains.includes(domain));
        return [rule?.enabled === false, rule?.dailyAllowance];
      };
      changed(limitId(id), limit(before.rules), limit(after.rules));
    }
    if (before.windows !== after.windows) {
      // Manually created windows are independent even if they cover the same site.
      const key = blockId(id);
      changed(
        key,
        before.windows.find((w) => w.id === key),
        after.windows.find((w) => w.id === key),
      );
    }
  }
}
