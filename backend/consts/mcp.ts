import env from "core-kit/env";

// The MCP server (`mcp.ts`, ADR 0015).

// the setting as a whole number of at least `min`; anything else, unset
// included, takes the fallback
function intSetting(
  value: string | undefined,
  fallback: number,
  min = 1
): number {
  const text = value?.trim() ?? "";
  const parsed = Number(text);
  return text !== "" && Number.isInteger(parsed) && parsed >= min
    ? parsed
    : fallback;
}

// the port nginx reaches it on locally (tools/compose/nginx)
export const MCP_PORT = intSetting(env["MCP_PORT"], 8087);
// How long a Deploy tool call waits for its launch, in ms, before it answers
// `{ launchId, status: "running" }`.
export const MCP_CALL_TIMEOUT = intSetting(env["MCP_CALL_TIMEOUT"], 300_000);
// How often a waiting call looks at its launch, in ms.
export const MCP_POLL_INTERVAL = intSetting(env["MCP_POLL_INTERVAL"], 1_000);
// How many calls one process lets wait at once; above it a call answers at
// once after launching. 0: no call waits.
export const MCP_MAX_BLOCKED = intSetting(env["MCP_MAX_BLOCKED"], 100, 0);
