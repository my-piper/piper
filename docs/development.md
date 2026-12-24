# Development

The [README](../README.md) has the quick start. This guide covers the rest:
the setup in detail, running the processes, tests, the admin CLI and a few
recipes. Project conventions and the issue workflow are in
[AGENTS.md](../AGENTS.md); the process model and launch flow are in
[ARCHITECTURE.md](../ARCHITECTURE.md).

## Prerequisites

- Docker Desktop with Docker Compose v2
- [nvm](https://github.com/nvm-sh/nvm): the Node major is pinned in
  [`.nvmrc`](../.nvmrc), and `make install` installs it
- GNU Make
- VS Code or another IDE

## Setup

```shell
git clone git@github.com:my-piper/piper.git && cd piper
make install
cp backend/.env.template backend/.env
```

`make install` enables the git hooks in `.githooks`, then installs the backend
and frontend dependencies.

### Local infrastructure

```shell
make up
```

It starts MongoDB, Redis, Kafka, ClickHouse, SeaweedFS, the Deno sandbox,
imgproxy and nginx from [`tools/compose/compose.yaml`](../tools/compose/compose.yaml)
in the foreground; keep it running. `make up-sso` adds a local Authentik for
single sign-on ([docs/sso.md](sso.md)). `make stop` stops the containers and
`make down` removes them.

Object storage is [SeaweedFS](https://github.com/seaweedfs/seaweedfs/blob/4.53/README.md),
with data persisted in the `seaweedfs-data` Docker volume. It creates the
`piper-media`, `assets`, `artefacts`, `outputs` and private `registry` buckets on
startup. The development S3 credentials in `tools/compose/seaweedfs/s3.json`
match `backend/.env.template`. The S3 API is bound to localhost; nginx serves
anonymous media reads under `/storage/`. Package code requires signed S3
requests and is served to Deno by the Package Registry, rather than through
public media URLs.

### Upgrading an existing `backend/.env`

`.env.template` gains variables over time; compare your `backend/.env` with it
after pulling. In particular:

- `S3_ENDPOINT_URL=http://127.0.0.1:8333`, `S3_DEFAULT_BUCKET_NAME=piper-media`
  and `S3_BASE_URL=http://localhost/storage`.
- `REGISTRY_BUCKET_NAME=registry`. If yours still says `piper-registry`, copy
  the uploaded package code across
  (`aws --endpoint-url http://127.0.0.1:8333 s3 sync s3://piper-registry s3://registry`)
  or upload the Package Archives again.
- `FAILED_BUCKET_NAME=failed` copies the files of failed Launches to their own
  bucket ([ADR 0036](adr/0036-files-of-failed-launches-are-kept-in-their-own-bucket.md)).
  `make up` creates the bucket. Without the variable nothing is copied.
- `PERIODIC_PORT` and `MCP_PORT`. Without `PERIODIC_PORT`, `periodic` tries
  to listen on port 80, which nginx holds, and `make dev` stops.

Restart the backend processes after changing their environment.

### Migrations

```shell
make mongo-migrate
make clickhouse-migrate
```

Both run through the admin CLI (`cli migrations <mongo|clickhouse> apply`);
`make mongo-migrate` also resyncs the Deploys' live copies in Redis. Create a
new migration with `make mongo-migrate-add` or `make clickhouse-migrate-add`;
both ask for its name.

Once after upgrading past #393, copy each Project's owner onto the Deploys
frozen from it (add `--dry-run` to only list them):

```shell
npm --prefix backend run cli -- deploys backfill-owners
```

**Before** upgrading past #1102, rewrite the Localized Texts (`en=…;ru=…`) of
older data to plain English: later versions show them raw. Back up MongoDB
first, the other languages are dropped. Without `--apply` it only reports, and
it is done when it reports "Would convert: nothing":

```shell
npm --prefix backend run cli -- localized-text migrate --apply
```

The status of a finished Launch is stored on its document when it ends and
read from there once its live state is gone; ClickHouse is no longer asked
(ADR 0025), so there is no status backfill any more.

### First user

```shell
npm --prefix backend run cli users add admin@piper.my admin123 admin
```

The role is `admin` or `editor`; an optional fourth argument sets the name.

## Running

### VS Code

Start the "-- all --" debug configuration: it runs server, worker, periodic,
sockets, cli and frontend together.

![VS Code debug configuration](../assets/vscode-debug.webp)

### Terminal

With `make up` running in one terminal:

```shell
make dev
```

It runs the backend processes (server, worker, periodic, sockets, registry,
mcp) and the frontend dev server in the foreground; Ctrl-C stops them all.
Open `http://localhost/`.

To run the processes one at a time, in separate terminals:

```shell
make run-backend    # all backend processes, with labeled logs
make run-server
make run-worker     # all workers; a subset: make run-worker WORKERS="process_rapid_nodes"
make run-periodic
make run-sockets
make run-registry   # Package Registry, serves package code to Deno
make run-mcp        # MCP server for AI agents
make run-oauth      # optional, only for OAuth sign-in
make run-frontend
```

Only one checkout at a time can serve `http://localhost/`, because the ports
are fixed; `make dev` takes them over from any other worktree.

To look at the frontend without the backend or an account, run
`npm run browser:serve` in `frontend/`: it serves the app against fixture data
on `http://127.0.0.1:4300` and prints the sign-in.

## Tests and checks

```shell
make test               # backend type check and unit tests, then the frontend suites
make test-integration   # backend integration tests (starts disposable containers)
make lint
make schemas            # after editing backend/schemas/*.json
```

How to write and focus tests:
[backend](../backend/tests/README.md),
[backend integration](../backend/tests/integration/README.md),
[frontend](../frontend/tests/README.md).

## Admin CLI

Run it from the repository root with `npm --prefix backend run cli -- <command>`
(or `npm run cli -- <command>` inside `backend/`). Add `--help` to any command
for its options.

| Command                                        | What it does                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------ |
| `users add <email> <password> <role> [name]`   | Adds a user (`admin` or `editor`)                                              |
| `env`                                          | Prints the global environment                                                  |
| `env set <name> <value>`                       | Sets a global environment variable                                             |
| `env remove <name>`                            | Removes a global environment variable                                          |
| `env migrate-user-environments [--dry-run]`    | One-off move away from User Environments                                       |
| `packages import <url>`                        | Publishes a node package from a YAML URL                                       |
| `packages check-updates <id>`                  | Checks one package for a newer version                                         |
| `packages plan-check-updates`                  | Queues an update check for all packages                                        |
| `packages plan-update`                         | Queues updating the packages that have one                                     |
| `pipelines import <user> <url>`                | Imports a pipeline as a project of a user                                      |
| `pipelines registry-imports [--apply]`         | Reports (or rewrites) registry hosts saved in script overrides                 |
| `localized-text migrate [--apply] [--verbose]` | Reports (or rewrites to plain English) stored Localized Text                   |
| `deploys backfill-owners [--dry-run]`          | Copies each Project's owner onto its Deploys                                   |
| `deploys resync [--dry-run]`                   | Copies each stored Deploy's owner onto its live copy in Redis                  |
| `migrations <mongo\|clickhouse> apply`         | Applies pending migrations                                                     |
| `migrations <mongo\|clickhouse> add <name>`    | Creates a migration                                                            |
| `schemas compile`                              | Compiles the JSON Schemas (`make schemas` also builds the frontend validators) |
| `settings auth`                                | Changes the auth settings without the admin page                               |
| `debug server`                                 | Makes the running server write a heap snapshot                                 |

For example, to set a variable without echoing the CLI's logs:

```shell
npm --silent --prefix backend run cli env set OPENAI_API_KEY sk-...
```

## Recipes

### Remove launches with errors

In `mongosh`:

```js
db.launches.deleteMany({ errors: { $exists: true, $not: { $size: 0 } } });
```
