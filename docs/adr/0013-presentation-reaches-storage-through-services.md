# Presentation reaches storage only through business services

The backend's entrypoints reached storage directly: 53 HTTP handlers queried MongoDB, and most job handlers also used storage, queues and streams. The same business logic was written again in each place that needed it, often with its own access checks, and a handler could not be tested without mocking the database. We split the backend into three layers, and lint enforces the boundaries between them.

- **Presentation** covers every entrypoint: `api/`, `jobs/`, `periodic/`, `cli/`, the socket handlers and the root `*.ts` entrypoints. It turns its input (an HTTP request, a job payload, CLI arguments) into a call to a service and turns the result into its output.
- **Business** is `packages/<domain>/`. A service is a plain function, one use case per file, imported directly from that file. It takes plain arguments (including `currentUser`), takes and returns `models/` instances, and throws `core-kit` errors. It knows nothing about HTTP: it never imports express, `utils/http` or anything from `api/`. A service may call another domain's services.
- **Infrastructure** is `app/mongo`, `consts/redis`, `app/s3`, `app/storage`, `app/queues`, `app/streams`, `app/nocodb` and the database clients `core-kit/packages/clickhouse`, `core-kit/packages/redis` and `core-kit/packages/mysql`. Only `packages/` and `app/` import them.

The rule has no exceptions: a one-line read, planning a job and writing to a stream all go through a service. A rule with exceptions can't be checked by lint.

We considered a required repository layer under each service, and `dependency-cruiser` or `eslint-plugin-boundaries` for enforcement. A repository per service would double the files for no gain. A storage port such as `liveState` or `packages/registry/store.ts` is still added where a domain needs an in-memory version for tests. Plain ESLint `no-restricted-imports` covers the rule without adding a dependency.

## Consequences

- `backend/eslint.config.mjs` forbids the infrastructure modules in presentation and in `utils/`, `models/`, `consts/`, `enums/`, `types/` and `transformers/`, so shared helpers cannot become a way around the rule. It forbids express, `utils/http` and `api/*` in `packages/`.
- Each import that broke the rule when it was introduced has a `// eslint-disable-next-line no-restricted-imports -- layering debt #438` comment. `reportUnusedDisableDirectives: "error"` fails lint when a fixed import keeps its comment, so this debt can only shrink. The debt is removed one area per PR under epic #438. New code gets no such comments.
- Handlers keep the identity and role checks (`checkLogged`, `checkAdmin`, `checkEngineer`, `checkRoles`). Resource access ("can this user edit this Project") is checked in services, so every caller gets the same answer.
- Raw Mongo documents never leave `packages/`. Handlers convert only the request and the response (`toModel`, `toPlain`).
- Handler tests mock the service; service tests cover the storage behaviour.
- The role checks live in `utils/roles.ts` and `toModel`/`toModels` in `utils/models.ts`, so services can use them without importing `utils/http`, which re-exports them for handlers.
- The rule matches bare, relative (`./app/mongo`, `../app/mongo`) and subpath specifiers. It only misses dynamic `import()` and `require`, which reviewers and `piper-invariants-reviewer` catch.
