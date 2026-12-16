import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
describe("the Chrome Web Store copy", () => {
  it("may talk to the Mac app under the id its listing has", () => {
    const listed = read("docs/LISTING.md").match(/chromewebstore\.google\.com\/detail\/screenfry\/([a-p]{32})/)?.[1];
    const swift = read("safari/ScreenFry/ScreenFry/SettingsTransfer.swift");
    expect(listed).toBeTruthy();
    expect(swift.match(/storeExtensionID = "([a-p]{32})"/)?.[1]).toBe(listed);
    expect(swift).toMatch(/"allowed_origins": allowedOrigins/);
  });
});
