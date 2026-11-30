import type { CallContext } from "./tools";

// the longest user agent a launch comment repeats
const MAX_USER_AGENT = 120;

/**
 * What a Deploy tool call's launch is named after (ADR 0015): the client's
 * user agent, as stateless MCP sees no `clientInfo` with a call, and its IP.
 */
export function callComment({ userAgent, ip }: CallContext["caller"]) {
  const agent = (userAgent || "unknown").slice(0, MAX_USER_AGENT);
  return `MCP call (${agent}) from ${ip}`;
}
