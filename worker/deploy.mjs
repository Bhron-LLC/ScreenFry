// This package owns exactly one Worker, its own bhron.org subdomain and a separate D1 database.
// Never infer a target from a parent directory, the website, or a command-line argument.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { productionOrigin } from "../scripts/assistant-origin.mjs";

process.chdir(import.meta.dirname);
const local = "wrangler.json",
  remote = "wrangler.remote.json";
const config = JSON.parse(readFileSync(local, "utf8"));
const name = "screenfry-mcp";
const db = config.d1_databases[0];
if (
  config.name !== name ||
  !config.workers_dev ||
  config.routes ||
  config.route ||
  config.d1_databases.length !== 1 ||
  db.database_name !== name ||
  db.binding !== "DB"
)
  throw Error("Expected an isolated screenfry-mcp Worker and database.");
const dry = process.argv.includes("--dry-run");
function cli(args, capture = false) {
  const result = spawnSync("npx", ["--yes", "wrangler@4.176.0", ...args], {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
  });
  if (result.status !== 0) throw Error("Wrangler failed. Check authentication and account access.");
  if (capture) return JSON.parse(result.stdout);
}
cli(["deploy", "--dry-run", "--config", local]);
if (!dry) {
  const list = () =>
    cli(["d1", "list", "--json", "--config", local], true).find((entry) => entry.name === name);
  let found = list();
  if (!found) {
    cli(["d1", "create", name, "--no-update-config", "--config", local]);
    found = list();
  }
  if (!found || !/^[a-f0-9-]{36}$/i.test(found.uuid))
    throw Error("Cannot locate the ScreenFry database.");
  db.database_id = found.uuid;
  // Cloudflare creates this address and its certificate. The workers.dev address keeps working.
  config.routes = [{ pattern: new URL(productionOrigin).hostname, custom_domain: true }];
  if (process.env.SCREENFRY_PAUSE_WRITES === "1") config.vars.WRITES_ENABLED = "false";
  writeFileSync(remote, JSON.stringify(config, null, 2) + "\n");
  cli(["d1", "migrations", "apply", "DB", "--remote", "--config", remote]);
  cli(["deploy", "--config", remote, "--keep-vars"]);
}
