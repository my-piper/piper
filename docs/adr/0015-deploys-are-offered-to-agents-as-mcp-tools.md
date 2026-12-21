# Deploys are offered to AI agents as MCP tools

AI agents (Claude Code, Claude Desktop, Cursor and other MCP clients) should be able to run Piper pipelines and follow what they started. We add a Model Context Protocol server that offers each Deploy as a tool and adds a few tools to watch and control launches. It does not author pipelines: a Deploy is already the frozen, shareable form of a Pipeline (ADR 0008), so it is what an agent calls.

The server is its own entrypoint, `mcp.ts`, behind nginx at `/mcp`, built on the official `@modelcontextprotocol/sdk`. It speaks Streamable HTTP in stateless mode: no `Mcp-Session-Id`, every request is answered on its own, and the tool list is rebuilt on every `tools/list`. Clients authenticate with the user's API token, sent as `Authorization: Bearer <token>` or as the existing `api-token` header.

There are two server URLs:

- `/mcp` offers the caller's own Deploys, the ones `GET /api/me/deploys` lists.
- `/mcp/:prefix/:slug` (or `/mcp/:slug`) offers exactly one Deploy. Anyone logged in may launch a Deploy by its link, so this URL is how a Deploy is shared with someone else's agent.

A tool call launches the Deploy and waits for the launch to finish, sending progress notifications while it runs. If it doesn't finish within a timeout, or too many calls are already waiting in the process, the call answers `{ launchId, status: "running" }` and the agent picks the result up later with `get_launch`. A dropped connection is not a cancellation: the launch keeps running, and an agent that wants it stopped calls `interrupt_launch`. Launch control tools (`list_launches`, `get_launch`, `interrupt_launch`, `get_launch_logs`) see every launch the caller may see on `/mcp`. On a per-Deploy URL they see only the caller's own launches of that Deploy.

We considered:

- **A local stdio server** (an npm package wrapping the REST API). The backend stays unchanged and progress could come from polling the REST API, but every user has to install and update a local process, and a shared Deploy would need that package instead of a URL.
- **Stateful sessions.** They would allow `listChanged` pushes and `notifications/cancelled`, but they need sticky routing or a session store in Redis across replicas. Rebuilding the tool list per request and an explicit `interrupt_launch` tool give us what we need without them.
- **OAuth 2.1 first**, as the MCP authorization spec describes. claude.ai connectors require it, but it makes Piper an authorization server. The token header covers the IDE and desktop clients now. OAuth can be added later in front of the same tools.
- **Asynchronous calls only** (always return a launch id). This is simpler, but most Deploys finish in seconds, and agents handle one blocking call better than a polling loop.

## Consequences

- One more process to run: compose, nginx, the VS Code compound and the `piper-swarm` stack get an `mcp` service. Until `piper-swarm` deploys it, the MCP server doesn't run in production, and no feature flag is needed.
- Tools come from Deploys. The name is the Deploy's slug; a slug that matches another listed Deploy's or a launch tool's name becomes `<slug>__<first 8 hex characters of sha256("<prefix>/<slug>")>`, so names stay unique and stable. The title is the Project's, and the description comes from the pipeline. Agents choose tools by their description, so Deploy authors should describe their pipelines.
- Pipeline inputs map to a JSON Schema in one function. `image`, `audio`, `video` and `archive` inputs (and their arrays) take URLs; uploading files through MCP is left for later. Results come back as structured content in one envelope, `{ launchId, status, outputs? }`, which the output schema describes, so a call that is still running also matches it. Media come back as URLs. A failed launch is a tool result with `isError`, not a protocol error, so the agent can react to it.
- Waiting is one service, `waitForLaunch` in `packages/launches`, which polls the launch's live state. The Deploy Node can move to it later.
- The Deploy's run scope stays the concurrency guard for the workers (its Project's Scope since ADR 0034). The MCP process only caps how many calls wait at once (`MCP_MAX_BLOCKED`), the time a call waits (`MCP_CALL_TIMEOUT`) and the polling interval (`MCP_POLL_INTERVAL`).
- An API token can do everything its user can, as with the REST API. A leaked token in an agent's config gives full access to that account. Token scopes are not part of this decision.
- Launches started through MCP are named `MCP call (<user-agent>) from <ip>`. In stateless mode the client's `clientInfo` arrives only with `initialize`, so the name uses the user agent instead. `mcp.ts` serves `piper_mcp_*` Prometheus metrics on `/metrics`.
- Deleting and re-running launches are not offered as tools. Deleting has no use for an agent, and re-running means calling the Deploy tool again.
