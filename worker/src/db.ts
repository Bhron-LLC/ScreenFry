// Only the D1 operations used by the Worker. The SQLite tests implement the same subset.
type Bind = string | number | null;
interface Statement {
  bind(...args: Bind[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Env {
  DB: {
    prepare(sql: string): Statement;
    batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
  };
  WRITES_ENABLED?: string;
  TEST_REDIRECT_URI?: string;
  /** The exact callbacks Google Connected Console shows for this app, separated by spaces. */
  GEMINI_REDIRECT_URIS?: string;
  /** Secret 12-digit hex code that links store reviewers to a simulated browser. Unset disables it. */
  REVIEW_CODE?: string;
  OPENAI_APPS_CHALLENGE?: string;
  GOOGLE_CONNECTED_APPS?: string;
}
/** Marks a store reviewer's simulated browser. Real ids are 64 hex digits. */
export const SIMULATED = "simulated-";
export function first<T>(env: Env, sql: string, ...args: Bind[]) {
  return env.DB.prepare(sql)
    .bind(...args)
    .first<T>();
}
export async function rows<T>(env: Env, sql: string, ...args: Bind[]) {
  return (
    await env.DB.prepare(sql)
      .bind(...args)
      .all<T>()
  ).results;
}
export async function run(env: Env, sql: string, ...args: Bind[]) {
  return (
    await env.DB.prepare(sql)
      .bind(...args)
      .run()
  ).meta.changes;
}
function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
export function random() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function hash(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}
export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

// CF overwrites CF-Connecting-IP. Rotate the bucket every minute and retain no raw IPs.
export async function rateLimit(request: Request, env: Env, bucket: string, max: number) {
  const minute = Math.floor(Date.now() / 60_000);
  const key = await hash(JSON.stringify([minute, bucket, request.headers.get("cf-connecting-ip")]));
  return !!(await first(
    env,
    `INSERT INTO attempts(id,minute,count) VALUES (?,?,1)
    ON CONFLICT(id) DO UPDATE SET count=count+1 WHERE count < ? RETURNING count`,
    key,
    minute,
    max,
  ));
}
