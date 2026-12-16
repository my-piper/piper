# No built-in AI assistant; agents reach Piper through MCP

The visual editor had an AI assistant: a chat per Project that sent the Pipeline, its Launch Request and the whole Node catalog to an OpenAI chat model and applied the `change_pipeline` tool calls it answered with (add, replace or remove a Node, add a Flow). Every question and answer was stored in Mongo, and nothing limited how many (#894). We removed it (#917).

AI agents now work with Piper through the MCP server (ADR 0015), where the user brings the agent and its model. A built-in chat tied Piper to one provider and one API key, and sent whole Pipelines to it. Its prompt and tool schema had to follow every change to the Node and Flow schemas, and it got little use. Its history replay had also stopped working without anyone noticing: the stored question lost the completions the next request replayed.

We considered:

- **Keeping it behind `ACTIVATE_ASSISTANT=no`.** That turns it off but keeps the code, the `openai` dependency and the schema drift.
- **Capping the stored chat** (the newest messages per Project, or an expiry like ADR 0024). That fixes #894 and nothing else.

## Consequences

- The routes `POST /api/projects/:_id/assist`, `GET /api/projects/:_id/assistant/chat` and `POST /api/projects/:_id/assistant/clear` are gone, along with the editor's bottom drawer and its toggle.
- The runtime config no longer has `assistant` (`window.PRERENDER.config.assistant`). The `ACTIVATE_ASSISTANT`, `LLM_API_KEY` and `LLM_MODEL` environment variables are no longer read, and the backend no longer depends on `openai`.
- Migration `000032_drop_chat_messages` drops the `chatMessages` collection. It has no down step, so the chats are gone once it runs (take a backup first if they may be needed). The earlier migrations that touch `chatMessages` (000018, 000028, 000029) stay as they are; on a new database 000032 drops what 000028 creates.
- MCP offers Deploys as tools and does not edit Pipelines (ADR 0015). Until it does, nothing in Piper changes a Pipeline on an agent's behalf; a user edits it in the editor or imports YAML.
