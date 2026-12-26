/** Narrow wire format shared by the Worker and extension. Never serialize AppState here. */
import type { DayOfWeek, FeedSite } from "./index.ts";
import { siteDefinitions } from "../../feed-blockers/src/index.ts";

export const sites = siteDefinitions.map(({ site }) => site);

export type Change =
  | { site: FeedSite; kind: "limit"; minutes: number | null }
  | {
      site: FeedSite;
      kind: "block";
      schedule:
        | { days: DayOfWeek[]; startMinute: number; endMinute: number; timeZone: string }
        | { startAt: number; endAt: number }
        | null;
    };
export interface Delivery {
  requestId: string;
  revision: number;
  createdAt: number;
  change: Change;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function integer(value: unknown, max: number, min = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
const timestamp = (value: unknown) => integer(value, 8640000000000000, 1);

export function isChange(change: unknown): change is Change {
  if (
    !record(change) ||
    Object.keys(change).length !== 3 ||
    !sites.some((site) => site === change.site)
  )
    return false;
  if (change.kind === "limit") return change.minutes === null || integer(change.minutes, 1440);
  const s = change.schedule;
  if (change.kind !== "block") return false;
  if (s === null) return true;
  if (!record(s)) return false;
  if ("startAt" in s)
    return (
      Object.keys(s).length === 2 && timestamp(s.startAt) && timestamp(s.endAt) && s.endAt > s.startAt
    );
  if (
    Object.keys(s).length !== 4 ||
    !Array.isArray(s.days) ||
    s.days.length < 1 ||
    s.days.length > 7 ||
    !s.days.every((d) => integer(d, 6)) ||
    new Set(s.days).size !== s.days.length ||
    !integer(s.startMinute, 1439) ||
    !integer(s.endMinute, 1440) ||
    typeof s.timeZone !== "string" ||
    s.timeZone.length > 80 ||
    !/^(UTC|[A-Za-z_]+\/[A-Za-z0-9_+\-/]+)$/.test(s.timeZone)
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: s.timeZone });
    return true;
  } catch {
    return false;
  }
}

export function isDelivery(value: unknown): value is Delivery {
  return (
    record(value) &&
    Object.keys(value).length === 4 &&
    typeof value.requestId === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(value.requestId) &&
    integer(value.revision, Number.MAX_SAFE_INTEGER, 1) &&
    timestamp(value.createdAt) &&
    isChange(value.change)
  );
}
