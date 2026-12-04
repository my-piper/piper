# Piper – Visual AI Pipeline Builder ✨

**Design AI workflows visually, deploy them instantly ⚡**

Piper is an open-source builder for AI pipelines. Compose models and scripts
on a canvas, try them in a playground, and publish the result as an HTTP API
or as a tool for AI agents. Pipelines and nodes are plain YAML and JavaScript,
so everything you build stays readable, portable and versioned.

## Build pipelines on a canvas 🎨

Drag nodes onto the canvas, wire outputs to inputs and set defaults right on the
nodes. Each node is a small JavaScript `run` function: use one from the catalog
or write your own in the built-in editor.

![Pipeline canvas](./assets/canvas.webp)

- Inputs, nodes and outputs connected by typed flows
- Nodes from installed packages, or your own script inline
- Four execution types (rapid, regular, deferred, protracted) with their own
  concurrency, rate limits and timeouts
- A Deploy can be used as a node, so pipelines compose into bigger ones

## Run & test in the playground 🧪

Fill in the inputs and run. Every launch keeps its outputs, so the playground
doubles as a gallery of results. Batches run the same pipeline over many inputs.

![Playground with launch results](./assets/playground.webp)

- A form generated from the pipeline's inputs
- Outputs gallery with images, text, audio, video and archives
- Live progress and logs per node
- Batch execution, comments and a README per pipeline

## Deploy as an API 🚀

Freeze a pipeline into a Deploy and call it over HTTP with an API token. The API
tab shows ready-to-run requests for launching and checking a run.

![Deploy API](./assets/api.webp)

- One click from project to a frozen Deploy under your prefix
- Launch and poll endpoints with API tokens (many per user)
- Per-scope concurrency limits

## Use pipelines from AI agents 🤖

Every Deploy is also an [MCP](https://modelcontextprotocol.io) tool. Connect
Claude Code, Claude Desktop, Cursor or any other MCP client to one Deploy, or to
a single server that offers all of your Deploys.

![MCP connection settings](./assets/mcp.webp)

## Why Piper? 💡

- **Open specification.** Pipelines, nodes and node packages are described by
  JSON Schemas and stored as YAML you can read, diff and review.
- **JavaScript nodes.** Node logic is JavaScript that runs in a
  [Deno](https://deno.com) sandbox; edit it at runtime without redeploying.
- **Node packages.** Publish nodes as a YAML package or as a Package Archive
  (a zip with one folder per node). Every published version is immutable and is
  served from Piper's own package registry.
- **Composable.** A node can start another Deploy as a child launch and use its
  outputs.
- **Import and export.** Move pipelines and packages between instances as files
  or URLs.
- **Teams and access.** Share projects with a team; sign in with a password,
  OAuth or single sign-on (OIDC).

## Resources

- 📚 [Academy](https://huggingface.co/spaces/PiperMy/Academy): tutorials,
  starting with your first pipeline
- 👥 [Community forum](https://github.com/my-piper/piper/discussions)

## Self-hosting 🐳

Piper ships as one Docker image, `ghcr.io/my-piper/piper`, built from
[`devops/docker/Dockerfile`](devops/docker/Dockerfile) on every push to `main`.
The same image runs every process (API server, workers, sockets, registry, MCP
server, …). It needs MongoDB, Redis, Kafka, ClickHouse, S3-compatible storage
and the [piper-deno](https://github.com/my-piper/piper-deno) sandbox.

For a production layout, see the Docker Swarm
[configuration](https://github.com/my-piper/piper-swarm).

## Development 🛠️

You need Docker, [nvm](https://github.com/nvm-sh/nvm) and GNU Make.

```shell
git clone git@github.com:my-piper/piper.git && cd piper
make install                         # Node from .nvmrc, dependencies, git hooks
cp backend/.env.template backend/.env
make up                              # local infrastructure; keep it running
```

In a second terminal:

```shell
make mongo-migrate clickhouse-migrate
npm --prefix backend run cli users add admin@piper.my admin123 admin
make dev                             # backend processes and the frontend
```

Then open `http://localhost/` and sign in.

- [Development guide](docs/development.md): setup details, running processes one
  by one, tests, the admin CLI and troubleshooting
- [AGENTS.md](AGENTS.md): project conventions and the issue workflow
- [ARCHITECTURE.md](ARCHITECTURE.md): process model and launch flow
- [CODING_STANDARDS.md](CODING_STANDARDS.md)
