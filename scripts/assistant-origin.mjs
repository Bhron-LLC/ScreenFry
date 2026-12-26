// The one server AI assistants use. Browsers keep their connection by this address, and OpenAI
// and Google verify it, so changing it disconnects everyone. Tests may name another ScreenFry
// Worker. Never accept a link, chat argument or runtime setting as a host.
export const productionOrigin = "https://screenfry-mcp.bhron.org";
export const assistantOrigin = process.env.SCREENFRY_MCP_ORIGIN || productionOrigin;
if (
  assistantOrigin !== productionOrigin &&
  !/^https:\/\/screenfry-mcp\.[a-z0-9][a-z0-9-]*\.workers\.dev$/.test(assistantOrigin)
)
  throw new Error("Use ScreenFry's own Worker HTTPS origin, without path or trailing slash.");
