import { isChange, sites, type Change } from "../../packages/shared-types/src/assistant.ts";
import { enqueue, linked, settled, type status } from "./delivery.ts";
import type { Env } from "./db.ts";

type Fields = Record<string, unknown>;
const operation = {
  type: "string",
  pattern: "^[a-zA-Z0-9_-]{8,128}$",
  description: "Optional unique operation ID. Reuse only to retry this exact edit.",
};
const edit = {
  site: { type: "string", enum: sites },
  browser: {
    type: "string",
    enum: ["all", "chrome", "safari", "both"],
    default: "all",
    description:
      "Default all linked browsers. Use both if Chrome AND Safari were explicitly requested.",
  },
  operation_id: operation,
};
const minutes = { type: "integer", minimum: 0, maximum: 1440 };
const instant = {
  type: "string",
  format: "date-time",
  description: "ISO timestamp with explicit offset or Z.",
};
const weekly = {
  days: {
    type: "array",
    minItems: 1,
    maxItems: 7,
    uniqueItems: true,
    items: { type: "integer", minimum: 0, maximum: 6 },
    description: "Weekdays starting with Sunday = 0.",
  },
  start_minute: { ...minutes, maximum: 1439, description: "Minutes after local midnight." },
  end_minute: { ...minutes, description: "Exclusive. Earlier means overnight. Equal means all day." },
  time_zone: { type: "string", description: "IANA time zone matching the browser's local clock." },
};
const receipt = {
  type: "object",
  properties: {
    requestId: { type: "string", format: "uuid" },
    results: {
      type: "array",
      items: {
        type: "object",
        properties: {
          browser: { type: "string", enum: ["chrome", "safari"] },
          status: {
            type: "string",
            enum: [
              "pending",
              "applied",
              "password",
              "permission",
              "conflict",
              "expired",
              "superseded",
              "disconnected",
            ],
          },
        },
        required: ["browser", "status"],
        additionalProperties: false,
      },
    },
  },
  required: ["requestId", "results"],
  additionalProperties: false,
};
const browserList = {
  type: "object",
  properties: {
    browsers: { type: "array", items: { type: "string", enum: ["chrome", "safari"] } },
  },
  required: ["browsers"],
  additionalProperties: false,
};
function tool(
  name: string,
  title: string,
  description: string,
  properties: Fields,
  required: string[],
  readOnlyHint = false,
  outputSchema: object = receipt,
) {
  return {
    name,
    title,
    description,
    annotations: {
      readOnlyHint,
      destructiveHint: !readOnlyHint,
      openWorldHint: false,
      idempotentHint: readOnlyHint,
    },
    securitySchemes: [{ type: "oauth2", scopes: ["screenfry:manage"] }],
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    outputSchema,
  };
}
export const tools = [
  tool(
    "list_browsers",
    "List linked browsers",
    "Only browsers linked to this assistant. No usage or settings.",
    {},
    [],
    true,
    browserList,
  ),
  tool(
    "get_request_status",
    "Check delivery",
    "Call after every change, before answering. Waits up to 40 seconds for the browser to confirm, then returns the result per browser. If a recent change is still pending, call once more. Never report pending as applied.",
    { request_id: { type: "string", format: "uuid" } },
    ["request_id"],
    true,
  ),
  tool(
    "set_daily_limit",
    "Set a daily website limit",
    "Set or replace a daily limit in minutes per browser, counted separately. Zero blocks all day. Keeps time already used.",
    { ...edit, minutes },
    ["site", "minutes"],
  ),
  tool(
    "remove_daily_limit",
    "Remove a daily website limit",
    "Remove only the daily limit, preserving all other rules. Clarify ambiguous unblock requests first.",
    edit,
    ["site"],
  ),
  tool(
    "set_block_schedule",
    "Schedule a website block",
    "Set or replace this site's one assistant block. For weekly blocks provide days, start_minute, end_minute and time_zone. For one-time blocks provide only start_at and end_at with offsets. To allow a site only during certain hours, block the remaining hours and say so. Ask for missing work hours, days or zone.",
    { ...edit, ...weekly, start_at: instant, end_at: instant },
    ["site"],
  ),
  tool(
    "remove_block_schedule",
    "Remove a scheduled website block",
    "Remove only this site's assistant block. Manually created windows and daily limits remain. Clarify ambiguous requests first.",
    edit,
    ["site"],
  ),
];
export const instructions =
  "List browsers before changes. Describe the website, exact change and browsers for confirmation. Limits are per browser. Use a fresh operation_id for each intentional change and reuse it on retry. Ask which restriction if ambiguous. Never request a code or password in chat. Report results per browser. A change is first queued, and Chrome usually applies it within seconds while other browsers check in about once a minute. After each change call get_request_status, which waits for confirmation, and report that result instead of the initial pending status.";

function date(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      value,
    )
  )
    return NaN;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)
    ? Date.parse(value)
    : NaN;
}
function summary(change: Change) {
  if (change.kind === "limit")
    return change.minutes === null
      ? "Remove daily limit"
      : change.minutes + " minutes daily per browser";
  const block = change.schedule;
  if (!block) return "Remove assistant block";
  if ("startAt" in block)
    return (
      "Block from " +
      new Date(block.startAt).toISOString() +
      " to " +
      new Date(block.endAt).toISOString()
    );
  const days = block.days.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(", ");
  const time = (m: number) =>
    String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  const hours =
    block.startMinute === block.endMinute
      ? "all day"
      : time(block.startMinute) + "–" + time(block.endMinute);
  return "Block " + days + " " + hours + " " + block.timeZone;
}
function describe(data: NonNullable<Awaited<ReturnType<typeof status>>>, queued = false) {
  const meaning: Record<string, string> = {
    password: "Open ScreenFry in this browser, unlock Settings and select AI assistants → Check now.",
    permission: "Allow ScreenFry access to this website in this browser, then check again.",
    conflict:
      "Local edit, conflicting window or different time zone. Check local settings. Nothing changed.",
    pending: queued
      ? "Queued. Not the final result."
      : "Not confirmed yet. The browser may be closed, or may apply this at its next check-in.",
    applied: "Applied.",
    superseded: "Replaced by a newer request.",
    disconnected: "Disconnected.",
    expired: "Expired.",
  };
  return (
    data.results.map((r) => r.browser + " — " + meaning[r.status]).join("\n") +
    "\nRequest ID " +
    data.requestId +
    (queued && data.results.some((r) => r.status === "pending")
      ? "\nCall get_request_status with this ID now. It waits for the browser to confirm."
      : "")
  );
}
function result(text: string, data?: object) {
  return {
    content: [{ type: "text", text }],
    ...(data ? { structuredContent: data } : { isError: true }),
  };
}

export async function callTool(env: Env, grant: string, name: string, args: Fields) {
  const schema = tools.find((t) => t.name === name)?.inputSchema;
  if (
    !schema ||
    Object.keys(args).some((k) => !Object.hasOwn(schema.properties, k)) ||
    schema.required.some((k) => !Object.hasOwn(args, k))
  )
    return result("Missing or unknown arguments. No changes made.");
  if (name === "list_browsers") {
    const browsers = await linked(env, grant);
    return result("Linked browsers for this assistant — " + browsers.join(", "), { browsers });
  }
  if (name === "get_request_status") {
    const data = typeof args.request_id === "string" && (await settled(env, grant, args.request_id));
    return data
      ? result(describe(data), data)
      : result("No such request for this connection, or the receipt expired.");
  }
  if (env.WRITES_ENABLED !== "true")
    return result("Remote changes are paused. Local restrictions still work.");
  const { site, operation_id, browser = "all" } = args;
  if (
    (browser !== "all" && browser !== "chrome" && browser !== "safari" && browser !== "both") ||
    (operation_id !== undefined &&
      (typeof operation_id !== "string" || !new RegExp(operation.pattern).test(operation_id)))
  )
    return result("Invalid browser or operation ID. No changes made.");
  const once = "start_at" in args || "end_at" in args;
  if (once && Object.keys(weekly).some((k) => k in args))
    return result("Choose either a one-time or a weekly block.");
  const change = name.endsWith("daily_limit")
    ? { site, kind: "limit", minutes: name.startsWith("remove") ? null : args.minutes }
    : {
        site,
        kind: "block",
        schedule: name.startsWith("remove")
          ? null
          : once
            ? { startAt: date(args.start_at), endAt: date(args.end_at) }
            : {
                days: args.days,
                startMinute: args.start_minute,
                endMinute: args.end_minute,
                timeZone: args.time_zone,
              },
      };
  if (!isChange(change) || (name === "set_daily_limit" && args.minutes === null))
    return result(
      "Check the supported site and limit or schedule. Ask for missing days, hours and time zone. No changes made.",
    );
  if (
    change.kind === "block" &&
    change.schedule &&
    "endAt" in change.schedule &&
    change.schedule.endAt <= Date.now()
  )
    return result("That block has already ended. No changes made.");
  const queued = await enqueue(env, grant, browser, change, operation_id);
  if (!queued)
    return result(
      "Requested browser missing. No changes made. Install or update ScreenFry in the requested browser. Chrome works without the Mac app. For Safari enable the extension in Safari Settings. Reconnect this assistant with fresh codes from Settings → AI assistants for every browser you want linked. Enter codes only on ScreenFry’s connection page.",
    );
  // A repeated key reports the original receipt. Never describe a changed payload as applied.
  const description = queued.retry
    ? "Existing request for this operation ID"
    : change.site + " · " + summary(change);
  return result(description + "\n" + describe(queued.receipt, true), queued.receipt);
}
