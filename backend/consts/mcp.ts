import env from "core-kit/env";

// The MCP server (`mcp.ts`, ADR 0015).

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = parseInt(value ?? "");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// the port nginx reaches it on locally (tools/compose/nginx)
export const MCP_PORT = positiveInt(env["MCP_PORT"], 8087);
// How long a Deploy tool call waits for its launch, in ms, before it answers
// `{ launchId, status: "running" }`.
export const MCP_CALL_TIMEOUT = positiveInt(env["MCP_CALL_TIMEOUT"], 300_000);
// How often a waiting call looks at its launch, in ms.
export const MCP_POLL_INTERVAL = positiveInt(env["MCP_POLL_INTERVAL"], 1_000);
// How many calls one process lets wait at once; above it a call answers at
// once after launching.
export const MCP_MAX_BLOCKED = positiveInt(env["MCP_MAX_BLOCKED"], 100);
