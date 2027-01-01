# The Launch history has one owner

Agreed 2027-01-02 (#1158). Extends ADR 0025 and ADR 0013.

The live state of a Launch in Redis is reached only through `packages/launches/live-state`. Its history in Mongo (ADR 0025) was not: 19 files in four packages queried `launches`, `launchNodes` and `pipelineSnapshots`, so each had to know which fields an archive has, how a snapshot is referred to and how user data goes into an update. Unit tests replaced the driver's methods and checked the queries.

`packages/launches/history` now owns the three collections, and ESLint refuses them anywhere else in `packages/`.

- **`launchHistory` offers an operation per use** (`archive`, `list`, `errorGroups`, `unarchived`, …), named for what it does to a Launch. No Mongo filter, projection or update crosses it: a page is asked for with `LaunchesPage`, and who may see it with `LaunchVisibility`.
- **It checks no access and decides nothing about a Launch.** Access stays in `packages/access/launches`, and the rules of archiving, sweeping and keeping files stay in their services.
- **Two stores fit the port** (`store.ts`): `mongo-store.ts`, and `memory-store.ts` for unit tests (`tests/helpers/launch-history.ts`). One suite, `tests/helpers/launch-history-contract.ts`, runs on both: in memory with the unit tests, on Mongo with the integration tests.
- **`launchArtefacts` is not part of it.** Artefacts are listed on their own, for a whole Project.

We considered only moving the queries into shared helpers: the callers would still pass filters, and the tests would still check them.

## Consequences

- A change to how Launches are stored is made in one folder, and a new read of them needs an operation there.
- Unit tests check what is stored and answered. What only Mongo does (its indexes, the TTL of the snapshots) is tested by the integration suites.
