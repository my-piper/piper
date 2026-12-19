# Lists page by a keyset cursor with an optional limit

Agreed 2026-12-18 (#962, epic #968).

Piper's lists grew one at a time. Most page by a keyset `cursor` and answer a bare array, but each fixed its own page size, only `GET /api/launches` let the caller choose it, and a page learned it was the last one from an extra request that answered `[]`. A few lists don't page at all. Before bringing the rest in line we fixed one convention, so that every list and every page of the frontend works the same way.

A list endpoint pages like this:

- **Keyset `cursor`, newest first.** Each item carries a `cursor`, a ULID made when the item was created (a Deploy version uses its `_id`). `?cursor=<c>`, the `cursor` of the last item of a page, answers the items older than it. A malformed cursor is a 400.
- **Optional `limit`, an integer from 1 to 100**, else 400. Without it the endpoint answers its own default: the size it had before it took a `limit`, so existing callers see no change.
- **A bare array.** The response is the items and nothing else: no total, no `nextCursor`, no numbered pages.
- **A page shorter than `limit` is the last one.** The frontend always sends `limit`, so it knows the size it asked for, and stops offering further pages once a page comes back shorter. Only a list whose length is an exact multiple of `limit` costs one more request, which answers `[]`.
- **The collection has an index that serves the sort**, so a page reads `limit` items from the cursor on instead of sorting the whole accessible set.

Lists that already page by a keyset cursor: projects, launches, users, assets, artefacts, project comments and Deploy versions. `GET /api/projects` is the first to follow the whole convention (#962): `limit` with the default 20, the index `cursor_desc` on `projects` (migration `000037`; the access filter is an `$or` of the owner and the user's Teams, so no compound prefix would serve it), and a projects page that sends its `limit` and stops on a short page. `GET /api/launches` already took `limit`. `GET /api/users`, `GET /api/assets` and `GET /api/artefacts` follow it on the backend (#964): `limit` with their defaults 30, 30 and 20, and the indexes of migration `000038`, `cursor_desc` on each collection plus `creator_cursor` on `assets` and `launcher_cursor` on `launchArtefacts` for a user's own list. The other lists and the pages follow in #963–#967, with a shared frontend helper for the paging state (#963). The admins' `GET /api/projects/drafts` and `GET /api/batches` (#967) page by their date (`draftedAt`, `createdAt`) and `_id` like Deploy versions, with the `_id` of the last item as the cursor instead of a ULID: neither collection has a `cursor` field, a Draft's `_id` is its address and is kept when it is saved again, and the date with the `_id` is already a unique, creation-ordered key that needs no backfill (indexes of migration `000039`).

`GET /api/pipeline-messages` (#966) is the one list whose cursor is not a ULID: the ClickHouse table `pipeline_messages` has no ID and its `createdAt` counts whole seconds, which many messages share. It orders by `createdAt desc, launch, node, type, message`, and its `cursor` is opaque, base64url of the second of a message and how many messages of that second were already sent; the next page reads from that second down, on the table's sort key, and skips those. A message written into a second after a page reached it can shift that count, which the convention's "nothing repeated or skipped" does not cover for this list.

An endpoint that filters after reading can answer a page shorter than `limit` before the end: `GET /api/launches` with the status `running` or `stalled`, which reads at most 200 unfinished Launches for one page. Its page keeps treating only an empty one as the end. Such an endpoint says so in `docs/backend-http-contracts.md`.

An export is not a page: `GET /api/projects/export` reads every match of the list's filters and ignores a valid `cursor` or `limit` (an invalid one is still a 400, as the route validates the list's filter).

## Considered

- **Numbered pages with `offset` and a total.** Users could jump to a page and see how many there are. It would be a second convention beside the cursor that seven lists already use, and each request would also count the whole accessible set. Pages shift under concurrent inserts and deletes: a Project created while the user reads page 2 repeats a row on page 3, and a deleted one hides a row. No list in Piper is read by page number: they are scrolled, searched and filtered.
- **An envelope, `{ items, nextCursor }`.** The server would say outright whether a page follows, with no extra request on an exact multiple and no rule about short pages. It is the cleaner contract, but it changes the response shape of every list at once, for the frontend and for API callers that read the bare arrays today. The short-page rule gives the frontend the same answer without a breaking change.

## Consequences

- A caller that sends no `limit` can't tell a short page from a full one without knowing the endpoint's default. It keeps reading until an empty page, as before.
- A list has no total: a page can't show "N projects" or a page count. Counts that the UI needs are separate endpoints (`GET /api/projects/groups/counts`).
- Items are ordered by creation, not by last update. A list that needs another order needs its own cursor and index, and a new decision.
- An item created while a list is being paged shows up only when the list is read again from the start; nothing is repeated or skipped.
- Until its migration (`000037`, `000038`, `000039`) is applied, a list answers the same pages, sorted in memory as before.

## Addendum: aggregates answer an object (#994)

An endpoint that aggregates rather than lists, such as a Project's Error Groups (`GET /api/projects/:id/errors`) or the stats routes, is not a list in this sense: its rows have no creation order to page by, and its order (most frequent first) changes as Launches fail. It answers one object with the rows and the totals they are read against (`{ keepDays, failedLaunches, groups }`), capped at a fixed number of rows (100 Error Groups) instead of a `cursor` and `limit`. What lies behind one row is read from a list that does follow this convention: an Error Group's Launches come from `GET /api/launches` with its filters.
