import { first, rows, run, type Env } from "./db.ts";

// Wakes Chrome through Google's push service so it need not keep asking for changes. The
// message is always empty: Google learns only that this browser should check in.
const encoder = new TextEncoder();
const curve = { name: "ECDSA", namedCurve: "P-256" };
function base64url(bytes: ArrayBuffer | Uint8Array) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** Only Chrome's own push service. This must never become a way to call other servers. */
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1024 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.origin === "https://fcm.googleapis.com" &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    /^\/(fcm\/send|wp)\/[\w:.~%-]+$/.test(url.pathname)
  );
}

type Key = { public_key: string; private_key: string };
const readKey = (env: Env) => first<Key>(env, "SELECT public_key,private_key FROM push_key");
async function key(env: Env): Promise<Key> {
  const saved = await readKey(env);
  if (saved) return saved;
  const pair = (await crypto.subtle.generateKey(curve, true, ["sign", "verify"])) as CryptoKeyPair;
  await run(
    env,
    "INSERT OR IGNORE INTO push_key(id,public_key,private_key) VALUES (1,?,?)",
    base64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer),
    JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)),
  );
  // Two first requests can race. Both use the key that was saved.
  return (await readKey(env))!;
}

/** What a Chrome installation needs to know to turn push on, or to notice that it stopped. */
export async function pushStatus(env: Env, id: string) {
  const row = await first<{ browser: string; push: string | null }>(
    env,
    "SELECT browser,push FROM installations WHERE id=?",
    id,
  );
  return row?.browser === "chrome"
    ? { push: row.push !== null, pushKey: (await key(env)).public_key }
    : {};
}

async function send(env: Env, endpoint: string) {
  const { public_key, private_key } = await key(env);
  const signer = await crypto.subtle.importKey("jwk", JSON.parse(private_key), curve, false, ["sign"]);
  const part = (value: object) => base64url(encoder.encode(JSON.stringify(value)));
  const unsigned =
    part({ typ: "JWT", alg: "ES256" }) +
    "." +
    part({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: "https://bhron.org/screenfry/",
    });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signer,
    encoder.encode(unsigned),
  );
  const { status } = await fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(3000),
    headers: {
      // Google keeps one wake-up for a day if Chrome is closed. A newer one replaces it.
      TTL: "86400",
      Topic: "changes",
      Urgency: "high",
      Authorization: `vapid t=${unsigned}.${base64url(signature)}, k=${public_key}`,
    },
  });
  // Gone, or made for another key. Chrome sees this at its next check and signs up again.
  if ([400, 403, 404, 410].includes(status))
    await run(env, "UPDATE installations SET push=NULL WHERE push=?", endpoint);
  return status >= 200 && status < 300;
}

/** Saves the address and tries it. Chrome relies on push only after one has arrived. */
export async function register(env: Env, id: string, endpoint: string) {
  await run(env, "UPDATE installations SET push=? WHERE id=? AND browser='chrome'", endpoint, id);
  return send(env, endpoint).catch(() => false);
}

/** Wakes every browser that still has to pick up this request. Never fails the request itself:
 * without a wake-up, the browser's own checks still deliver it. */
export async function wake(env: Env, requestId: string) {
  const targets = await rows<{ push: string }>(
    env,
    `SELECT i.push FROM requests r JOIN deliveries d USING(revision)
    JOIN installations i ON i.id=d.installation_id
    WHERE r.id=? AND d.status='pending' AND i.push IS NOT NULL`,
    requestId,
  );
  await Promise.allSettled(targets.map(({ push }) => send(env, push)));
}
