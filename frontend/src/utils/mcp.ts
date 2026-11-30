/**
 * How an MCP client connects to Piper's MCP server (ADR 0015,
 * `docs/backend-http-contracts.md`, "MCP server"): `/mcp` serves all of the
 * user's own Deploys, `/mcp/:prefix/:slug` (or `/mcp/:slug`) exactly one.
 */

/** Stands in for the API token until the user generates one. */
export const MCP_TOKEN_PLACEHOLDER = "<token>";

/** The server name of `/mcp`, which serves all of the user's own Deploys. */
export const MCP_ALL_DEPLOYS_NAME = "piper";

/** The MCP endpoint: one Deploy when `slug` is given, else all own Deploys. */
export function mcpUrl(
  base: string,
  deploy?: { prefix?: string | null; slug: string },
): string {
  const root = `${base.replace(/\/+$/, "")}/mcp`;
  if (!deploy) {
    return root;
  }
  return deploy.prefix
    ? `${root}/${deploy.prefix}/${deploy.slug}`
    : `${root}/${deploy.slug}`;
}

/**
 * A client-side server name from a Deploy slug: lower case, with anything but
 * letters, digits, `-` and `_` turned into `-`, which every client accepts.
 */
export function mcpServerName(slug: string): string {
  const name = slug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return name || MCP_ALL_DEPLOYS_NAME;
}

/** `claude mcp add` for Claude Code. */
export function claudeCodeCommand(
  name: string,
  url: string,
  token: string,
): string {
  return `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${token}"`;
}

/** The `mcpServers` config that Claude Desktop and Cursor read. */
export function mcpJsonConfig(
  name: string,
  url: string,
  token: string,
): string {
  const config = {
    mcpServers: {
      [name]: {
        type: "http",
        url,
        headers: { Authorization: `Bearer ${token}` },
      },
    },
  };
  return JSON.stringify(config, null, 2);
}
