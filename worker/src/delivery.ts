import type { BrowserKind } from "../../packages/shared-types/src/index.ts";
import type { Change } from "../../packages/shared-types/src/assistant.ts";
import { first, hash, json, random, rateLimit, rows, run, SIMULATED, type Env } from "./db.ts";
import { isPushEndpoint, pushStatus, register, wake } from "./push.ts";

export const retention = 30 * 86400_000;

/** One transaction resolves the targets, assigns the revision and replaces pending work.
 * A retry with the same operation ID cannot reinstate a superseded request. */
export async function enqueue(
  env: Env,
  grant: string,
  target: BrowserKind | "all" | "both",
  change: Change,
  operationId?: string,
) {
  const id = crypto.randomUUID();
  const key = operationId ? await hash(grant + "/" + operationId) : null;
  const now = Date.now();
  const until =
    change.kind === "block" && change.schedule && "endAt" in change.schedule
      ? Math.min(now + retention, change.schedule.endAt)
      : now + retention;
  const restriction = change.kind + "/" + change.site;
  const targets = `FROM grant_links l JOIN installations i ON i.id=l.installation_id
    JOIN grants g ON g.id=l.grant_id WHERE g.id=? AND g.expires_at>? AND (? IN ('all','both') OR i.browser=?)`;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO requests(id,grant_id,retry_key,created_at)
      SELECT ?,?,?,? WHERE (SELECT count(DISTINCT i.browser) ${targets}) >= ?
      ON CONFLICT(grant_id,retry_key) DO NOTHING`,
    ).bind(id, grant, key, now, grant, now, target, target, target === "both" ? 2 : 1),
    env.DB.prepare(
      `INSERT INTO deliveries(revision,browser,installation_id,restriction,payload,expires_at)
      SELECT (SELECT revision FROM requests WHERE id=?),i.browser,i.id,?,?,? ${targets}
      AND EXISTS (SELECT 1 FROM requests WHERE id=?)`,
    ).bind(id, restriction, JSON.stringify(change), until, grant, now, target, target, id),
    // A reviewer's simulated browser confirms at once. No real installation can match.
    env.DB.prepare(
      `UPDATE deliveries SET status='applied',acknowledged_at=?
      WHERE revision=(SELECT revision FROM requests WHERE id=?) AND installation_id LIKE ?`,
    ).bind(now, id, SIMULATED + "%"),
  ]);
  const saved = key
    ? await first<{ id: string }>(
        env,
        "SELECT id FROM requests WHERE grant_id=? AND retry_key=?",
        grant,
        key,
      )
    : { id };
  if (!saved) return null;
  await wake(env, saved.id);
  const receipt = await status(env, grant, saved.id);
  return receipt && { receipt, retry: saved.id !== id };
}

export async function status(env: Env, grant: string, id: string) {
  const results = await rows<{ browser: BrowserKind; status: string }>(
    env,
    `
    SELECT d.browser, CASE WHEN d.expires_at<=? THEN 'expired' ELSE d.status END status
    FROM requests r JOIN deliveries d USING(revision)
    WHERE r.grant_id=? AND r.id=? AND r.created_at>? ORDER BY d.browser`,
    Date.now(),
    grant,
    id,
    Date.now() - retention,
  );
  return results.length ? { requestId: id, results } : null;
}

/** Chrome usually confirms within seconds and Safari checks about every 30 seconds, so
 * a fresh request is usually confirmed while the assistant waits here. Older pending work (a closed browser) answers immediately.
 * Bounded below assistants' request timeouts and D1's queries-per-invocation limit. */
export async function settled(env: Env, grant: string, id: string) {
  let receipt = await status(env, grant, id);
  for (let i = 0; i < 20 && receipt?.results.some((r) => r.status === "pending"); i++) {
    if (env.WRITES_ENABLED !== "true") break;
    if (
      !i &&
      !(await first(
        env,
        "SELECT 1 FROM requests WHERE grant_id=? AND id=? AND created_at>?",
        grant,
        id,
        Date.now() - 150_000,
      ))
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    // A wake-up can get lost. Try once more while the assistant is still waiting.
    if (i === 5) await wake(env, id);
    receipt = await status(env, grant, id);
  }
  return receipt;
}

export async function linked(env: Env, grant: string) {
  return (
    await rows<{ browser: BrowserKind }>(
      env,
      `
    SELECT i.browser FROM grant_links l JOIN installations i ON i.id=l.installation_id
    JOIN grants g ON g.id=l.grant_id WHERE l.grant_id=? AND g.expires_at>? ORDER BY i.browser`,
      grant,
      Date.now(),
    )
  ).map((i) => i.browser);
}

async function pull(env: Env, id: string) {
  const now = Date.now();
  // A browser may poll between consent and the token exchange.
  const pairing = await first<{ until: number | null }>(
    env,
    `
    SELECT max(expires_at) AS until FROM (
      SELECT expires_at FROM pairing WHERE installation_id=?
      UNION ALL SELECT expires_at FROM oauth_flows WHERE first_id=? OR second_id=?
    ) WHERE expires_at>?`,
    id,
    id,
    id,
    now,
  );
  // Read links after the challenge so a token exchange between reads can
  // never look like a disconnected browser.
  const grants = await rows(
    env,
    `SELECT g.id, g.assistant FROM grant_links l JOIN grants g
    ON l.grant_id=g.id WHERE l.installation_id=? AND g.expires_at>? ORDER BY g.assistant`,
    id,
    now,
  );
  const pending =
    env.WRITES_ENABLED === "true" && grants.length
      ? await rows<{ requestId: string; revision: number; createdAt: number; payload: string }>(
          env,
          `
      SELECT r.id requestId,d.revision,r.created_at createdAt,d.payload
      FROM deliveries d JOIN requests r USING(revision)
      JOIN grant_links l ON l.grant_id=r.grant_id AND l.installation_id=d.installation_id
      JOIN grants g ON g.id=l.grant_id
      WHERE d.installation_id=? AND d.expires_at>? AND g.expires_at>? ORDER BY d.revision`,
          id,
          now,
          now,
        )
      : [];
  return json({
    grants,
    pairingExpiresAt: pairing?.until ?? null,
    ...(await pushStatus(env, id)),
    changes: pending.map(({ payload, ...rest }) => ({ ...rest, change: JSON.parse(payload) })),
  });
}

/** The fallback for a Chrome that push has not reached yet.
 * Hold a browser's request open until it has something to pull. This says only that there
 * is news: pull stays the one place that hands out changes. Under Chrome's 30-second limit
 * for a background fetch, and one small read per poll. */
async function wait(env: Env, id: string) {
  for (let i = 0; i < 12; i++) {
    const now = Date.now();
    const news = await first<{ linked: number; pending: number }>(
      env,
      `SELECT EXISTS (SELECT 1 FROM grant_links l JOIN grants g ON g.id=l.grant_id
        WHERE l.installation_id=? AND g.expires_at>?) linked,
      EXISTS (SELECT 1 FROM deliveries d JOIN requests r USING(revision)
        JOIN grant_links l ON l.grant_id=r.grant_id AND l.installation_id=d.installation_id
        JOIN grants g ON g.id=l.grant_id
        WHERE d.installation_id=? AND d.status='pending' AND d.expires_at>? AND g.expires_at>?) pending`,
      id,
      now,
      id,
      now,
      now,
    );
    // Changes that need a password or permission are not news. They wait for the user.
    if (!news?.linked || (news.pending && env.WRITES_ENABLED === "true")) return json({ ready: true });
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return json({ ready: false });
}

export async function browser(request: Request, env: Env, action: string) {
  if (request.method !== "POST") return json({ error: "method" }, 405);
  const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("authorization") ?? "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const id = await hash(token[1]);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return json({ error: "expected_json" }, 415);
  const args = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const invalid = () => json({ error: "invalid_request" }, 400);
  if (!args || typeof args !== "object" || Array.isArray(args)) return invalid();
  const keys = Object.keys(args).length;
  if (action === "pair") {
    if (keys !== 1 || (args.browser !== "chrome" && args.browser !== "safari")) return invalid();
    if (!(await rateLimit(request, env, "pair", 10))) return json({ error: "slow_down" }, 429);
    const code = random().slice(0, 12).toUpperCase();
    const expiresAt = Date.now() + 300_000;
    const result = await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO installations(id,browser) VALUES (?,?)").bind(
        id,
        args.browser,
      ),
      env.DB.prepare(
        `INSERT INTO pairing(code_hash,installation_id,expires_at)
        SELECT ?,id,? FROM installations WHERE id=? AND browser=?
        ON CONFLICT(installation_id) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at`,
      ).bind(await hash(code), expiresAt, id, args.browser),
    ]);
    return result[1].meta.changes
      ? json({ code: code.match(/.{4}/g)!.join("-"), expiresAt })
      : invalid();
  }
  if (action === "disconnect" && !keys) {
    await run(env, "DELETE FROM installations WHERE id=?", id);
    return json({ ok: true });
  }
  if (!(await first(env, "SELECT 1 FROM installations WHERE id=?", id)))
    return json({ error: "unauthorized" }, 401);
  if (action === "pull" && !keys) return pull(env, id);
  if (action === "wait" && !keys) return wait(env, id);
  if (action === "push" && keys === 1 && isPushEndpoint(args.endpoint)) {
    if (!(await rateLimit(request, env, "push", 60))) return json({ error: "slow_down" }, 429);
    return json({ ok: true, sent: await register(env, id, args.endpoint) });
  }
  if (action === "revoke" && keys === 1 && typeof args.grantId === "string") {
    await run(env, "DELETE FROM grant_links WHERE installation_id=? AND grant_id=?", id, args.grantId);
    return json({ ok: true });
  }
  if (
    action === "ack" &&
    keys === 3 &&
    typeof args.requestId === "string" &&
    typeof args.revision === "number" &&
    Number.isSafeInteger(args.revision) &&
    typeof args.status === "string" &&
    ["applied", "conflict", "expired", "password", "permission"].includes(args.status)
  ) {
    // A late ack cannot touch a newer revision. Terminal statuses clear installation_id.
    await run(
      env,
      `UPDATE deliveries SET status=?,acknowledged_at=? WHERE installation_id=? AND revision=?
      AND revision=(SELECT revision FROM requests WHERE id=?) AND expires_at>? AND status<>?`,
      args.status,
      Date.now(),
      id,
      args.revision,
      args.requestId,
      Date.now(),
      args.status,
    );
    return json({ ok: true });
  }
  return invalid();
}

export async function cleanupDelivery(env: Env, now: number) {
  await run(env, "UPDATE deliveries SET status='expired' WHERE expires_at<=?", now);
  await run(env, "DELETE FROM requests WHERE created_at<=?", now - retention);
  await run(env, "DELETE FROM attempts WHERE minute<?", Math.floor(now / 60_000));
  await run(
    env,
    `DELETE FROM installations WHERE NOT EXISTS
    (SELECT 1 FROM grant_links WHERE installation_id=installations.id) AND NOT EXISTS
    (SELECT 1 FROM pairing WHERE installation_id=installations.id) AND NOT EXISTS
    (SELECT 1 FROM oauth_flows WHERE first_id=installations.id OR second_id=installations.id)`,
  );
}
