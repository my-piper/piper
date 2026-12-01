# Piper owns its infrastructure code

The backend's infra helpers (env, logger, transform, errors, the Redis, ClickHouse, Kafka, socket.io, mailer and Sentry clients, the express app, the BullMQ wrapper, i18n) lived in `my-piper/core-kit`, a git submodule at `backend/core-kit`. Every clone, worktree and CI checkout had to initialize it, a change to it took a commit in two repos, local checkouts drifted from the pinned commit, and `git worktree remove` refuses worktrees with an initialized submodule. The code is small (about 1,800 lines) and Piper was its main user.

We copy it into this repo as plain source and stop using the submodule. The copy is commit `87d233e`, the one `main` pinned and the newest in core-kit, so nothing was left to port. Its history stays in the core-kit repo. The `mysql` and `telegram` packages, which Piper never imported, are not copied. The copied code is linted like the rest of the backend.

`billing` keeps its own core-kit submodule; the core-kit repo stays for it, and the two copies may diverge.

The folder `backend/core-kit/` is temporary, so imports (`core-kit/...`) did not change in the copy. It is then dissolved into Piper's layers, one mechanical move at a time behind characterization tests:

- infrastructure clients (`redis`, `clickhouse`, `io`, `mailer`, `stream`, `queue`, `sentry`, `server`) to `app/`, so ADR 0013's database clients become `app/clickhouse` and `app/redis`;
- helpers (`transform`, still re-exporting `class-transformer` and the `class-validator` decorators; `logger`, `env`, strings) to `utils/`, errors to `types/errors`, `i18n`, `locale` and `templates` as they are.

Behaviour changes are separate from the moves. After the move, the Redis clients (`app/redis`, socket.io's, BullMQ's) stop `SIGKILL`ing the process on connection errors: they reconnect, `/readyz` reports the outage, and `utils/shutdown.ts` closes them. They still connect at startup; making them lazy would have touched every caller for no gain.
