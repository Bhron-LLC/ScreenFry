// Guards build invariants that break the extension silently if violated.
import { readFileSync, existsSync, readdirSync } from "node:fs";

import { assistantOrigin } from "./assistant-origin.mjs";

const dist = new URL("../dist/chrome/", import.meta.url);
const read = (path) => readFileSync(new URL(path, dist), "utf8");
const errors = [];

if (!/^\{"build":"[0-9a-f]{16}"\}\n$/.test(read("build.json")))
  errors.push("build.json must hold the build fingerprint (scripts/stamp-build.mjs)");

const manifest = JSON.parse(read("manifest.json"));
if (
  /declarativeNetRequest\.(?:RuleActionType|ResourceType)\./.test(
    read(manifest.background.service_worker),
  )
)
  errors.push("network rules must use portable schema strings, not Chrome runtime enums");
if (!manifest.permissions.includes("declarativeNetRequestWithHostAccess"))
  errors.push("redirect rules require declarativeNetRequestWithHostAccess in Safari");
for (const [purpose, icons] of Object.entries({
  extension: manifest.icons,
  toolbar: manifest.action.default_icon,
})) {
  if (!icons?.["16"] || !icons?.["32"])
    errors.push(`missing ${purpose} icon declarations`);
  for (const [size, path] of Object.entries(icons ?? {})) {
    const file = new URL(path, dist);
    if (!existsSync(file)) {
      errors.push(`missing ${purpose} icon ${path}`);
      continue;
    }
    const png = readFileSync(file);
    if (
      png.length < 24 ||
      png.subarray(1, 4).toString() !== "PNG" ||
      png.readUInt32BE(16) !== Number(size) ||
      png.readUInt32BE(20) !== Number(size)
    )
      errors.push(`incorrect PNG dimensions for ${path}`);
  }
}
for (const file of [
  manifest.background.service_worker,
  ...manifest.content_scripts.flatMap((entry) => entry.js),
  manifest.action.default_popup,
  "blocked.html",
  "onboarding.html",
  "dashboard.html",
  "THIRD_PARTY_NOTICES.txt",
  "LICENSE.txt",
]) {
  if (!existsSync(new URL(file, dist))) errors.push(`missing ${file}`);
}
const content = read("assets/content.js");
if (
  /^\s*import[\s{*]|\bimport\s*\(/m.test(content) ||
  /^export\s/m.test(content)
)
  errors.push("content.js must be a classic script without import/export");
// Only the shared background can read packaged build metadata. A pilot can also
// POST to its single compile-time origin. Check chunks too, not just entry points.
const ownManifestRead = /\bfetch\(\s*chrome\.runtime\.getURL\(\s*["'`](?:manifest|build)\.json["'`]\s*\)/g;
const network = /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/;
// Bundling can inline a dependency into the background. Check the source owner too.
for (const root of ["apps/extension/src", "packages"]) {
  const dir = new URL("../" + root + "/", import.meta.url);
  for (const file of readdirSync(dir, { recursive: true }).filter(f => /\.[cm]?[jt]sx?$/.test(f))) {
    const path = root + "/" + file;
    let source = readFileSync(new URL(file, dir), "utf8");
    if (path === "apps/extension/src/background/index.ts") source = source.replace(ownManifestRead, "");
    if (path === "apps/extension/src/background/assistant.ts")
      source = source.replace(/fetch\(\s*__ASSISTANT_ORIGIN__\s*\+\s*"\/v1\/browser\/"\s*\+\s*action,/, "");
    if (network.test(source)) errors.push("Unexpected network access in " + path);
  }
}
let remoteCalls = 0;
for (const file of readdirSync(new URL("assets/", dist)).filter(f => f.endsWith(".js"))) {
  const path = "assets/" + file;
  let source = read(path);
  if (path === manifest.background.service_worker) {
    source = source.replace(ownManifestRead, "");
    if (assistantOrigin) {
      source = source.replace(/\bfetch\((["'`])([^"'`]+)\1\+[\w$]+,\{method:(["'`])POST\3,credentials:(["'`])omit\4,redirect:(["'`])error\5/g,
        (call, _quote, url) => {
          if (url !== assistantOrigin + "/v1/browser/") return call;
          remoteCalls++;
          return "";
        });
    }
  }
  if (network.test(source)) errors.push("Unexpected network access in " + path);
}
if (remoteCalls !== Number(Boolean(assistantOrigin)))
  errors.push("Unexpected number of assistant network calls");
if (errors.length) {
  console.error(`Build verification failed:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log("Build verification passed.");
