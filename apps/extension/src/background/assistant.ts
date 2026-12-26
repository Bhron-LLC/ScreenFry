import { unlockSettings, type ActionContext, type ActionResult } from "@core/actions";
import { applyDelivery } from "@core/assistant";
import { isDelivery, type Delivery } from "@shared/assistant";
import type { FeedSite } from "@shared/index";
import { siteDefinitions } from "@feeds/index";
import type { AssistantRequest, AssistantStatus } from "@browser/messages";
import { detectBrowser } from "@browser/platform";
import { withTimeout } from "@browser/scheduling";

declare const __ASSISTANT_ORIGIN__: string;
type Grant = AssistantStatus["grants"][number];
interface Installation {
  token: string;
  grants: Grant[];
  expiresAt?: number;
  retryAt?: number;
  failures?: number;
  nextCheck?: number;
  password?: boolean;
  permission?: boolean;
}
interface Vault {
  read(): Promise<Installation | undefined>;
  write(value?: Installation): Promise<void>;
}
const database = "screenfry-assistants";

/** A reset from a regular build must also forget a previous pilot connection. */
export function eraseAssistantStorage(): Promise<void> {
  return new Promise((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase(database);
    deletion.onsuccess = () => resolve();
    deletion.onerror = () => reject(deletion.error);
  });
}

// chrome.storage.local broadcasts each write to content scripts. Keep this secret
// in the extension's own IndexedDB instead. Neither share codes nor the Mac bridge
// have access to it. A different deployment must never receive an old token.
function transaction<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const db = indexedDB.open(database, 1);
    db.onupgradeneeded = () => db.result.createObjectStore("installation");
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const tx = db.result.transaction("installation", mode);
      db.result.close();
      tx.onabort = () => reject(tx.error);
      const request = use(tx.objectStore("installation"));
      tx.oncomplete = () => resolve(request.result);
    };
  });
}
const vault: Vault = {
  read: () => transaction("readonly", (s) => s.get(__ASSISTANT_ORIGIN__)),
  async write(value) {
    if (value) await transaction("readwrite", (s) => s.put(value, __ASSISTANT_ORIGIN__));
    else await eraseAssistantStorage();
  },
};
function newToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

type Endpoint = "pair" | "pull" | "wait" | "ack" | "disconnect" | "revoke";
const unavailable = "Can’t reach ScreenFry’s connection service. Your local controls still work.";
class Unlinked extends Error {}
async function post(action: Endpoint, token: string, body: object = {}, timeout = 6000) {
  const response = await fetch(__ASSISTANT_ORIGIN__ + "/v1/browser/" + action, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(timeout),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(body),
  });
  if (response.status === 401) throw new Unlinked();
  if (!response.ok) throw new Error(unavailable);
  const json: unknown = await response.json();
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error(unavailable);
  return json as Record<string, unknown>;
}
function validGrant(value: unknown): value is Grant {
  const g = value as Grant;
  return Boolean(
    g &&
    typeof g.id === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(g.id) &&
    typeof g.assistant === "string" &&
    g.assistant.length <= 120,
  );
}
function parsePull(data: Record<string, unknown>, now: number) {
  const { grants, changes, pairingExpiresAt } = data;
  if (
    !Array.isArray(grants) ||
    !grants.every(validGrant) ||
    !Array.isArray(changes) ||
    !changes.every(isDelivery) ||
    changes.length > 2 * siteDefinitions.length ||
    (!grants.length && changes.length) ||
    !(pairingExpiresAt === null || Number.isSafeInteger(pairingExpiresAt))
  )
    throw new Error(unavailable);
  // One pending change per restriction. Never replay a stale revision, even if a
  // future endpoint accidentally includes two revisions in its response.
  const latest = new Map<string, Delivery>();
  for (const item of changes as Delivery[]) {
    const key = item.change.site + ":" + item.change.kind;
    if ((latest.get(key)?.revision ?? -1) < item.revision) latest.set(key, item);
  }
  return {
    grants: grants.map(({ id, assistant }) => ({ id, assistant })),
    deliveries: [...latest.values()],
    expiresAt:
      typeof pairingExpiresAt === "number" && pairingExpiresAt > now ? pairingExpiresAt : undefined,
  };
}
/** Chrome stops an idle background after 30 seconds. Calling an extension API restarts that
 * clock, so each held request (at most 24 seconds) finishes before the next call. A locked
 * computer goes back to checking once a minute. */
async function awake() {
  try {
    return (await withTimeout(chrome.idle.queryState(60))) !== "locked";
  } catch {
    return false;
  }
}
async function hasAccess(site: FeedSite) {
  const domains = siteDefinitions.find((s) => s.site === site)!.domains;
  try {
    return await withTimeout(
      chrome.permissions.contains({
        origins: domains.map((d) => `https://*.${d}/*`),
      }),
    );
  } catch {
    return false;
  }
}
function view(link?: Installation): AssistantStatus {
  return {
    grants: link?.grants ?? [],
    expiresAt: link?.expiresAt,
    password: link?.password,
    permission: link?.permission,
    offline: Boolean(link?.failures),
  };
}

/** One owner for polling and connection changes. Never wait on HTTP inside a
 * state-store update or in the heartbeat's local enforcement path. */
export class AssistantClient {
  private tail: Promise<unknown> = Promise.resolve();
  private listening = false;
  constructor(
    private ctx: ActionContext,
    private changed: (sites: FeedSite[]) => void,
    private storage: Vault = vault,
  ) {}

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  heartbeat() {
    return this.serialize(() => this.refresh("automatic")).catch(() => undefined);
  }

  /** Chrome keeps one request open so a change arrives in seconds. It stays outside the
   * queue, so it never delays the settings page, and only prompts an ordinary check. Any
   * failure, including a server without this endpoint, leaves the once-a-minute check. */
  async listen() {
    if (this.listening || detectBrowser() !== "chrome") return;
    this.listening = true;
    try {
      // Never spin if a change somehow stays pending. The next heartbeat starts over.
      for (let prompts = 0; prompts < 3; ) {
        const link = await this.storage.read();
        if (!link?.grants.length || (link.retryAt ?? 0) > this.ctx.now() || !(await awake())) return;
        const started = this.ctx.now();
        const { ready } = await post("wait", link.token, {}, 28_000);
        if (ready === true) {
          prompts++;
          await this.serialize(() => this.refresh("prompted"));
        } else if (ready === false && this.ctx.now() - started > 10_000) prompts = 0;
        else return;
      }
    } catch (error) {
      if (error instanceof Unlinked)
        await this.serialize(() => this.refresh("prompted")).catch(() => undefined);
    } finally {
      this.listening = false;
    }
  }

  // Serialize reset/erase with delivery so no in-flight pull can undo a reset.
  async reset<T extends { ok: boolean }>(reset: () => Promise<T>) {
    return this.serialize(async () => {
      const result = await reset();
      if (result.ok) await this.disconnect(true);
      return result;
    });
  }

  handle(request: AssistantRequest & { password?: string }): Promise<ActionResult<AssistantStatus>> {
    return this.serialize(async (): Promise<ActionResult<AssistantStatus>> => {
      const auth = { ...this.ctx, password: request.password };
      if (request.action !== "status" && request.action !== "wait") {
        const checked = await unlockSettings(auth);
        if (!checked.ok) return checked;
      }
      switch (request.action) {
        case "status":
          return { ok: true, data: view(await this.storage.read()) };
        case "pair": {
          const link = (await this.storage.read()) ?? { token: newToken(), grants: [] };
          const { code, expiresAt } = await post("pair", link.token, { browser: detectBrowser() });
          if (
            typeof code !== "string" ||
            !/^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/.test(code) ||
            typeof expiresAt !== "number" ||
            !Number.isSafeInteger(expiresAt) ||
            expiresAt <= this.ctx.now()
          )
            throw new Error(unavailable);
          const paired = { ...link, expiresAt, retryAt: undefined, failures: undefined };
          await this.storage.write(paired);
          return { ok: true, data: { ...view(paired), code } };
        }
        case "check":
          return { ok: true, data: await this.refresh("manual", auth) };
        case "wait":
          // The pairing page never supplies a password to an automatic check.
          return { ok: true, data: await this.refresh("waiting") };
        case "disconnect":
          return { ok: true, data: await this.disconnect() };
        case "revoke": {
          const link = await this.storage.read();
          if (!link?.grants.some((g) => g.id === request.grantId))
            return { ok: false, error: "This assistant is no longer connected." };
          const reply = await post("revoke", link.token, { grantId: request.grantId });
          if (reply.ok !== true) throw new Error(unavailable);
          link.grants = link.grants.filter((g) => g.id !== request.grantId);
          if (!link.grants.length && !link.expiresAt) {
            await this.storage.write();
            return { ok: true, data: view() };
          }
          await this.storage.write(link);
          // Revoking a grant never authorizes a different assistant's edits.
          return { ok: true, data: view(link) };
        }
        default:
          return { ok: false, error: "Unsupported assistant request." };
      }
    }).catch(() => ({ ok: false, error: unavailable }));
  }

  private async disconnect(reset = false): Promise<AssistantStatus> {
    const link = await this.storage.read();
    // Stop locally first, including when offline. Never retain a token to retry.
    if (link || reset) await this.storage.write();
    if (!link) return view();
    try {
      const reply = await post("disconnect", link.token);
      if (reply.ok !== true) throw new Error(unavailable);
      return view();
    } catch (error) {
      if (error instanceof Unlinked) return view();
      return { grants: [], offline: true };
    }
  }

  private async refresh(
    reason: "manual" | "automatic" | "waiting" | "prompted",
    context = this.ctx,
  ): Promise<AssistantStatus> {
    let link = await this.storage.read();
    if (!link || (reason === "waiting" && !link.expiresAt)) return view(link);
    const now = this.ctx.now();
    if (reason !== "manual" && (link.retryAt ?? 0) > now) return view(link);
    // The background may wake for unrelated tab events many times per minute.
    if (reason === "automatic" && (link.nextCheck ?? 0) > now) return view(link);
    try {
      // A final check after code expiry covers pairing just before the browser slept.
      const { grants, deliveries, expiresAt } = parsePull(await post("pull", link.token), now);
      if (!grants.length && !expiresAt) {
        await this.storage.write();
        return view();
      }

      const applied: FeedSite[] = [];
      const next: Installation = { token: link.token, grants, expiresAt, nextCheck: now + 45_000 };
      const receipts = [];
      let conflict = false;
      const access = await Promise.all(deliveries.map((item) => hasAccess(item.change.site)));
      for (const [index, item] of deliveries.entries()) {
        const status = access[index] ? await applyDelivery(context, item) : "permission";
        if (status === "applied") applied.push(item.change.site);
        if (status === "permission") next.permission = true;
        if (status === "password") next.password = true;
        if (status === "conflict") conflict = true;
        receipts.push({ requestId: item.requestId, revision: item.revision, status });
      }
      if (applied.length) this.changed(applied);
      await this.storage.write(next);
      link = next;
      await Promise.all(
        receipts.map(async (receipt) => {
          if ((await post("ack", next.token, receipt)).ok !== true) throw new Error(unavailable);
        }),
      );
      return { ...view(next), conflict, applied: applied.length };
    } catch (error) {
      if (error instanceof Unlinked || (!link.grants.length && (link.expiresAt ?? 0) <= now)) {
        await this.storage.write();
        return view();
      }
      // Persist throttling across background restarts. A manual check skips it.
      const failures = Math.min((link.failures ?? 0) + 1, 5);
      const retryAt = now + Math.min(15, 2 ** (failures - 1)) * 60_000;
      const failed = { ...link, failures, retryAt };
      await this.storage.write(failed);
      return view(failed);
    }
  }
}
