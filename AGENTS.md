# AGENTS.md

## Project

Piper is a visual AI pipeline builder: users compose pipelines of nodes on a canvas (Angular frontend), run them in a playground, and deploy them as APIs. Pipelines and node packages are defined by an open YAML/JSON-schema spec, and node logic is JavaScript executed at runtime.

Sibling checkouts, when present next to this repo: `../piper-deno` is the sandbox runtime that executes node scripts. The node catalog is the `realistic-ai/piper/nodes` GitLab repo (`nodes/<package>/`, the `utils/node.js` helpers `next`, `repeat` and errors, and `make pack` for Package Archives); tools that read it take its checkout from `$PIPER_NODES_DIR`.

## Commands

Scripts live in the root `Makefile` (reads optional `config.env`) and in `backend/package.json` / `frontend/package.json`; read them there. This section only adds what they can't tell you.

Setup and environment:

- `make install` enables the git hooks in `.githooks` (`core.hooksPath`) and installs backend and frontend. The pre-commit hook checks staged `package.json`/lockfile pairs with `tools/check-lockfile.sh` (`npm ci --dry-run`), the install-script and the denied-dependency checks.
- Node: the major in `.nvmrc` is the single source (`backend/.nvmrc` and `frontend/.nvmrc` link to it, CI passes it to the Dockerfile; `make check-node-version` checks `engines` and the Dockerfile default).
- npm 11 runs dependency install scripts only when listed in `allowScripts` in that package's `package.json`, pinned to the locked version. After adding or upgrading a package with install scripts (native modules, esbuild), run `npm install-scripts ls` and `npm install-scripts approve <pkg>`. Pins are exact on purpose (supply-chain review on every bump); `make check-install-scripts` and CI fail while any pin is stale, because npm itself only warns and skips the script.
- Backend runs TypeScript directly via `tsx` (no build step), configured by `backend/.env` (template `.env.template`). Local infra (mongo, redis, kafka, clickhouse, deno, nginx, imgproxy) comes from `make up` (`tools/compose/compose.yaml`); the frontend dev server is reached through nginx at `http://localhost/`.
- After editing any `backend/schemas/*.json`, run `make schemas`.
- Lint covers backend and frontend application and test code; generated output is excluded.

Tests:

- Backend fast tests (`npm test`) need no Docker; integration tests (`npm run test:integration`) start disposable MongoDB/Redis containers, real BullMQ workers and Deno smoke tests, and need Docker Compose v2. Rules: `backend/tests/README.md` and `backend/tests/integration/README.md`.
- Frontend fast suites (`tests/unit`, `tests/components`) run in Vitest browser mode on Playwright's Chromium; the Playwright workflows (`tests/browser`) run against fixture HTTP/Socket.IO peers, not the full stack. Both need `npx playwright install chromium`. Running, focusing and rules: `frontend/tests/README.md`.
- `ng build` skips strict template type checks; CI runs them separately (`typecheck:templates`).
- Tests separate preparation, action and assertions with blank lines, keep model transformations real and use explicit factories for infrastructure mocks.

VS Code: the "-- all --" launch compound starts server, worker, periodic, sockets, cli and frontend together.

## Issue workflow

Each issue is developed in its own git worktree, so parallel sessions never touch each other's files (#287). One issue gets one worktree, one branch and one PR, always based on `main`.

- `make worktree ISSUE=<n> TYPE=<feat|fix|docs|chore> SLUG=<slug>` creates `.claude/worktrees/<n>-<slug>` on branch `<type>/<n>-<slug>` from `origin/main`. It installs Node from `.nvmrc`, runs `npm ci` in backend and frontend and copies the gitignored files listed in `.worktreeinclude` (`backend/.env`, …) from the main checkout. Work, test and commit inside that directory. `make worktree-setup` repeats the setup in an existing worktree.
- The main checkout only tracks `main`. A `PreToolUse` hook refuses edits there. Only a user can allow an edit there, by starting the session with `PIPER_ALLOW_MAIN=1`.
- When a session works through several issues (an epic), it runs `make worktree` for each issue and gives the subagent that directory. It does not use the Agent tool's `isolation: "worktree"`, which picks its own names.
- Shells start on the system Node: prefix commands with `. ~/.nvm/nvm.sh && nvm use`.
- Only one worktree at a time runs the app behind nginx at `http://localhost/`, because the ports are fixed: `make dev` takes them over from any other worktree. Tests run in parallel without conflicts; `npm run browser:serve` needs its own `PORT`. All worktrees share the `make up` infrastructure.
- `make worktree-prune` removes clean worktrees whose PR is merged, together with their local branches (`DRY=1` only lists them).

## Architecture

### Backend process model

Several separate entrypoints share one codebase: `server.ts`, `worker.ts`, `periodic.ts`, `sockets.ts`, `oauth.ts`, `metrics.ts`, `registry.ts`, `mcp.ts` (MCP server offering Deploys as tools to AI agents, ADR 0015; `api/mcp` on `packages/mcp`), `chrome.ts`, `cli.ts`. `npm run worker -- -w <ids>` runs a subset of workers (ids are the keys of the `Workers` map in `workers.ts`, each one a target of `devops/docker/Makefile`; `-h` adds the health probes and `/metrics`); the admin CLI (`npm run cli -- <cmd>`, `cli/`) manages users, environment, modules, migrations and schema compilation. Imports use `baseUrl: ./` (e.g. `app/mongo`, `models/launch`, `consts/redis`). Every long-running entrypoint serves `/livez` and `/readyz` and shuts down gracefully through `utils/shutdown.ts`; see `docs/health-checks.md` before adding a dependency or an entrypoint. What a Sentry event may carry is in `docs/error-reporting.md`.

- **API**: each file in `api/**` registers routes as a side effect on the shared express app (`app/api` → `app/server`); `server.ts` imports each `api/<area>/index.ts`. Handlers are wrapped with `handle(({ currentUser }) => async (req, res) => ...)` from `utils/http.ts`, which resolves auth (`user-token` / `api-token` headers) and maps `types/errors` error types to HTTP statuses. A route's return value is sent as the response; use the guards in the same file (`checkLogged`, `checkAdmin`, `checkEditor`, `checkRoles`) and `toModel`/`toModels`/`toPlain`.
- **Layering** (ADR 0013): presentation (`api/`, `jobs/`, `periodic/`, `cli/`, sockets, root entrypoints) never imports infrastructure (`app/mongo`, `consts/redis`, `app/s3`, `app/storage`, `app/queues`, `app/streams`, `app/nocodb`, `app/clickhouse`, `app/redis`). It calls a service in `packages/<domain>/`: a plain function per use case that takes plain arguments and `currentUser`, returns models, checks resource access and never imports express, `utils/http` or `api/`. ESLint enforces it, with no exceptions besides `worker.ts` and `workers.ts`, the composition root that binds queues to job handlers.
- **Lists** (ADR 0028): a list endpoint pages by a keyset `cursor`, newest first, takes an optional `limit` (1–100, its old size by default) and answers a bare array; the frontend always sends `limit` and treats a shorter page as the last.
- **Models**: classes in `models/` use `class-transformer` decorators (`@Expose`, `@Type`) via `utils/transform` (`toInstance`, `toPlain`, `mapTo`). Data crossing Redis, Mongo, queues and HTTP is always converted through these.
- **Storage**: MongoDB (`app/mongo.ts`) for durable entities (users, projects, node packages, deploys, …) and the Launch history: `launches`, and the `launchNodes` that `archive_launch` copies from the live state when a Launch ends (ADR 0025), with its pipeline stored once per content in `pipelineSnapshots` (ADR 0027). Redis holds the _live_ launch state — launch, node inputs/outputs/status/logs/jobs, locks, heartbeats. Only the Launch live-state module (`packages/launches/live-state`, `liveState`) reads or writes it: it owns the key layout, the expiry and the one rule for a finished Launch, and applies each transition in one MULTI; unit tests run it on its in-memory store (`tests/helpers/live-state.ts`). The history has one owner too: only `packages/launches/history` (`launchHistory`, ADR 0043) reads or writes `launches`, `launchNodes` and `pipelineSnapshots`, with an operation per use and no Mongo filters in its interface; unit tests run on its in-memory store (`tests/helpers/launch-history.ts`), and one contract suite checks both stores. To read a Launch that may be live or archived, use `readLaunch` (`packages/launches/reader.ts`), never a check of your own: the live state can expire between two reads. Other Redis keys are built in `consts/redis.ts`. A Project's Test Cases (`testCases`, `packages/tests`, ADR 0040) are saved inputs with Checks on the outputs; a Test Run (`testRuns`) launches them with `calledVia: "test"` and keeps the verdicts. Only the Test Run store (`packages/tests/run-store.ts`, on MongoDB in `mongo-run-store.ts`) reads or writes `testRuns`; unit tests run on its in-memory adapter (`memory-run-store.ts`), and one contract (`tests/helpers/test-run-store-contract.ts`) holds both adapters to the same rules. ClickHouse holds analytics (metrics, messages, errors, runs), fed from Kafka streams declared in `app/streams.ts`. S3-compatible storage (`app/s3.ts`, `app/storage.ts`) for assets and artefacts.
- **Queues**: all BullMQ queues are declared in `app/queues.ts` (wrapped by `app/queue` `JobsQueue`, with typed job models in `models/jobs`). Job modules in `jobs/` export their handler (and error handler) as plain functions with no import side effects; `workers.ts` maps worker ids to queues, lazy-loads the job module and binds `queue.process(handler, error)`. Adding a new queue means: declare it in `app/queues.ts`, export the handler from a module in `jobs/`, bind it in the `Workers` map in `workers.ts`.

### Pipeline execution flow

1. Launching a project (`api/projects/launch-project.ts` → `packages/launches/origins.ts`, which decides what a launch from the Playground, a Deploy or a Test Case runs → `run` in `packages/launches/launching.ts`) writes the launch to Redis and plans a `run_launch` job.
2. `jobs/run-launch.ts` enforces per-scope concurrency (`maxConcurrent`, Redis list per scope, heartbeats to drop dead launches), then `kick`s the launch.
3. Each node is planned via `packages/nodes/plan-node.ts` onto one of four queues by its `execution` type — `rapid`, `regular`, `deferred`, `protracted` — which differ in concurrency, rate limits and timeouts.
4. `packages/nodes/run-node.ts` (called by `jobs/process-node`) gathers inputs from upstream flows, locks the node, and runs the node's JavaScript `run` function remotely in a **Deno** sandbox service via HTTP (`packages/deno/execute.ts`, `DENO_URL`). Node environment/secrets come from `packages/environment/node-environment.ts`. Results produce outputs, logs, progress, artefacts, `RepeatNode`/`NextNode` decisions, and plan downstream nodes. A node with `source: deploy` has no script and skips Deno: `packages/nodes/deploy-node.ts` starts its Deploy as a Child Launch and passes on the child's outputs (ADR 0011).
5. Side effects are pushed to separate queues (set inputs/outputs/errors, save artefacts) and Kafka streams; progress is pushed to clients with `notify()` (socket.io rooms) from `app/io`.

### Node packages

A Node Package is published from a YAML (scripts inline or by CDN URL) or from a Package Archive: a zip uploaded to `api/node-packages/upload-archive.ts`, checked by `packages/node-packages/archive.ts` and written to a private S3 bucket per `<package>/<version>`. Its nodes store `script: registry:<package>@<version>/<path>`, which `packages/deno/execute.ts` resolves against `REGISTRY_URL` before calling Deno; `registry.ts` serves those files to Deno, and `piper-deno` must list the registry host in `ALLOW_IMPORT_HOSTS`. A published version never changes, so each upload needs a greater version (ADR 0003). Every way into the catalog (archive, YAML or URL import, the periodic update, the package editor) goes through one gate, `publish(source)` in `packages/node-packages/catalog`: schema, the `core` id, the greater version and Node ownership are checked there before anything is written. The registry's storage sits behind a port (`packages/registry/store.ts`): S3 in production, `MemoryRegistry` in unit tests (`tests/helpers/registry.ts`).

The built-in `core` package (`backend/builtin-packages/core/<version>/node.js`: `next`, `repeat`, errors, `createNested`, `httpClient`, `download`) ships in the image and is served by the registry without an upload; inline scripts import `"registry:core@<version>/node.js"`. Released versions are frozen by `tests/unit/registry/builtin-releases.test.ts`: change it in a new version folder (ADR 0010).

### Schemas

JSON Schemas in `backend/schemas/` (pipeline, node, node-package, project, flow, launch-request, user) are the source of truth for the pipeline spec. They are dereferenced into `compiled.json`, used for AJV validation on the backend (`app/ajv.ts`) and for editors on the frontend. The browser never compiles a schema: production's Content-Security-Policy forbids `'unsafe-eval'`, so the pipeline and Node validators are precompiled into `frontend/src/schemas/validators.js` (`frontend/scripts/compile-validators.mjs`, checked in CI). Never edit `compiled.json` or `validators.js` by hand — run `make schemas`.

### Frontend

Angular 22 app in `frontend/src`: feature components in `app/`, HTTP layer in `services/`, route data via `resolvers/`, models mirroring backend classes in `models/` (also `class-transformer`). Runtime config (captcha, auth features, URLs) is injected by the backend into `window.PRERENDER`. The app is English-only and served at `/`; old `/en/` and locale-prefixed links answer 301 to the path without the prefix (ADR 0028). Text in templates and code is plain English: there is no `@angular/localize`, and `npm run lint` rejects `$localize` and `i18n` attributes. Texts in data are plain English too and shown as typed; only the v1 import and the `localized-text migrate` command still read the old `en=…;de=…` form (`packages/localized-text`).

The UI is Taiga UI (#92). There are no NgModules: components, directives and pipes are standalone and import what their templates use, and `main.ts` bootstraps `AppComponent` with `bootstrapApplication` and `app/app.config.ts` (app-wide providers, the router over `app/app.routes.ts`). Shared pipes and directives live in `pipes/` and `directives/`; providers live in `providers/`. Global styles are in `src/styles/` (design tokens in `themes.scss`, the size scale in `sizes.scss`, Sass helpers and legacy names in `variables.scss`, breakpoints in `mixins.scss`, Piper-owned layout helpers in `layout.scss`). Before building UI, read `docs/design.md` (tokens, size scale, canvas specs, link to the design system) and `docs/taiga-ui-notes.md`. New and rewritten components follow the signals and OnPush rules in `docs/angular.md`.

To look at a page in a browser without the backend or an account, run `npm run browser:serve` in `frontend/`: it serves the app with the browser workflows' fixture API on `http://127.0.0.1:4300` and prints the sign-in.

### Deployment

`devops/docker/Dockerfile` builds a single image (CI in `.github/workflows/build.yml` pushes to GHCR on `main`). Production runs on Docker Swarm (separate `piper-swarm` repo).
