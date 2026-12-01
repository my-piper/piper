# Piper owns its infrastructure code

The backend's infra helpers (env, logger, transform, errors, the Redis, ClickHouse, Kafka, socket.io, mailer and Sentry clients, the express app, the BullMQ wrapper, i18n) lived in `my-piper/core-kit`, a git submodule at `backend/core-kit`. Every clone, worktree and CI checkout had to initialize it, a change to it took a commit in two repos, local checkouts drifted from the pinned commit, and `git worktree remove` refuses worktrees with an initialized submodule. The code is small (about 1,800 lines) and Piper was its main user.

We copy it into this repo as plain source and stop using the submodule. The copy is commit `87d233e`, the one `main` pinned; later core-kit commits (DelayedError, error stack traces, queue job defaults) are ported on their own because they change behaviour. Its history stays in the core-kit repo. The `mysql` and `telegram` packages, which Piper never imported, are not copied. The copied code is linted like the rest of the backend.

`billing` keeps its own core-kit submodule; the core-kit repo stays for it, and the two copies may diverge.

The folder `backend/core-kit/` is temporary, so imports (`core-kit/...`) did not change in the copy. It is then dissolved into Piper's layers, one mechanical move at a time behind characterization tests:

- infrastructure clients (`redis`, `clickhouse`, `io`, `mailer`, `stream`, `queue`, `sentry`, `server`) to `app/`, so ADR 0013's infrastructure list becomes `app/*` and `consts/redis`;
- helpers (`transform`, still re-exporting `class-transformer` and the `class-validator` decorators; `logger`, `env`, strings) to `utils/`, errors to `types/errors`, `i18n`, `locale` and `templates` as they are.

Behaviour changes are separate from the moves: Redis and socket.io connecting on import and `SIGKILL`ing the process on connection errors is replaced by lazy connections reported through `/readyz` and `utils/shutdown.ts` after the move.
