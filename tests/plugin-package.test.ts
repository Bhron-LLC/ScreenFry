import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { productionOrigin } from "../scripts/assistant-origin.mjs";
import { tools } from "../worker/src/tools";

const read = (file: string) =>
  JSON.parse(readFileSync(new URL("../plugin/openai/" + file, import.meta.url), "utf8"));

// Limits from developers.openai.com/plugins/deploy/submission, checked December 26, 2026.
describe("ChatGPT plugin package", () => {
  const plugin = read("plugin.json");
  const openai = plugin.extensions["com.openai"];

  it("points every address at the production server", () => {
    const server = read("mcp.json").mcpServers.screenfry;
    const { auth } = server.extensions["com.openai"];
    expect([server.url, auth.authorizationUrl, auth.tokenUrl, auth.registrationUrl]).toEqual(
      ["/mcp", "/authorize", "/token", "/register"].map((path) => productionOrigin + path),
    );
    expect(auth).toMatchObject({ type: "oauth", client: { mode: "dcr" } });
  });

  it("fits the listing limits", () => {
    const ui = openai.interface;
    expect(ui.displayName.length).toBeLessThanOrEqual(30);
    expect(ui.shortDescription.length).toBeLessThanOrEqual(30);
    expect(ui.longDescription.length).toBeLessThanOrEqual(4000);
    expect(ui.capabilities.every((c: string) => c.length <= 120)).toBe(true);
    expect(ui.defaultPrompt.length).toBeLessThanOrEqual(3);
    expect(ui.defaultPrompt.every((p: string) => p.length <= 128 && !p.includes("@"))).toBe(true);
    for (const key of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"])
      expect(ui[key]).toMatch(/^https:\/\/bhron\.org\/screenfry\//);
    for (const key of ["composerIcon", "logo"])
      expect(readFileSync(new URL("../plugin/openai/" + ui[key], import.meta.url)).length).toBeGreaterThan(0);
  });

  it("has five positive and three negative cases using real tools, and no credentials", () => {
    const { positive, negative } = openai.review.test_cases;
    expect(positive).toHaveLength(5);
    expect(negative).toHaveLength(3);
    const names = tools.map((t) => t.name);
    const used = positive.flatMap((c: { tools_triggered: string }) => c.tools_triggered.split(", "));
    expect(used.filter((name: string) => !names.includes(name))).toEqual([]);
    expect(names.filter((name) => !used.includes(name))).toEqual([]);
    expect(JSON.stringify(plugin)).not.toMatch(/test_credentials|reviewer_instructions|review.code/i);
  });
});
