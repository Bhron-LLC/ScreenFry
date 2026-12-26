// Builds the ChatGPT plugin package: dist/screenfry-chatgpt-plugin.zip
//   npm run plugin
// tests/plugin-package.test.ts checks its contents. Never put reviewer credentials in it.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = resolve(root, "plugin/openai");
const out = resolve(root, "dist/screenfry-chatgpt-plugin.zip");
mkdirSync(resolve(root, "dist"), { recursive: true });
rmSync(out, { force: true });
execFileSync("zip", ["-q", "-r", "-X", out, "plugin.json", "mcp.json", "assets"], { cwd: source });
console.log("Built " + out);
const { review } = JSON.parse(readFileSync(resolve(source, "plugin.json"), "utf8")).extensions["com.openai"];
if (!review.demo_recording_url)
  console.warn("Still needed for review: add review.demo_recording_url to plugin/openai/plugin.json.");
