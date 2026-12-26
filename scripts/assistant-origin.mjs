// Empty in every ordinary build. Never accept a link, chat argument or runtime setting as a host.
export const assistantOrigin = process.env.SCREENFRY_MCP_ORIGIN || "";
if (
  assistantOrigin &&
  !/^https:\/\/screenfry-mcp\.[a-z0-9][a-z0-9-]*\.workers\.dev$/.test(assistantOrigin)
)
  throw new Error("Use the dedicated ScreenFry Worker HTTPS origin, without path or trailing slash.");
