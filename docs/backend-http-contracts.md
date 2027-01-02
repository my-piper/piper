# Backend HTTP contracts

These behaviors are exercised by `backend/tests/unit/http` using the production
Express middleware, selected route modules, JWT verification, API Token hashes,
model transformations, validators, and launch logic. Storage,
queues, Deno, and reporting use explicit test doubles.

## Authentication

- `user-token` is verified as a JWT. Its user ID is used to load the current user,
  and roles from MongoDB. Token-supplied roles do not grant access.
  A token without an expiry, or past it, returns 401 `Wrong user token`.
- `api-token` is an API Token, `pip_<id>_<secret>` (ADR 0018). It is looked up
  in `apiTokens` by `<id>`, its SHA-256 must match the stored hash, it must not
  have expired, and its user must exist. Revoking it deletes the record. Using
  it sets `lastUsedAt` at most once an hour, without waiting for the write.
  Malformed, unknown, revoked or expired tokens return 401.
- Removed users cannot authenticate even if their JWT or API Token remains.
- When both headers are present, the user token is validated first. An invalid
  user token rejects the request; two valid headers select the API token's user.
- A protected handler called without a user returns 401 with the text body
  `You aren't logged` (`UnauthorizedError`, #476). Invalid user/API tokens
  return 401 with `Wrong user token` / `Wrong API token` respectively. The
  frontend treats every 401 as a lost session: it signs out and opens
  `/login?returnUrl=…`.

## Socket.io

These are exercised by `backend/tests/unit/sockets`.

- The handshake must carry `auth: { token }` (a user token) or
  `auth: { apiToken }`, checked like the `user-token` / `api-token` headers.
  Without a valid one the connection is refused with `unauthorized`.
- `join_room` joins only the caller's own `user:<id>` room, a `launch:<id>`
  room of a launch visible to them (as below), or `packages` for admins.
  Room names are built in `backend/consts/rooms.ts`. When the client passes
  an acknowledgement callback, every join is answered with `{ ok: true }` or
  `{ error: "invalid" | "forbidden" | "failed" }`
  (`backend/packages/sockets/join-room.ts`); `failed` is a passing error the
  client asks again after. Without a callback a refused join gets no answer.
  The frontend loads its launch state again once a join is answered (or it
  gave up), since events sent before the join are lost.
- Access is checked at the handshake and at each join, not again while a
  socket stays in a room.

## Project and launch permissions

| Endpoint                                                     | Current requirement                                                                                                                                   | Successful status |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `GET /api/projects`                                          | Logged in; own and Team projects; optional `limit` 1–100 (default 20); Archived Projects only with `archived=true`                                    | 200/400           |
| `GET /api/projects/:_id`                                     | Project access (owner, Team member, admin)                                                                                                            | 200               |
| `GET /api/projects/export`                                   | Logged in; the list's filters (no paging), own and Team projects; zip of `<title>.yaml`, no Environment                                               | 200               |
| `GET /api/projects/:_id/export`                              | Project access; `<title>.yaml` attachment: Pipeline YAML, `------`, Launch request JSON; no Environment                                               | 200               |
| `POST /api/projects`                                         | Logged-in user; title not taken (409)                                                                                                                 | 200               |
| `POST /api/projects/:_id/clone`                              | Project access; title not taken (409); Team with the caller (400)                                                                                     | 200               |
| `PATCH /api/projects/:_id/patch/:revision`                   | Project access; revision unchanged                                                                                                                    | 200               |
| `POST /api/projects/:_id/settings`                           | Project access; owner or admin for `team`                                                                                                             | 200               |
| `POST /api/projects/:_id/scope`                              | Who may deploy the Project; admin only while locked (403); invalid Scope (400); another Project's scope id (409, not for admins); answers `{ scope }` | 200/400/409       |
| `DELETE /api/projects/:_id`                                  | Project owner or admin; admin only while locked (403); archived with Deploys left (409)                                                               | 204/409           |
| `PUT /api/projects/:_id/lock`                                | Project access; admin (403); answers the lock                                                                                                         | 200               |
| `DELETE /api/projects/:_id/lock`                             | Project access; admin (403)                                                                                                                           | 204               |
| `GET /api/projects/:_id/archive`                             | Who may deploy the Project; admin only while locked (403); answers `{ deploys }`, how many Deploys archiving switches off                             | 200               |
| `PUT /api/projects/:_id/archive`                             | Who may deploy the Project; admin only while locked (403); answers the archive                                                                        | 200               |
| `DELETE /api/projects/:_id/archive`                          | Who may deploy the Project; admin only while locked (403)                                                                                             | 204               |
| `GET /api/projects/:_id/errors`                              | Project access; `period` at most the Launch retention (400); one object, not a page                                                                   | 200/400           |
| `GET /api/projects/:_id/suggestions`                         | Project access; one object, not a page                                                                                                                | 200               |
| `POST /api/projects/:_id/launch`                             | Project access                                                                                                                                        | 200               |
| `POST /api/projects/:_id/deploy`                             | Project access; locked: admin only (403); new address: none or own prefix (admin: any; else 400), held by the Project: any; other Project (409); has Test Cases (400)       | 204               |
| `GET /api/projects/:project/deploys`                         | Project access                                                                                                                                        | 200               |
| `POST /api/projects/:project/deploys/:deploy/current`        | Project access; locked: admin only (403)                                                                                                              | 204               |
| `DELETE /api/projects/:project/deploys/:deploy`              | Project access, also while locked; the current version (409)                                                                                          | 204               |
| `GET /api/projects/:project/deploys/:deploy/sockets`         | Project access                                                                                                                                        | 200               |
| `GET /api/projects/drafts`                                   | Admin (400); optional `limit` 1–100 (default 20)                                                                                                      | 200/400           |
| `GET /api/projects/:project/drafts`                          | Project access                                                                                                                                        | 200               |
| `POST /api/projects/:project/drafts`                         | Project access, also while locked; new address: none or own prefix (admin: any; else 400), held by the Project: any; other Project (409)              | 200               |
| `GET /api/projects/:project/drafts/[:prefix/]:slug`          | Project access                                                                                                                                        | 200               |
| `GET /api/projects/:project/draft-changes/[:prefix/]:slug`   | Project access; the Draft beside the current version, without layout and secret values; no `current` at an address never deployed                     | 200               |
| `POST /api/projects/:project/drafts/[:prefix/]:slug/publish` | Project access; locked: admin only (403); `{ draftedAt }` of the reviewed Draft, else 409; tests not passed (400), unless an admin's `override`                                                             | 204               |
| `DELETE /api/projects/:project/drafts/[:prefix/]:slug`       | Project access, else 404                                                                                                                              | 204               |
| `GET /api/launches`                                          | Logged in; the launches visible to the user (see below), all for admins; optional `limit` 1–100 (default 20)                                          | 200/400           |
| `GET /api/launches/status?ids=a,b`                           | Logged in; answers only the listed launches visible to the user                                                                                       | 200/400           |
| `GET /api/launches/:_id`                                     | Launch visible to the user (see below)                                                                                                                | 200               |
| `DELETE /api/launches/:_id`                                  | Launch visible to the user; a running Launch (409: interrupt it first)                                                                                | 204/409           |
| `POST /api/launches/:id/interrupt`                           | Launch visible to the user and live                                                                                                                   | 204               |
| `GET /api/launches/:id/state`                                | Launch visible to the user                                                                                                                            | 200               |
| `GET /api/launches/:id/data`                                 | Launch visible to the user                                                                                                                            | 200               |
| `GET /api/launches/:id/test-case`                            | Launch visible to the user, of a Project they may edit (404 otherwise, 403 for a Team viewer; locked: admin only, 403), ended (400, also for no Project) | 200               |
| `GET /api/launches/:_id/heartbeat`                           | Launch visible to the user                                                                                                                            | 200/204           |
| `GET /api/launches/:launch/logs`                             | Launch visible to the user                                                                                                                            | 200               |
| `GET /api/launches/:launch/run`                              | Launch visible to the user                                                                                                                            | 200/204           |
| `GET /api/launches/:launch/metrics/finished`                 | Launch visible to the user                                                                                                                            | 200/204           |
| `GET /api/launches/:launch/metrics/outputs`                  | Launch visible to the user                                                                                                                            | 200               |
| `GET /api/launches/:launch/:node/inputs`                     | Launch visible to the user                                                                                                                            | 200               |
| `GET /api/launches/:launch/:node/outputs`                    | Launch visible to the user                                                                                                                            | 200               |
| `GET /api/launches/:launch/:node/progress`                   | Launch visible to the user                                                                                                                            | 200/204           |
| `GET /api/launches/:launch/:node/status`                     | Launch visible to the user                                                                                                                            | 200/204           |
| `GET /api/launches/:launch/nodes/:node/state`                | Launch visible to the user                                                                                                                            | 200/204           |
| `GET /api/launches/:launch/nodes/:node/jobs`                 | Launch visible to the user                                                                                                                            | 200               |

`GET /api/projects` answers a bare array of 20 projects, newest first, or
`limit=<n>` of them (an integer from 1 to 100, else 400); `cursor=<c>`, the
`cursor` of the last one (26 characters of `[A-Za-z0-9]`, else 400), answers
those older than it. A page shorter than its size is the last one, so only a
list whose length is a multiple of the size ends with an empty page (ADR
0028). There is no total. The page is sorted by `cursor`, a ULID made when
the project was created, on the index `cursor_desc` (migration `000037`). The
filters apply to every page: `search` (part of the title, any case), `tags`
(all of them), `group` or `ungrouped=true`, and `team` (a Team's ID or
`personal`). Each project has only what the list shows: no `pipeline` beyond
its `thumbnail`, `description` and `version`, no `launchRequest` and no
`environment`. The projects page asks for its root list (outside folders,
or across them while a filter is set) and for a folder's projects with
`limit=20`. `GET
/api/projects/export` reads every match of the same filters: it validates
`cursor` and `limit` as the list does (400) and ignores valid ones.

`POST /api/projects/:_id/scope` takes `{ scope }`, a `{ id, maxConcurrent }`
or null to clear it (`backend/models/project-scope.ts`, ADR 0034): `id` is
5–40 lowercase letters, digits and `_`, and `maxConcurrent` a whole number of
at least 1, else 400; a body without `scope` is a 400 too. It answers
`{ scope }` as saved, and the Project answers it as `scope`. A save applies at
once to every Launch of the Project's Deploys. A scope id belongs to the first
Project that saves it: another Project's id answers 409 `This scope ID is used
by another Project`, except for admins, who use it without taking it over. A
Project that clears or changes its id, or is deleted, gives the old id up
(ADR 0033, `backend/tests/unit/http/scope-claims.test.ts`).

`POST /api/projects/:_id/deploy` takes `{ prefix, slug, whatIsChanged }`
(`backend/models/deploy-request.ts`; a `scope` is ignored since ADR 0034): `whatIsChanged`, what this deploy
changes, is required and 10–1000 characters once trimmed, else 400. The Deploy
keeps it, trimmed; the Pipeline's `deploy` config does not. Every deploy of
the same Project to the same address adds a version and makes it current
(ADR 0023, `backend/packages/deploy/versions.ts`). `GET
/api/projects/:project/deploys` answers a page of the Project's
versions, newest deployed first, as `{ _id, prefix, slug, version,
deployedAt, deployedBy, draftedBy, draftedAt, whatIsChanged, current }`, the
current one with `currentSince` and `currentBy: { _id, name }`. `?deploy=`
(`<prefix>/<slug>` or `<slug>`) keeps one address's versions, and
`?cursor=` (the `_id` of the last version listed) gives the next page and
`?limit=` (1–100, 20 by default) its size; an invalid one is a 400, and a
cursor that names no version of the Project gives an empty page. Versions made before #674 have no `whatIsChanged`, and
those made before #751 no `deployedBy`. `POST .../deploys/:deploy/current`
makes a kept version of an address current, older or newer, rewriting the
live copy and recording `currentBy` and `currentSince`; a version its
address no longer keeps for the Project (deleted, or the address removed) is a
404, and nothing is written. `DELETE
.../deploys/:deploy` deletes a version that isn't current; the current one
is a 409. `GET .../deploys/:deploy/sockets` answers a version's inputs and
outputs as `GET /api/deploys/[:prefix/]:slug/sockets` does the current
one's; the Deploy page compares them before making a version current, as
Deploy Nodes copied the current one's. A version of another Project is a 404
for all three.
`DELETE /api/deploys/[:prefix/]:slug` removes the address with every
version.

Deploy Drafts (ADR 0021, `backend/packages/deploy/drafts.ts`) take the same
body as a deploy. A Draft answers as `{ _id, prefix, slug, whatIsChanged,
draftedBy: { _id, name }, draftedAt, project: { _id, title } }`; one
Draft adds its `strictInputs` (ADR 0037), `pipeline`, `launchRequest` and
`environment` with Secret Variables as placeholders, and lists leave them out, newest first. Publishing takes
`{ draftedAt }`, the version the reviewer saw: a Draft saved again since is a
409, and a Draft saved during the publish is kept. It turns the Draft as it
was into a new, current version of the Deploy at its address, with `deployedBy`
and the Draft's `draftedBy` and `draftedAt`, and removes the Draft. A Draft
is tested by a Test Run that names it (`POST /api/projects/:project/test-runs`
with `draft`, below); publishing or discarding it deletes the Test Runs made
against it (`backend/tests/unit/http/deploy-drafts.test.ts`). Launches of the
Draft test route that existed before Test Runs have `calledVia: "draft"` and
no `deploy`.

The publish gate (ADR 0040, `backend/packages/tests/gate.ts`): a Draft of a
Project that has Test Cases answers with `tests: { status, reason?, run?,
ranAt?, passed?, total?, failed? }`, in the lists, alone and in its
`draft-changes`; a Project
without cases has no `tests` and isn't gated. `status` is `passed`, `failed`,
`not-run`, `stale` or `running`, read from the latest full Test Run on the
Draft that wasn't stopped: `stale` when the Draft was saved again or a Test
Case was added or edited after that run started. `failed` names the cases
that did not pass, ten at most. Publishing a Draft whose `status` isn't
`passed` answers 400 with the reason; an admin sends `{ draftedAt, override:
true }` to publish it anyway (others: 400). The new version keeps `tests: {
status, ranAt?, passed?, total?, override? }`, also on the rows of `GET
.../deploys`. A Deploy read by its address leaves it out. `POST /api/projects/:_id/deploy` answers 400 for a Project with
Test Cases, for admins too: its way live is a Draft. Making a version current
isn't gated.

`GET /api/projects/:project/drafts` answers every Draft of the Project in
one array, each with `deployed`: whether its address has a current Deploy.
`GET /api/projects/:project/draft-changes/[:prefix/]:slug`
(`backend/packages/deploy/draft-changes.ts`) answers `{ draft, current: { _id,
version, deployedAt }, pipeline, launchRequest, environment, secrets,
layoutOnly, requiredInputs }`: the Draft as in a list, the current version it
is compared with, each part as `{ changed, current, draft }` without the canvas
layout, the names of the Secret Variables that differ, whether only the layout
differs, and the inputs callers must send from then on. At an address with no
current Deploy it answers `{ draft }` alone. `GET /api/projects/drafts`, every Project's Drafts for admins,
pages as the versions do: a bare array of 20 Drafts, newest drafted first,
or `limit=<n>` of them (an integer from 1 to 100, else 400); `cursor=<c>`,
the `_id` of the last Draft listed (its address, `<prefix>/<slug>` or
`<slug>`, else 400), answers those after it, and one that names no Draft
gives an empty page. Drafts drafted at once follow in descending `_id`
order. A page shorter than its size is the last one (ADR 0028). The sort is
served by the index `drafted_desc` of `deployDrafts` (migration `000039`;
`backend/tests/integration/lists-cursor-indexes.test.ts`,
`backend/tests/integration/drafts-paging.test.ts`).

One access policy decides these rules (`backend/packages/access`): routes load
a Project, Launch or Deploy through it for an intent, and it throws 404 for
one the user may not use so (`backend/tests/unit/access/policy.test.ts`,
`backend/tests/unit/http/project-access.test.ts`).

Project access (`loadProject`, ADR 0012) is the project's
owner, a member of the project's Team, or an admin; it is worked out on each
request from the stored Project and the Team's current members, and a `team`
pointing at a Team that no longer exists counts as none. Project read, patch,
settings, launch, deploy and Deploy list handlers, the Project's stats,
summary and comments (reading and posting) answer 404 without it; there are no
public projects, and other users reach a pipeline only through a Deploy.
`GET /api/projects/:project/comments` answers a page of comments, newest first:
`?limit=` (1–100, else 400; 20 by default) is its size and `?cursor=` the `_id`
of the last comment listed.
Deleting a project, and setting or clearing its `team`, also answer 404 to
anyone but the owner and admins, so a member cannot take a project away from
the Team. Project lists, folders (and folder renames), tags and stats cover the
current user's own projects and those of their Teams, for admins too; an
admin's folder rename still applies to every project.

A viewer of the project's Team (ADR 0030) has project access to read: the
project, its Deploys, Deploy versions and drafts, stats, calls, Errors,
messages, launches and comments, and may post a comment, export it and clone
it into a personal project. Everything else a member may do (patch, settings,
lock, launch, draft, deploy, undeploy, interrupting or deleting a launch it
did not start) answers 403 `You can only view this project` (or `... this
launch`); deleting the project and changing its `team` answer 404 as to a
member. Folder renames by a non-admin change only the projects the user may
edit: their own and those of the Teams they are a member of.
`GET /api/projects/tags/colors` lists the colours editors set by hand
(#842) for those same tags only, so tags of Projects the user can't open stay
hidden. `PUT /api/projects/tags/colors` with `{ tag, color }` sets one tag's
colour for the whole instance, or with `color: null` gives it back its
automatic one, and answers `{ tag, color }`; it answers 400 to a user who is
neither editor nor admin, for a colour outside the palette (`TAG_COLORS` in
`models/tag-color.ts`) and for a tag of no Project the user may open.
`GET /api/projects/:id/stats/calls?period=&path=` lists one level of the
project's nested calls (Child Launches its nodes started): 404 without access
to the project or for a `path` through a project the user can't open, 400 for
a malformed `path` or one that doesn't start at a node of the project; a call
into a project the user can't open comes back with `locked: true` and doesn't
expand. The stats routes (`/api/projects/stats`, `/api/projects/:id/stats`,
`.../stats/calls`) take `period=24h|3d|7d|30d|90d`, `30d` by default, and
answer 400 for any other: `24h` covers the last 24 hour slots (the current
one included) and comes back split per hour in `hourly`, a period of days
covers that many calendar days up to today and is split per day in `daily`.
Both answers carry the `period` they cover; an `hourly` entry's `hour` is the
hour's first instant (ISO 8601, UTC). Every runs summary (one per project
from `/api/projects/stats`, and the project's own) carries `avgDurationMs` and
`p95DurationMs` over the same runs, any outcome, queue time excluded; the p95
is approximate (t-digest) and both are `null` without runs. It also carries
`sla` (#1180): `null` for a project without an SLA, else `{ seconds, launches,
breaches }`, its Finished Launches of a Deploy in the period and those of them
that ran longer than the current SLA; `/api/projects/stats` answers a summary
for a project with an SLA even without runs. The project's own stats count the
breaches of each day or hour (`slaBreaches`) and list the 10 slowest in
`slaBreaches` as `{ launch, deploy, launchedAt, durationMs }`.

`GET /api/projects/:id/errors?period=&origin=` answers the project's Error
Groups (#994): its Launches with status `error` (not interrupted) started in
the period, grouped by the failure's Node, Error Signature and `kind`. It
takes the stats periods (`24h` by default, from the start of the hour 23 hours
ago; `Nd` from the start of the day N−1 days ago, in the server's time zone,
answered as `since`)
and `origin=all|direct|called` (`all` by default: any `parent`, top-level or
Child Launches, as the launches page's `?origin=`). Project access as `GET
/api/projects/:id/stats` (404 otherwise); 400 for another period or origin,
and for a period longer than the Launch retention (`keepDays`, ADR 0024) with
`{ message, details: { code: "period_exceeds_retention", keepDays } }`. It
reads the `launches` documents (index `project_status_launched`, migration
`000041`), not ClickHouse, and answers one object, not a page (ADR 0028):
`{ keepDays, since, failedLaunches, groups: [{ node, nodeTitle?, signature,
kind, sample, summary, launches, firstSeen, lastSeen, origins }] }`. `since` is the
period's first instant as the server counted it (ISO 8601), which the
drill-down passes on to `GET /api/launches?since=`. `failedLaunches` counts
the period's failed Launches, read in one aggregation with the groups so a
group's share never passes 100%; `launches` counts a group's, each Launch once
however many of its failures fall in it. `node` is `""` for a failure with no
Node (an abandoned Launch, or one stored before #784 with only `errors`);
`nodeTitle` and `sample` (the raw message) come from the group's latest
Launch; `summary` is `sample` as the Errors tab shows it (#1021): the
failure's root cause with no Child Launch wording at any depth (its recorded
`cause`, as Deploy consumers see it), with each http(s) URL cut to
`host/<path>/…` with no file name (#1029, #1034) and with no UUIDs or long
hex ids, nor the brackets or quotes they leave empty and the space before
them, unless nothing else is left (#1047); `origins` lists where its Launches
came from, sorted: `ui`, `draft`, `test`, `api`, `mcp` (its `calledVia`; a Deploy Launch stored before `calledVia` is
`api`) or `child`. At most 100 groups, the most Launches first, then the
latest `lastSeen`.

`GET /api/projects/:id/suggestions` answers better execution types for the
project's Nodes (#1073): `{ days, suggestions: [{ node, current, suggested,
reason, currentLimitMs, suggestedLimitMs, calls, timeouts, p95DurationMs,
maxDurationMs }] }`. Project access as the stats, viewers included. It reads
`node_runs`, a row per call of a Node's script, over the last `days`: 7, or the
Launch retention when that is shorter. Playground and Deploy Launches count
alike, but only calls made under the type the saved Pipeline has now (`regular`
when unset). Deploy Nodes are left out. `reason` is `timeouts` (at least 2, and
1% of the calls) or `near_limit` (at least 20 calls that didn't fail otherwise,
their p95 at 80% of the limit or more), both suggesting the next slower type
and never for `protracted`; or `fast`: at least 100 calls that ended with a
result or a repeat, no timeouts, and the slowest call within half the limit of
`regular` or `deferred`, the faster one that fits. `rapid` is never suggested.
The rows come in that order of reasons.

Every route under `/api/launches/:id` (all but the list) answers an anonymous
request with 401 and a user who may not see the launch, or a missing launch,
with 404 (`loadLaunch`, `backend/tests/unit/http/launch-access.test.ts`).
A Child Launch is also readable by whoever may see one of its ancestors, up to
three `parent` hops (#753, ADR 0001), over an intact chain: a deleted parent
ends it; interrupting, heartbeats and deleting
keep the launch's own rule.

Dates read from ClickHouse (`/run`, `/metrics/finished`, `/metrics/outputs`
and `GET /api/pipeline-messages`) are answered as ISO 8601 in UTC. ClickHouse
itself keeps them as zone-less UTC strings, which a browser would read as
local time (#503, #506; `backend/tests/unit/http/clickhouse-dates.test.ts`).
Launch interruption checks that, then live-launch existence, then also interrupts every Child Launch (a launch whose `parent` is
this launch), recursively. Missing projects
and interruption of absent launches return 404. These tests record the existing
permission rules; permission/status changes need an explicit contract decision.

`GET /api/launches` answers 20 launches, newest first, or `limit=<n>` of them
(1–100, else 400); `cursor=<c>`, the
`cursor` of the last one, answers those older than it, and an empty page ends
the list. `GET /api/launches/:_id` answers the `Launch` model without its
`environment`: that copy of the Project Environment holds the Project's
secrets, encrypted (#458). `GET /api/launches` answers each launch with only
what a list shows (`LISTED_FIELDS` in
`backend/packages/launches/history/store.ts`): no `environment`, `pipeline`,
`launchRequest`, `scope`, `options`, `depth`, `awaitedOutputs` or `url`; the
`pipeline` is only on `GET /api/launches/:_id`. It adds `fromStart` (seconds
from start to finish) to each finished launch, read for the whole page in one
ClickHouse query, and the `nodeTitle` of its Node to each of its `failures`
(#939), as the archive stored it with each failure (#941; migration 000036
backfilled the Launches archived before, #946), so `GET /api/launches/:_id`
answers it too; its `pipeline` comes from the Launch's pipeline snapshot once
the live state is gone (ADR 0027). Each input
and output keeps its `type` beside its `data`, as stored. The output that is
the Launch Thumbnail carries `launchThumbnail: true`, copied from the pipeline
when the Launch started (#1133); the others leave it out. An input the request
left out, given by a `boolean`, `integer`, `float`, `string`, `string[]` or
`json` default, is stored as `{ title, type, order, fromDefault: true }`
without `data` (#950): `GET /api/launches` and the `set_inputs` event serve it
so, and `GET /api/launches/:_id` fills its `data` in from the pipeline (it stays
without `data` if the pipeline no longer has that input). `GET
/api/launches?parent=<id>&parentNode=<node>` lists the Child Launches that node of the parent started. When the user may see the
parent, `?parent=<id>` lists all of its children, including those they could
not see by their own Project (#753). `GET /api/launches?deploy=<prefix>/<slug>`
(or `deploy=<slug>`) lists a Deploy's calls, top-level and Child Launches
together unless `parent` narrows them; each Deploy launch since #545 records how
it was called in `calledVia`: `api`, `mcp` or `child` (absent on older Deploy
launches and on Project launches, except that a Deploy Draft test has `draft`
and the Launch of a Test Case `test`).

`parent` also takes `null` (top-level launches only, the default without a
Deploy), `child` (Child Launches only) or `any` (both) (#780). A Child Launch
belongs to the Project of the Deploy it called, so
`?project=<id>&parent=child` lists the calls other pipelines made into that
Project. The launches pages send it from their Origin filter, kept in the URL
as `?origin=direct|called`: a Project's launches, a Deploy's calls and the
all-launches page default to All, which sends `any`, so they list Child
Launches too.

`since=<ISO 8601>` lists only the launches started at or after that time
(`launchedAt >= since`); a value that is not strict ISO 8601 answers 400
(#784). Each launch that failed since #784 carries `failures`, its `errors`
with the Node each came from, in the same order: `{ node, message, child?,
cause?, nodeTitle?, signature?, kind? }`, where `child` is the Child Launch
whose failure failed a Deploy Node and `cause` that failure without Child
Launch keys or ids (#835). `signature` is the Error Signature of `cause`,
else of `message`, and `kind` is `user` for a user error, else `app` (#994);
migration `000041` signed the failed Launches of the last 90 days and turned
the `errors` of those stored before #784 into failures with `node: ""` (90
days is the longest `keepDays`; its down migration drops only the index, as
the added fields are harmless to older code). Since #1046 a signature cuts
each URL to its host and path without the file name; `npm run cli --
launches resign-failures [--dry-run]` signs the stored failures again after
upgrading.
Older Launches stored before #784 have only `errors`.
`failedNode=<node>` (`failedNode=` for a failure with no Node) and
`signature=<signature>` (at most 200 characters) and `kind=user|app` list only
the launches with one failure matching all of them: an Error Group's launches
(#994); `kind=app` also matches a failure stored with no `kind`, as its group
counts it. A `failedNode` with whitespace or over 100 characters, or another
`kind`, answers 400.

Deploy consumers don't see Child Launch internals (#835). `GET
/api/launches/:id/state`, `GET /api/launches/:id/data` and every MCP launch
result (Deploy tool results, `get_launch`) answer the launch's `errors` as
consumer errors: each failed child's `cause` instead of `Child launch <key>
(<id>) failed: …` (nested children give the deepest cause), a missing child as
`A child launch expired`, and each error once, in the order it first appears.
Errors stored without a cause lose the Child Launch wording they have. The
other launch routes, the Redis live state, the launch document, ClickHouse and
the logs keep the full messages. `GET /api/launches` also sets `caller`,
never stored, on each Child Launch: `{ project, title?, node }`, the last of
its `callers`. `title` is present only when the user may view that Project.
The project page's Errors tab reads an Error Group's launches with
`?project=<id>&status=error&parent=any|null|child&since=<the errors' since>&failedNode=&signature=&kind=&limit=`.

`status=<running|stalled|done|error|interrupted>` lists only the launches with
that status (#766); any other value answers 400. A launch keeps the status it
ended with (`done`, `error`, `interrupted`) as `status` on its stored document
(`done` also when it had nothing left to run and some outputs unset, ADR 0035),
so those are filtered in Mongo. Whether an unfinished one is `running` or
`stalled` is known only when the list is read: those pages read unfinished
launches until 20 match or 200 were read, so such a page can be shorter than
20 before the list ends. A launch with a stored status reads that status,
whatever its live state tells (#979: a job that runs after the launch was
archived marks it active again); one whose live state expired with no status
stored reads `stalled` (ClickHouse is not asked, ADR 0025).

Each listed launch also has `status` and `activeUntil` (#579): `running`,
`stalled`, or the status its run ended with, `done`, `error` or `interrupted`
(`packages/launches/launch-status.ts`). A launch that has not ended is
`stalled` once it gave no sign of activity (heartbeat, planned node job, repeat
or retry) for `LAUNCH_STALLED_GRACE_S` (300 s by default) past `activeUntil`;
`activeUntil` is null once it ended. `GET /api/launches/status?ids=a,b,c`
answers `[{ _id, status, activeUntil, interruptCause? }]` for at most 100 ids, leaving out the
ones the user may not see (a Child Launch readable through its parent counts
as seen) or that are missing; more ids or a malformed one is 400. It is registered before `/api/launches/:_id`. When a launch's run is
recorded, its user's room gets `launch_ended { launch, status, interruptCause? }`, whether or not
the launch notifies (`backend/tests/unit/http/launch-statuses.test.ts`).

A scoped launch gets `startedAt` when `run_launch` lets it through its scope
(`launching.kick`); `GET /api/launches/:_id` has no `startedAt` before then.
At that moment its launch room gets `launch_started { launch, startedAt }`
once, whether or not the launch notifies (#1036,
`backend/tests/unit/execution/launching.test.ts`). An unscoped launch starts
when it is created and gets no event. The Launch page takes the start from the
event, and reads the launch again on each resync while it has none
(`frontend/src/utils/launch-start.ts`).

An `interrupted` launch also tells why (#980): `interruptCause` comes with its
`status` in the list items, in `GET /api/launches/status`, in
`GET /api/launches/:launch/run` and in `launch_ended`, and with no other
status. It is one of `user` (stopped through
`POST /api/launches/:id/interrupt`), `agent` (the MCP tool `interrupt_launch`),
`caller_ended` (the Node that started this Child Launch ended and left it
running), `parent_failed`, `parent_interrupted`, `parent_finished` (its Parent
Launch finished on its awaited outputs), `sibling_failed` (another Child Launch
of the same Node failed or expired) and `start_failed`
(`backend/models/interrupt-cause.ts`); a client shows nothing for a value it
does not know. Two more, `failed` and `outputs_awaited`, belong to a launch
that stops its other nodes after its run was recorded `error` or `done`, so
they are answered only if that run could not be recorded first. The first
cause a launch got stays. A launch interrupted before
causes were kept has no `interruptCause`. The list and the status endpoint
read it from the live state, then from the stored launch; `/run` reads the
`launch_runs` row. The Launch of a Test Case (`calledVia: "test"`) has no such
row, so `/run` answers 204 for it at any time.

A launch is visible to the user who started it, admins and everyone with
project access to the stored Project it came from (`project._id`, which Deploy
and Child Launches copy from their Project), checked now rather than from the
launch's copy of the owner; a member removed from the Team still sees the
launches they started. When that Project no longer exists only the launcher,
the owner copied onto the launch and admins see it. To anyone else, and for a missing launch, these
reads return 404. The non-admin launch list is filtered the same way: own
launches, those of the projects the user may open and those whose copied
Project owner is the user, which keeps the launches of their deleted Projects
(`backend/tests/unit/http/team-projects.test.ts`). A Deploy keeps its
Project's owner (`project.createdBy`), and launches through it and their Child
Launches copy it, so the owner keeps seeing them after the Project is deleted;
Deploys frozen before #393 get it from `npm run cli -- deploys backfill-owners`.
`GET /api/launches/:_id`
sets `project.team` to the stored Project's current Team as `{ _id, name }`,
and leaves it out when the Project has no Team any more or no longer exists,
whatever the launch's copy held. The Team is named only to users with project
access now (owner, Team member, admin): a launcher removed from the Team, or
one who sees the launch only as its launcher, gets no `team`. The project's current
`slaSeconds` comes with it by the same rule (#1180). `GET /api/launches/:launch/logs` returns
`{ available, logs, dropped }`: the Node Logs of every node (or only `?node=`),
oldest first by `ts`, each tagged with `node`, `level`, `message`, `attempt` and
`ts` (milliseconds; lines stored before `ts` was kept have none and come first,
in their node's order). `level` is one of `debug`, `info`, `warn` and `error`;
the `log` level older Deno images record for `console.log`, and any unknown
level, is returned as `info`. Each node keeps its newest 1000 lines; `dropped` counts
the older lines removed per node. Once the live state is gone, the logs come
from the archived Nodes (`launchNodes`, ADR 0025); `available` is false, with
no lines, only when the launch has neither.

Every per-launch route reads the live state while it lasts and the archive of
a finished launch afterwards (ADR 0025), with the same response shapes:
`/state` and `/data` (outputs and consumer errors as archived), `GET
/api/launches/:_id` (the archived `pipeline`: from its snapshot only, ADR
0027, and absent when the snapshot is gone), the Node routes `inputs`,
`outputs`, `progress`, `status` and `state` (an `inputs`, `outputs` or `state`
over the archive's size limit reads `{ truncated: true, size }` in place of the
whole value; `status` and `progress` are never truncated; an archived Node's
`inputs` equal to a pipeline input's default are stored by reference,
`inputDefaults`, and read back from the snapshot, #950) and `/logs`.
`nodes/:node/jobs` answers `[]` once the live state is gone: jobs are not
archived. With neither, `/state` and `/data` answer 404.

## Node and node package permissions

| Endpoint                                         | Current requirement                | Successful status |
| ------------------------------------------------ | ---------------------------------- | ----------------- |
| `GET /api/nodes`                                 | None                               | 200               |
| `GET /api/nodes/:_id`                            | None                               | 200               |
| `POST /api/node-packages/actions/import-package` | Admin                              | 204               |
| `POST /api/node-packages/actions/upload-archive` | Admin                              | 200               |
| `POST /api/node-packages`                        | Admin                              | 200               |
| `POST /api/node-packages/:_id`                   | Admin                              | 200               |
| `DELETE /api/node-packages/:_id`                 | Admin                              | 204               |
| `GET /api/projects/:_id/check-node-updates`      | Logged-in user with project access | 200               |

`GET /api/projects/:_id/check-node-updates` matches each Pipeline Node except
Script and Deploy Nodes to the catalog Node with its `_id`, whatever its
`source`. It offers an update when the catalog Node has a greater `version`, or
when both scripts load from the same Node Package and the catalog's package
version is greater. The update keeps the Pipeline Node's `title`, `arrange`,
`locked` and `isolated` and takes the rest, `source` included, from the catalog.

`GET /api/nodes/:_id` leaves out a legacy `catalog` block and returns 404 for a missing node.
`GET /api/nodes` lists each node with its `package` and, when that Node
Package is stored with a title, its `packageTitle`; the catalog sidebar groups
nodes by it.
Its optional `accepts` query is a comma-separated list of input types: only
nodes with an input of one of them are listed (node search after a wire is
dropped on the canvas).
Both node reads also serve the builtin Script Node (`_id: "script"`,
`source: "script"`) from code: `GET /api/nodes` lists it first whenever the
`search` matches its title and no `accepts` is given, and
`GET /api/nodes/script` returns it with no inputs or outputs and an inline
`run` script.
There is no `POST /api/nodes`: Nodes enter the catalog only through Node
Packages (ADR 0020). Project patches store every node's
script, environment and `isolated` mark as sent (ADR 0007); a `sign` an older
client sends is dropped. The id `script` is reserved: package import rejects it with 400 and `Node id script is reserved`.
Package import and deletion reject non-admins with 400 and `You aren't admin`;
import stamps every node with the package `_id`. Like an archive upload, an
import (YAML or URL) answers 400 with a `DataError` before writing anything when
its version isn't greater than the installed one or a node id belongs to
another package (`details` list `<node>: <package>`); the periodic package
update skips a version equal to the installed one. Every source passes the
same gate (`packages/node-packages/catalog`), which also refuses the built-in
`core` id with 400 and `core is built into Piper and can't be uploaded`, and
answers a schema violation with 400, `Node package schema invalid` and one
`details` line per error. The update check (`POST /api/node-packages/updates/check`)
runs the same validation on the YAML at each package's URL: a YAML without
Nodes, with a reserved Node id or breaking the schema is reported in that
package's `errors` as the gate's message followed by its details
(`<message>: <detail>; <detail>`), and offers no update.
`POST /api/node-packages/:_id` (the package editor) stores a new description
of an installed package and keeps its Nodes (any `nodes` or `cursor` sent are
ignored). Like any publish it needs a greater version: 400 and
`Package <id> already has version <n>; publish a greater version` otherwise,
404 for a package that isn't installed. `POST /api/node-packages` adds a
package without Nodes and answers 400 and `Package <id> already exists` when
the id is taken. Both return the stored package with its new `cursor` and
announce `package_updated`. Node update checks return 404
without project access (owner, Team member or admin).

`POST /api/node-packages/actions/upload-archive` takes a Package Archive as the
multipart field `file` (zip, at most 20 MB packed and unpacked) and returns
`{ nodePackage, version, nodes, dropped }`: the package id and version, its node
ids, and the archive files left out of the registry. It answers 400 with a
`DataError` whose `details` list the offending files or nodes when the archive
has no `package.yaml` or nodes, a node folder has no `script.js`, an import
leaves the archive, misses a file or is an unpinned or unloadable remote
module, the version isn't a positive integer greater than the published one
or is already complete in the registry with other files (the same archive
sent again after a failed catalog write completes it), the archive exceeds 20 MB, or a node id
belongs to another package. Nodes it publishes run `registry:<package>@<version>/<node>/script.js`.

## Deploys for Nodes

| Endpoint                                 | Current requirement | Successful status |
| ---------------------------------------- | ------------------- | ----------------- |
| `GET /api/me/deploys`                    | Logged in           | 200               |
| `GET /api/deploys/:slug/sockets`         | Logged in           | 200               |
| `GET /api/deploys/:prefix/:slug/sockets` | Logged in           | 200               |
| `GET /api/:slug`                         | Logged in           | 200               |
| `GET /api/:prefix/:slug`                 | Logged in           | 200               |
| `POST /api/:slug/launch`                 | Logged in           | 200               |
| `POST /api/:prefix/:slug/launch`         | Logged in           | 200               |

These serve the editor's Run Deploy node (ADR 0011). `GET /api/me/deploys`
lists the current version of each Deploy of the Projects the current user may
open and of those under their own prefix (every Deploy for admins, ADR 0022,
ADR 0023), newest first, as `{ prefix, slug, title, deployedAt }`
(`title` is the Project's). A Deploy without a pipeline output fed by a Flow is left out,
since its Child Launch would never finish. The sockets route returns one
Deploy as
`{ prefix, slug, title, deployedAt, inputs, outputs }`; `inputs` and `outputs` are its pipeline inputs and outputs keyed by
the same ids, in the Node input and output shape, without `flows` and
`arrange`, titled by their id when untitled. Any logged-in user may read it,
as anyone with a Deploy's link may launch it; a missing Deploy answers 404
(`Deploy <slug> is not found`; also `GET /api/:prefix/:slug` and its launch)
and an anonymous request 401. `GET /api/:slug` and `GET /api/:prefix/:slug`
return the current version of the Deploy through its model, `_id`, `version`
and `whatIsChanged` included, with its
Environment shown as for a Project (Secret Variables as placeholders) and its
`project` as `{ _id, title }` without the owner.

`POST /api/:slug/launch` and `POST /api/:prefix/:slug/launch` (logged in)
launch the Deploy as the current user and answer `{ _id, url }`. Only the
body's `inputs` (an object; anything else answers 400) are merged over the
Deploy's launch request, and `comment` names the launch (default
`API call from <ip>`); other request fields such as `nodes`, `options` or
`inclusive` are ignored since #393. The merged request is validated, as for a
Project launch. Child Launches start through the same code
(`backend/packages/deploy`, `backend/tests/unit/deploys/deploy-module.test.ts`,
`backend/tests/unit/http/deploys.test.ts`).

## MCP server

ADR 0015. The endpoints, authentication, Deploy tools and launch tools are
implemented (`api/mcp/server.ts`, `packages/mcp`;
`backend/tests/unit/mcp/mcp-server.test.ts`,
`backend/tests/unit/mcp/launch-tools.test.ts`).

| Endpoint                  | Current requirement | Tools                                  |
| ------------------------- | ------------------- | -------------------------------------- |
| `POST /mcp`               | API token           | As `GET /api/me/deploys`, launch tools |
| `POST /mcp/:slug`         | API token           | That one Deploy, launch tools          |
| `POST /mcp/:prefix/:slug` | API token           | That one Deploy, launch tools          |

`mcp.ts` serves them as stateless Streamable HTTP: no `Mcp-Session-Id`, and
`GET` and `DELETE` answer 405 with `Allow: POST`. A body takes at most 2 MB.
The token is the user's API token, sent as `Authorization: Bearer <token>`
(which wins) or `api-token: <token>`, and checked as described under
Authentication. `user-token` is not accepted.

Every answer outside an MCP exchange is a JSON-RPC error object
`{ jsonrpc: "2.0", error: { code, message }, id: null }` whose message is a
fixed text, never an exception's:

| Status | Code     | Message                                                                                     |
| ------ | -------- | ------------------------------------------------------------------------------------------- |
| 401    | `-32001` | `You aren't logged` (no token) or `Wrong API token`; `WWW-Authenticate: Bearer`             |
| 404    | `-32002` | `Deploy <slug> is not found` (`Deploy is not found` for a slug outside `[A-Za-z0-9_.-]`)    |
| 405    | `-32000` | `Method not allowed`                                                                        |
| 400    | `-32700` | `Parse error`: the body isn't JSON                                                          |
| 413    | `-32600` | `Request body is too large`; another refused body keeps its 4xx with `Invalid request body` |
| 500    | `-32603` | `Internal server error`                                                                     |

Inside an exchange, a tool the endpoint doesn't offer answers `-32602`
(below), and any unexpected failure of `tools/list` or `tools/call` answers
`-32603` `Internal server error` without `data`; the error itself is only
logged.

The `initialize` answer names the server `piper` and carries
short `instructions`: each Deploy tool runs a Deploy and waits for its
outputs, a longer call answers `{ launchId, status: "running" }` while the
launch keeps running, and the launch tools follow, read, stop and find
launches.

The same process answers the health probes `GET /livez`, `GET /readyz`
(mongo and redis) and `GET /health` (alias of `/livez`, see
`docs/health-checks.md`) and `GET /metrics` without a token; they are for the
orchestrator and internal scraping, so only `/mcp` and
`/mcp/…` may be routed publicly (`tools/compose/nginx` routes nothing else).

`/mcp` lists the same Deploys as `GET /api/me/deploys`. A per-Deploy URL lists
that Deploy, and a missing one answers 404 (`Deploy <slug> is not found`).
Both list the four launch tools after the Deploy tools. A
Deploy tool is named by the Deploy's slug and titled by its Project. Names are
unique within one `tools/list` answer: when a slug equals another listed
Deploy's slug or a launch tool name, every such Deploy is named
`<slug>__<first 8 hex characters of sha256("<prefix>/<slug>")>`, the prefix empty for an unprefixed Deploy, instead. Launch tool names never
contain `__`. Its `inputSchema`
comes from the pipeline inputs: `boolean`, `integer` and `float` become
`boolean`, `integer` and `number` with `minimum`/`maximum`; `string` becomes
`string` with `enum` unless `freeform`; `string[]` becomes an array of strings;
`json` takes any value; `image`, `audio`, `video` and `archive` become `string`
with `format: uri`, and `image[]` an array of those. `title`,
`description` and `default` carry over; an input is `required` when the
pipeline marks it so and it has no usable default, which on a strict Deploy it
never has (ADR 0037). Its `outputSchema`
describes the result envelope `{ launchId, status, outputs? }`: `status` is
`finished` or `running`, and `outputs`, present only when finished, is an
object built from the pipeline outputs, with media as URI strings; an output
the launch did not produce is left out (ADR 0035). Its
annotations are `readOnlyHint: false` and `openWorldHint: true`.

A Deploy tool call launches the Deploy as the token's user (comment
`MCP call (<user-agent>) from <ip>`, no notification) and waits for it,
polling every `MCP_POLL_INTERVAL` (default 1 s) and
sending `notifications/progress` when the request has a progress token:

| Outcome                                               | Result                                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Finished                                              | `structuredContent` = `{ launchId, status: "finished", outputs }`, plus the same as JSON text |
| Failed                                                | `isError: true`, `Launch <id> failed: ` and the consumer errors joined by newlines            |
| Interrupted                                           | `isError: true`, `Launch <id> was interrupted`                                                |
| Not finished within `MCP_CALL_TIMEOUT` (default 5 m)  | `structuredContent` = `{ launchId, status: "running" }`                                       |
| `MCP_MAX_BLOCKED` calls already waiting (default 100) | The same, at once (`0`: every call)                                                           |
| Invalid inputs                                        | `isError: true` with the validation message; nothing starts                                   |

A failed or interrupted result is plain text without `structuredContent`,
and it names the launch so the agent can read its logs; a failed launch
without recorded errors answers `Launch <id> failed`.

The user agent in the comment is cut to 120 characters (`unknown` without
one); the IP is `CF-Connecting-IP`, else the connection's address, as for
the REST API.

If the connection drops while a call waits, the launch keeps running: a
transport disconnect is not a cancellation. The caller collects the result
with `get_launch` or stops the launch with `interrupt_launch`.

Progress counts the launch's Nodes that are done out of all of them, and a
notification goes out only when that count grows. A tool the endpoint doesn't
offer answers a JSON-RPC error (`-32602`, `Tool <name> is not found`); a
Deploy listed on `/mcp` and removed before the call answers `isError` with
`Deploy <slug> is not found`. Both start nothing and count as `invalid`.
`GET /metrics` counts the calls of every tool in
`piper_mcp_tool_calls_total{outcome}` (`finished`, `failed`, `interrupted`,
`timed_out`, `refused` at the cap, `invalid`, `disconnected`, `answered` for
a launch tool call that did not wait, `error` for a call that threw or whose
tool listing failed), times them in `piper_mcp_call_duration_seconds` and
shows the waiting calls in `piper_mcp_blocked_calls`.

Launch tools (`packages/mcp/launch-tools.ts`). Each answers
`structuredContent` described by its `outputSchema`, plus the same as JSON
text. A launch the endpoint doesn't reach, and each invalid argument below,
answers `isError` with the message shown and counts as `invalid`; any other
call that doesn't wait counts as `answered`. `null` stands for a left-out
optional argument.

| Invalid argument                                                         | Message                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Arguments that aren't an object                                          | `Tool arguments must be an object`                             |
| An argument the tool doesn't take                                        | `Unknown argument <name>`                                      |
| `launchId` missing or outside `[A-Za-z0-9_-]{1,64}`                      | `launchId must be a launch ID`                                 |
| `waitSeconds` not a number, negative or not finite                       | `waitSeconds must be a number of at least 0`                   |
| `status` not one of the four statuses                                    | `status must be one of running, finished, failed, interrupted` |
| `limit` not an integer, or outside 1–50 (`list_launches`)                | `limit must be an integer from 1 to 50`                        |
| `limit` not an integer, or outside 1–1000 (`get_launch_logs`)            | `limit must be an integer from 1 to 1000`                      |
| `cursor` not 26 characters of `[A-Za-z0-9]` (a launch's `cursor`)        | `cursor must be a nextCursor of list_launches`                 |
| `deploy` not `<prefix>/<slug>` or `<slug>`, each `[A-Za-z0-9_.-]{1,128}` | `deploy must be "<prefix>/<slug>" or "<slug>"`                 |
| `deploy`, `status`, `cursor` or `node` not a string                      | `<name> must be a string`                                      |

| Tool               | Annotations                                                 | Arguments                                                    |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------------------------ |
| `list_launches`    | `readOnlyHint`                                              | `deploy?`, `status?`, `limit?` (1–50, default 20), `cursor?` |
| `get_launch`       | `readOnlyHint`                                              | `launchId`, `waitSeconds?` (at least 0)                      |
| `interrupt_launch` | `destructiveHint`, `idempotentHint` (`readOnlyHint: false`) | `launchId`                                                   |
| `get_launch_logs`  | `readOnlyHint`                                              | `launchId`, `node?`, `limit?` (1–1000, default 100)          |

All four have `openWorldHint: false`.

On `/mcp` they reach every launch the launch permissions above allow
(`loadLaunch`; `interrupt_launch` with the `edit` intent). On a per-Deploy
URL they reach only the caller's own launches (`launchedBy`) that recorded
that Deploy; there not even an admin reaches another user's. Any other launch,
and a missing one, looks missing: `isError`, `Launch <id> is not found`.

A launch started from a Deploy (a Deploy tool, `POST /api/[:prefix/]:slug/launch` or,
as a Child Launch, a Deploy Node) records the Deploy's address on its document as
`deploy: { prefix, slug }`, `prefix` `null` for an unprefixed Deploy;
`GET /api/launches` and `GET /api/launches/:_id` answer it too. Launches
started before #512 have no `deploy`: no Deploy filter finds them and no
per-Deploy URL reaches them. Mongo index `deploy_launcher_launched`
(migration `000014`) serves the filter.

`get_launch` answers the Deploy tool envelope with every status:
`{ launchId, status, outputs?, error?, interruptCause?, progress? }`
(`interruptCause` as on the HTTP API, only with `interrupted` and when it is
known, from the live state or the stored launch), `status` one of
`running`, `finished`, `failed` and `interrupted`, decided as a Deploy tool
call decides it. `outputs` is present once finished, shaped as in a Deploy
tool result; `error` once failed, the consumer errors joined by newlines;
`progress` (`{ done, total, nodes: [{ node, state?, processed?, total? }] }`,
`state` one of `running`, `done`, `error` and `stopped`, the last for a node
an interrupt stopped while it ran) while the launch's live state lasts. A failed or interrupted launch is a
result, not `isError`. `waitSeconds` is rounded to milliseconds: 0, or
anything under 0.5 ms, reads the launch once and counts as `answered`.
Above that the call waits as a Deploy
tool call does, for at most `waitSeconds` and never longer than
`MCP_CALL_TIMEOUT`, sending `notifications/progress`, and counts against
`MCP_MAX_BLOCKED`; its outcome is `finished`, `failed`, `interrupted`,
`timed_out` (still running), `refused` (at the cap: it answers at once) or
`disconnected`. Without `waitSeconds` it reads the launch once.

Once the live state expired (the Launch retention's days after the last
write, ADR 0024),
`get_launch` answers from the launch document and the status stored on it,
without `progress`. The stored status decides: `error` is `failed` (with the
stored errors as consumer errors), `interrupted` is `interrupted` and `done`
is `finished`, also when a node failed after the launch was recorded `done`.
Without a stored status, stored errors make it `failed` and a document with
every output filled `finished`. A finished one answers the outputs the
document keeps (media as URLs; a `string[]` output, stored
joined by `, `, split on that). Anything else answers `failed` with error
`The launch's live state expired before it finished`.

`list_launches` answers `{ launches, nextCursor? }`, newest first
(`launchedAt`), top-level launches only (no Child Launches). Each item is
`{ launchId, status, launchedAt, deploy?, project?, comment? }`: `status` as
`get_launch` decides it, `deploy` as `<prefix>/<slug>` (or `<slug>`),
`project` the Project's title. `deploy` takes the same form; on a per-Deploy
URL another Deploy lists nothing. `status` filters after reading: the call
reads up to 3 pages of `limit` launches to fill the page, so a page may hold
fewer than `limit`. `nextCursor`, passed back as `cursor`, is the 26-character `cursor` of the
launch it continues after: the last one answered, or the last one read when
the status filter left the page short. Each read takes one launch more than
`limit` to tell whether an older one is left, and `nextCursor` is absent when
none is.

`interrupt_launch` interrupts a running launch and, recursively, its Child
Launches, as `POST /api/launches/:id/interrupt` does, then answers the launch
as `get_launch` does (`status: "interrupted"`). A launch that already ended,
or whose live state expired, is left as it is and answered with its status.

`get_launch_logs` answers `{ launchId, available, lines, omitted, dropped? }`:
the latest `limit` lines of `GET /api/launches/:launch/logs` (every node, or
only `node`), oldest first, each `{ node, level, message, attempt, ts? }`;
`omitted` counts the older lines left out and `dropped` is that route's,
present when a node dropped lines. `available` is `false`, with no lines,
once the live state expired. An unknown `node` answers no lines.

## Messages, assets, Deploy removal and artefacts

| Endpoint                            | Requirement                                                                                | Successful status |
| ----------------------------------- | ------------------------------------------------------------------------------------------ | ----------------- |
| `GET /api/pipeline-messages`        | `launch`: launch visible; `project`: project access; neither: admin; `limit` 1–100 (50)    | 200/400           |
| `GET /api/assets`                   | Logged in; own assets, all for admins; optional `limit` 1–100 (default 30)                 | 200/400           |
| `DELETE /api/assets/:_id`           | The asset's creator or admin                                                               | 204               |
| `DELETE /api/deploys/:prefix/:slug` | Who may deploy its Project (locked: admin only, 403); Project gone: prefix owner; else 404 | 204               |
| `DELETE /api/deploys/:slug`         | As the prefixed route                                                                      | 204               |
| `GET /api/artefacts`                | Logged in; artefacts of own Launches, all for admins; optional `limit` 1–100 (default 20)  | 200/400           |
| `POST /api/artefacts`               | Logged in (`user-token` or `api-token`)                                                    | 200               |

Each answers an anonymous request with 401 (`You aren't logged`).
`GET /api/pipeline-messages` filtered by a `launch` the user may not see
(`loadLaunch`), or by a `project` without project access or that does
not exist, answers 404 (ADR 0008); with both filters both are checked.
Without a filter it answers 400 `You aren't admin` to non-admins. Deleting an
asset that is missing or was created by another user answers 404, and so
does removing a Deploy the user may not remove, before anything is touched:
one whose Project they may not deploy, or, when its Project
is gone or it has none, one outside their own prefix (ADR 0022; admins remove
any). On a locked Project whoever else may deploy it gets 403 with the reason
(ADR 0038). Otherwise removal first drops the live copy under its unambiguous Redis key, then the
stored Deploy with its `_id`, prefix and slug joined with `/` (#778),
so `DELETE /api/deploys/me/report` never removes the unprefixed Deploy
`me_report`. It answers 404 only when neither copy existed, so a live-only
Deploy is removed too and a retry after a failure still finishes. Deploying a
Project writes the stored Deploy by the same `_id`. An
address belongs to the Project that first deployed there until its Deploy is
removed (#708): another Project, admins' included, or a deploy over a Deploy
with no Project answers 409 `This Deploy address is used by another Project`
(`backend/tests/unit/http/resource-access.test.ts`,
`backend/tests/unit/http/deploys.test.ts`).

`GET /api/pipeline-messages` answers a bare array of 50 messages, or
`limit=<n>` of them (an integer from 1 to 100, else 400), newest first in one
total order: `createdAt` descending, then `launch`, `node`, `type` and
`message` (#966). Each message carries its `cursor`, and `cursor=<c>`, the
`cursor` of the last one, answers the messages after it. `pipeline_messages`
in ClickHouse has no ID and `createdAt` counts whole seconds, so the cursor is
opaque, not a ULID: base64url of the message's second and how many messages
of that second the pages so far held. The next page reads from that second
down (`createdAt` is the table's sort key) and skips those, so messages that
share a second, more of them than a page holds included, are neither skipped
nor repeated. A cursor that is not one the list answered is a 400. A page
shorter than its size is the last one (ADR 0028); there is no total. The
filters `launch` and `project` apply to every page. A message written later
into a second a page already reached shifts that second's count, so it may be
repeated or missed until the list is read from the start.

`GET /api/assets` answers a bare array of 30 assets, newest first, or
`limit=<n>` of them (an integer from 1 to 100, else 400); `cursor=<c>`, the
`cursor` of the last one (26 characters of `[A-Za-z0-9]`, else 400), answers
those older than it. A page shorter than its size is the last one, so only a
list whose length is a multiple of the size ends with an empty page (ADR
0028). There is no total. The page is sorted by `cursor`, a ULID made when
the asset was created, on the index `creator_cursor` for a user's own assets and
`cursor_desc` for an admin, who reads everyone's (migration `000038`). The
filters apply to every page: `folder`, `type` (`image`, `archive`, `audio` or
`video`) and `project`. `GET /api/artefacts` pages the same way with 20 by
default: the Launch Artefacts of the Launches the user started
(`launchedBy`), or all of them for an admin, on the indexes `launcher_cursor`
and `cursor_desc` of `launchArtefacts` (migration `000038`), filtered by
`type`, `project`, `launch` and `node`
(`backend/tests/unit/http/assets.test.ts`,
`backend/tests/unit/http/artefacts.test.ts`,
`backend/tests/integration/lists-cursor-indexes.test.ts`).

## Validation and serialization

- Creating a project assigns server-generated IDs, ownership and creation
  time. The stored document contains pipeline/request data;
  the response contains summary fields.
- Project creation uses production AJV validation; invalid creation data
  reports `Project schema invalid`. Malformed JSON is rejected by Express's
  body parser with 400 before the route writes data.
- `GET /api/projects/:_id` and each item of `GET /api/projects` carry
  `access`, what the caller may do with the project now (ADR 0030); it is never
  stored and a write ignores it. Each flag is the rule its routes enforce, the
  project's lock included, so a client needs neither the lock nor the role to
  tell what to show (ADR 0039). A viewer of its Team gets none.

  | Flag        | What it allows                                                                        | Who has it                | While locked |
  | ----------- | ------------------------------------------------------------------------------------- | ------------------------- | ------------ |
  | `edit`      | Change the pipeline and the settings                                                  | Owner, Team member, admin | The same     |
  | `editTests` | Add, change and delete Test Cases (ADR 0041)                                          | Owner, Team member, admin | Admin        |
  | `editSla`   | Change its SLA (#1180)                                                                | Owner, Team member, admin | Admin        |
  | `launch`    | Launch it and run its tests                                                           | Owner, Team member, admin | The same     |
  | `draft`     | Prepare and discard Deploy Drafts                                                     | Owner, Team member, admin | The same     |
  | `deploy`    | Deploy, publish a Draft, make a version current, delete a live Deploy, save the Scope | Owner, Team member, admin | Admin        |
  | `undeploy`  | Delete Deploy versions that aren't current                                            | Owner, Team member, admin | The same     |
  | `transfer`  | Change its Team                                                                       | Owner, admin              | The same     |
  | `remove`    | Delete it                                                                             | Owner, admin              | Admin        |
  | `archive`   | Archive and unarchive it (ADR 0042)                                                   | Owner, Team member, admin | Admin        |

  `locked` is true when the lock alone keeps the caller from one of them. The
  archive is not part of the flags: nothing of an Archived Project goes live,
  for admins too. Creating, cloning and importing a project answer with its
  `access` too. Other responses that answer a project (settings, patch) leave it
  out; the client then assumes everything but
  `transfer`, `remove` and `archive`, and the routes still decide.

- An Archived Project (ADR 0042) carries `archive: { createdBy: { _id, name },
  createdAt }`; any other has no `archive`. `GET /api/projects`,
  `GET /api/projects/export`, `GET /api/projects/groups/counts` and
  `GET /api/projects/tags/available` leave Archived Projects out unless
  `archived=true` is sent; the menu's project count never has them. While a
  Project is archived, `POST /api/projects/:_id/deploy`, publishing a Draft
  and making a version current answer 403 "This project is archived: unarchive
  it to deploy it or publish a draft", for admins too, and launching any of
  its Deploys (`POST /api/[:prefix/]:slug/launch`, an MCP tool call, a Deploy
  node) is refused with "Deploy <slug> can't be called: its project is
  archived" (403 over HTTP). `GET /api/me/deploys` leaves its Deploys out.
- A project's `team` is stored as `{ _id }` and read back (single project and
  list) as `{ _id, name }` with the Team's current name, or left out when the
  Team no longer exists. `POST /api/projects` and the settings route take
  `team: { _id }`: the Team must exist (`Unknown team`) and have the caller as
  a member, not only a viewer (`You aren't a member of this team`), both 400; admins may pick any
  Team. In settings `team: null` makes the project personal and a request
  without `team`, or with the project's current Team, keeps it without the
  owner check. A project patch ignores `team`.
- The settings route also takes `keepDeploys` (#786, ADR 0023): an integer of
  at least 2, else 400, keeps that many versions of each of the Project's
  Deploy addresses, the current one and the newest others; `null` keeps every
  version and a request without it keeps the setting. Whoever may edit the
  Project sets it, also while it is locked. A changed value cleans up every
  address at once, and each new version cleans up its address; a failed
  cleanup is logged and fails neither the request nor the deploy.
- The settings route also takes `slaSeconds` (#1180), the Project's SLA: an
  integer from 1 to 86400, else 400; `null` removes it and a request without
  it keeps it. Changing it needs `editSla`: on a locked Project anyone but an
  admin gets 403, `This project is locked: only an admin can change its SLA`,
  while the same value sent again is no change. Clones and exports leave it
  out.
- `POST /api/projects/:_id/clone` (`{ title?, team? }`) creates a Project owned
  by the caller from the source's pipeline (renamed to the new title), launch
  request, tags, group, Environment and Test Cases; deploys, comments,
  launches and stats stay with the source. `team` is checked as for `POST /api/projects`; without
  one the clone is personal. An explicit title must be a free string (400,
  409); without one it is `<title> (copy)`, then `(copy 2)`, … The source's
  owner and admins get its Environment whole, anyone else without the Secret
  Variables. The response leaves out `pipeline`, `launchRequest` and
  `environment`, and `team` is `{ _id }` only.
- Test Cases (ADR 0040) live under `/api/projects/:project/test-cases`.
  `GET` lists them newest first (keyset `cursor`, `limit` 1–100, 50 by
  default) and `GET /:_id` reads one; both need `view`. `POST`, `PUT /:_id`
  and `DELETE /:_id` need `editTests`: a Team viewer gets 403, anyone else who
  can't open the Project 404. On a locked Project only admins may write them
  (403, `This project is locked: only an admin can change its tests`, ADR
  0041); reading them and Test Runs don't change. The body is `{ name, description?, inputs,
  checks }`: `name` is required, at most 100 characters, and `description` at
  most 1000. The case must fit the Project's pipeline (400 with the problems
  in `details`): every required input has a value, inputs and outputs exist,
  values are of their type, and each output has at most one Check of a kind
  its type takes (`produced` for any; `equals`, `contains`, `matches` for
  string; `equals` for boolean, integer, float and json). A Check that
  compares needs a non-empty `expected`; for `matches` it is a valid regular
  expression of at most 500 characters. A `checks` that is not a list is a
  400. A name already used in the Project answers 409, the 51st case of a
  Project 400, a missing case 404 (`DELETE`: 204, also for a missing one).
  Saving copies each file an input names in the artefacts, outputs or failed
  bucket to the Project's Assets, byte for byte, and stores the copy's URL:
  such files expire with their Launch. A file that can't be read, gone or
  not, answers 400 naming the input. A taken name answers 409 before any file
  is copied.
  `GET /api/launches/:id/test-case` drafts a case from an ended Launch of a
  Project whose tests the user may change (`editTests`,
  `backend/packages/tests/from-launch.ts`): `{
  project, inputs, checks }`, with the inputs the Launch was given (a required
  one left to its default takes the default) and one Check per output it
  produced, `equals` its value for a scalar or json and `produced` for media
  or a value over 10 000 characters. An input the pipeline no longer has, or
  has with another type, is left out, and an output whose value is no longer
  of its type gets `produced`. Nothing is stored. A Launch still running, or
  of no Project, answers 400; a Project the user can't open 404, a Team
  viewer 403, and a non-admin 403 when the Project is locked.
- Test Runs (ADR 0040) live under `/api/projects/:project/test-runs`.
  `POST` starts one and needs `launch` (a Team viewer gets 403, anyone else
  who can't open the Project 404): `{}` runs every Test Case (`full: true`),
  `{ case }` one (`full: false`, 404 when the Project has no such case).
  Its target is the saved Project, or with `draft` (a Draft's `_id`,
  `<prefix>/<slug>` or `<slug>`) that Deploy Draft of the Project: 404 when
  the Project has no Draft there, and 400 for an API Token, as a Draft is
  tested in Piper only (ADR 0021). A run on a Draft launches the Draft's
  frozen pipeline, launch request and Environment with the case's inputs
  over them, under the Draft's strict inputs, and its Launches name no
  `deploy`. It answers the run with its Launches started: `{ _id, project,
  target, draft?, full, status, startedAt, startedBy: { _id }, finishedAt?,
  results }`, `target` being `canvas` or `draft:<_id>` and `draft` being
  `{ prefix, slug, draftedAt }` of the Draft as it was: a Draft saved again
  since has another `draftedAt`, and its earlier runs stay. `status` is
  `running`, `passed`, `failed` or `stopped`. A Project without cases answers 400, and
  a second run of the target while one is running 409. Each result is `{ case, name,
  inputs, checks, launch?, status, checkResults?, error?, problems?,
  finishedAt? }`: a case that doesn't fit the pipeline is `failed` with
  `problems` and no `launch`, as is one whose input names a file of the
  assets bucket whose Asset was deleted; a `checkResults` entry is `{ output, kind,
  expected?, passed, actual?, cut? }`, `actual` being the output's value
  (json as text, cut to 10,000 characters with `cut: true`), absent for
  files and for an output with no value. `GET` lists the runs newest first
  (keyset `cursor`, `limit` 1–100, 20 by default; `target` narrows them to
  one target), each result holding only
  `case`, `name`, `launch`, `status` and `finishedAt`; `GET /:_id` reads one
  in full; both need `view`. `POST /:_id/stop` needs `launch`: it stops a
  running run (its open cases become `stopped`, their Launches are
  interrupted) and answers the run; a run that already ended is answered
  unchanged. A target keeps its 5 newest runs. A Launch of a case has
  `calledVia: "test"`.
- `GET /api/projects?team=<id>` lists only that Team's projects and
  `team=personal` only those without a Team, both within the caller's own and
  Team projects.
- A project patch writes only over the revision it was sent for
  (`updateOne({ _id, revision })`): a save from an older revision, also when
  another save from the same revision wins the race, answers 400
  `Version on sever is more fresh version <revision>`; a project deleted in
  between answers 404.
- Each delta of a project patch (`pipeline`, `launchRequest`,
  `environment`) is a jsondiffpatch delta, an object or array; any other value
  answers 400 before anything is read or written.
- A project patch answers with what it stored, the base of the client's next
  delta (#638): `revision`, `updatedBy`, `updatedAt` and each field written.
  These are `title`, `tags` and `pipeline` for a pipeline delta,
  `launchRequest` for its delta, and `environment` for its delta or when a
  new pipeline pruned it. The Environment is shown as
  `GET /api/projects/:_id` shows it, with Secret Variables as placeholders.
  Fields the patch left alone are absent.
- Project titles are unique per owner, compared without case
  (`packages/projects/titles.ts`, the unique `owner_title_unique` index on
  `createdBy._id` and `title`), also within a Team, so two members may each
  own a Team project with the same title. An admin's rename is checked
  against the project owner's titles. A title
  is saved without outer spaces and has 5 to 160 characters. Creating a
  project with a taken title, or renaming its Pipeline (the `name` becomes
  the title) to one, answers 409 `A project with this title already exists`
  as text. A rename or import whose trimmed name is out of range answers 400
  `Project title must have 5 to 160 characters`.
- Two routes import a Pipeline as a new private Project owned by
  the caller, titled with the Pipeline's `name`; when another project of the
  caller has that title, the import takes the first free `<name> (n)` from 2
  on. Both take `{ yaml }`: a
  Pipeline as YAML (or a URL to one), optionally followed by a line `------`
  and the Launch request as JSON. The separator line may carry trailing spaces
  and Windows line endings, and an empty Launch request after it imports as
  empty. Unparseable YAML ("Pipeline YAML is invalid"), Launch request JSON
  ("Launch request JSON is invalid"), a URL that can't be loaded ("Pipeline
  can't be loaded from the URL"; the reason is never told: a URL that redirects,
  answers more than 2 MB or takes over 10 seconds counts as one) and a document
  failing its schema ("Pipeline schema invalid", "Launch request schema
  invalid") are DataErrors, answered with 400. A schema failure, and a parse
  failure of pasted text, send `{ message, details }`, `details` being a list
  of strings; text fetched from a URL is never quoted back, so its parse
  failures and an unloadable URL send the message as plain text.
- `POST /api/pipelines/import` is for Editors and admins; anyone else gets 400
  `You aren't editor`. It takes a Pipeline in the current format and stores its
  Nodes as they are, dropping the `sign` an older export carried. A Pipeline
  with its own `script` is refused with 400 `You can't edit pipeline script`
  unless an admin imports it.
- `POST /api/pipelines/import/v1` is admin-only (`You aren't admin`). It takes
  a Pipeline copied from Piper v1 and brings each Node to what this Piper runs:

  - A Node from a Node Package (`package` set) is replaced by the installed
    Node Definition with the same `package` and `_id`, else its Node key, else
    the v1 id it was renamed from (`ask_llm_artworks` → `ask_llm_agent`). The
    Definition must have every input and output the Node's Flows use. When
    the Definition its name stands for lacks some, the one Definition of the
    same package that has them all is taken, with a warning naming both (a v1
    Node edited from a catalog Node, e.g. a QWEN Edit node kept under the key
    `generate_image`); none or several is a problem, and a name that stands
    for no Definition is never matched by ports. It takes the Definition's
    script, ports, Environment and `isolated` mark and keeps `arrange`.
  - A Node its user wrote (no `package`, no matching Definition) or one
    already marked `source: "script"` becomes a Script Node with no
    Environment (the v1 importer still drops it). A Piper v1 script keeps its code behind a prelude defining
    v1's `DEFINITIONS`, `httpClient`, `download`, `Buffer`, `nested`, `env`,
    `message` and `require`; `nested.run` asks for a Child Launch of the
    Deploy whose slug it names, and `nested.state` reads it from `children`
    once the child finished. `env` holds no Variables, `message()` writes to
    the Node's log, and `require()` fails the Node with a FATAL_ERROR naming
    the module; a script that requires one starts with a comment saying to
    rewrite it.
  - Every input a Flow reaches is marked `featured`: a Flow attaches only to
    an input on the Node's card (the editor features such an input itself, and
    hiding an input drops its Flows).

  Nothing is saved when any Node can't be brought over (no matching
  Definition, a Definition missing a used port, published code in a Script
  Node, or a v1 script without an exported `run`): the import answers a
  DataError "Pipeline can't be imported" whose `details` list every problem.
  Otherwise it answers the new Project with `warnings`: a Node brought onto
  another Definition by its ports, and each Script Node that needs work before
  it runs (a `require`; Environment reads, naming the Variables the script
  reads by name or its Node declared, which come back empty; `message()`
  calls); `[]` when there are none. Stand-ins for `env`, `message` and
  `require` are left out when the script declares that name itself.

- Reading projects serializes nested maps and dates and omits unexposed fields.
  Environment strings of Secret Variables are returned as `[encrypted]`; the
  Visible Variables named in `environment.visible` are returned in clear, and
  booleans and numbers retain their values. A missing `visible` means every
  string Variable is secret.
- On every Environment write (`PUT /api/environment` and the project `environment` PATCH delta), `[encrypted]` and Piper v1's
  `[hidden]` are placeholders, never values: they keep the stored value, and a
  name with no stored value is dropped. `[hidden]` arrives when an Environment
  copied from a v1 Project's YAML page is pasted. Variables v1 named
  differently take their current names on both the stored and the sent side
  (`OPEN_PAAS_USER` → `ARTWORKS_USER`, `OPEN_PAAS_PASSWORD` →
  `ARTWORKS_PASSWORD`, `PAAS_BASE_URL` → `ARTWORKS_URL`); a Variable already
  set under the current name wins, unless it holds only a placeholder and a
  new value was sent under the v1 name. A v1 name in `visible` carries over
  only with its value, so it never reveals a secret kept under the current
  name.
- Visibility is written with the values: `PUT /api/environment` (admin) and
  the project `environment` PATCH delta replace `visible` when they carry it
  (a `PUT` without `visible` keeps the stored list). A Secret Variable made
  visible without a new value is removed, so a stored secret is never
  revealed. Only names of string Variables stay in `visible`.
- The Global Environment (`/api/environment`) is read with `GET` by any
  logged-in user, masked as above. `PUT` (merge; `[encrypted]` keeps the
  stored value), `DELETE /api/environment/:key` (204, also when nothing is
  stored) and `POST /api/environment/:key/rename` with `{ name }` (moves the
  value and its visibility; 400 for a name that isn't
  `^[A-Za-z_][A-Za-z0-9_]*$` or that another variable already has, 404 when
  `:key` isn't stored) require an admin; anyone else gets 400. Removing a
  variable also removes it from `visible`.
- The project `environment` may carry `bindings`, a map from a Project Variable
  name to the Global Variable name it is read from when that differs (a Bound
  Variable); a name with neither an own value nor a binding reads the Global
  Variable of the same name. The project `environment` PATCH delta answers 400
  when either name isn't `^[A-Za-z_][A-Za-z0-9_]*$`, and drops the own value
  and the `visible` entry of every bound variable; empty `bindings` are
  omitted. Any project PATCH that carries `pipeline` or `environment` drops
  own values, bindings and `visible` entries of names no node of the
  resulting pipeline declares. At launch a bound variable is read only under
  the bound name and stays unset when the Global Environment lacks it; this
  holds for every launch (owner, admin, Deploy, Child Launch).
- Launching merges the saved launch request with the request body and runs model
  validation before initializing/scheduling the launch. Falsy inputs survive the
  HTTP-to-model-to-Redis path. Responses omit the pipeline and include the merged
  request and launching user's ID.
- A pipeline input, Node input or Node output set to `null` in a launch request
  is no value, and the default does not apply. This holds on every HTTP launch
  path: a Project launch, a Deploy launch, a Test Run on a Deploy Draft and a Child
  Launch. The Playground sends `null` for an empty or cleared field. An MCP tool
  call drops `null` arguments instead, so there the default applies, except to
  a required input of a strict Deploy (below).
  `backend/schemas/launch-request.json` accepts `null` and `options.bucket`
  (`artefacts`, `outputs` or `null`), and a Node entry with only `outputs`: the
  editor stores one when it caches the outputs of a Node without own values. It
  runs when a Project is created, cloned or imported; launches and Project
  patches don't run it.
- A caller of a Deploy frozen with `strictInputs` (every one since ADR 0037)
  must send its required pipeline inputs: a missing or `null` one is a 400,
  `{ message: "Missing required inputs: <ids>", details: { missing: [<id>, …] } }`,
  and nothing starts. `false`, `0` and `""` are values. It holds for a Deploy
  launch, a Test Run on a Draft, a Child Launch and an MCP tool call, which answers the
  message as an error result. `GET /api/deploys/[:prefix/]:slug/sockets` leaves
  the default out of those inputs.
- Successful value responses receive the production no-cache headers. Objects
  become JSON; `null`, numeric zero, and empty-string handler results return 204.
  Handlers may send their own response and return `undefined`.

## Users and current user

| Endpoint                              | Requirement                                | Successful status  |
| ------------------------------------- | ------------------------------------------ | ------------------ |
| `POST /api/login`                     | Password on; email                         | 200                |
| `POST /api/signup/confirm`            | Password and signup on; captcha            | 204                |
| `POST /api/signup`                    | Password and signup on; emailed code       | 200                |
| `GET /api/me/api-tokens`              | Logged-in user; `user-token` only          | 200                |
| `POST /api/me/api-tokens`             | Logged-in user; `user-token` only          | 200                |
| `DELETE /api/me/api-tokens/:_id`      | `user-token` only; 404 if not theirs       | 204                |
| `GET /api/me`                         | Logged-in user                             | 200                |
| `GET /api/me/counts`                  | Logged-in user                             | 200                |
| `PATCH /api/me`                       | Logged-in user                             | 200                |
| `POST /api/me/change-password`        | Logged-in user; password on                | 204                |
| `POST /api/me/identities/oidc/link`   | Logged-in user; SSO on                     | 204                |
| `DELETE /api/me/identities/:provider` | Logged-in user; 404 if not connected       | 204                |
| `GET /api/users/:_id`                 | Logged-in user                             | 200, 204 if absent |
| `GET /api/users`                      | Admin; optional `limit` 1–100 (default 30) | 200/400            |
| `POST /api/users`                     | Admin                                      | 200                |
| `PATCH /api/users/:_id`               | Admin                                      | 200                |
| `DELETE /api/users/:_id`              | Admin; 404 if absent                       | 204                |

- "Password on", "signup on" and "SSO on" are the auth settings
  (`GET /api/settings/auth`, ADR 0014). A route refused by them answers 400
  with `details.code` `password_disabled`, `signup_disabled` or
  `sso_disabled`. Disconnecting `oidc` is also refused while password is off.
- Login returns `Email or password is incorrect` (400) for both unknown users
  and wrong passwords, and `You need to reset your password` for users without
  one. Passwords must be 6–20 characters before users are read.
- Signup requires the code stored by `/api/signup/confirm` (5-minute TTL),
  rejects `+` addresses and addresses the external verifier does not report as
  `VALID`, and stores a bcrypt hash. It also requires a display `name`,
  checked like a rename before the code is read.
- `POST /api/me/api-tokens` takes `{ name, expiresAt }`: `name` is trimmed to
  1–64 characters (not unique), `expiresAt` is a date in the next year or
  `null` for never. It answers with the record and `token`, which is in this
  response only; only its SHA-256 is stored. A user holds at most 20 tokens
  that have not expired, and the next one answers 400. `GET` lists the
  caller's tokens that have not expired, newest first: `_id`, `name`, `hint`
  (`pip_<id>_`), `createdAt`, `expiresAt` and, once used, `lastUsedAt`.
  Deleting a user deletes their tokens. These routes refuse a request
  authenticated by an API token (400), so a leaked token can't mint a
  replacement that outlives its revocation.
- `/api/me` and the auth middleware load users without password hashes. Password
  changes require 6–32 characters, update only the current user's hash, and do
  not ask for the current password, so users created through single sign-on
  can set one.
- User IDs are opaque (#592): a new account gets `_id` = 10 random lowercase
  hex characters, and users sign in by email (or single sign-on), never by
  `_id`. Each user has a Deploy `prefix` (unique): a user migrated from the
  old login IDs keeps that login, so their Deploy and MCP URLs stay, and a new
  one gets their `_id`. A non-admin claims new Deploy addresses under their
  `prefix` or none; a Deploy then belongs to its Project (ADR 0022). Tokens resolve by `_id` only: user and API tokens issued before
  the migration, which name the old login, were accepted for a grace period
  and are refused since #593.
- `/api/me` adds `name`, `prefix`, `identities` (connected single sign-on
  accounts, only those of the configured issuer) and `hasPassword`.
- `GET /api/me/counts` answers the numbers of the main menu (#1135) as
  `{ projects, drafts }`: the Projects the user may open, as `GET
  /api/projects` lists them, and, for admins only, the Deploy Drafts awaiting
  publish across every Project. For anyone else `drafts` is left out.
- `PATCH /api/me` takes `{ name }` and changes only the current user's display
  name, returning `{ _id, name }`. The name is trimmed and checked against
  `name` of the user schema (1–64 characters, no control characters, not
  unique); an invalid one answers 400 `Name invalid`. A new account starts with
  the signup name, the single sign-on `name` claim or the email's local part;
  an admin-created one without a name starts with the email's local part. Admin
  creation ignores any `_id` and `prefix` sent and generates them.
- Projects (list, get and the Project a pipeline import answers, the v1 import
  with `warnings` beside its fields), project comments and launches (list and get) carry
  `createdBy`, `updatedBy` and `launchedBy` as `{ _id, name }`: records store
  only the `_id`, and the current name is looked up on read (`withUserNames`),
  so a rename shows everywhere at once. No other user field, such as the email, is added.
  The auth settings (`GET` and `PUT /api/settings/auth`) carry `updatedBy` the
  same way; its `_id` is `cli` for the break-glass command and `env` for the
  seed, without a name.
- `/api/me/identities/oidc/link` answers 204 and sets a single-use ticket
  (Redis, 5 minutes) as the HttpOnly cookie `oidc_link`; the browser then
  opens `/oauth/oidc?link` to connect an account (see `docs/sso.md`). With
  SSO off it answers 400 `Single sign-on is disabled`. Disconnecting is refused (400) when the user would be
  left without a password or another identity.
- Admin user creation and updates use the production user schema
  (`User schema invalid`, unknown fields rejected); duplicate users report
  `User exists`. Non-admins, including users with the editor role, get 400.
- A user's `roles` are `admin` and `editor`.
- Deleting a user also removes their ID from the `members` and `viewers` of
  every Team.
- The user list answers a bare array of the newest 30 users, or `limit=<n>`
  of them (an integer from 1 to 100, else 400); `cursor=<c>`, the `cursor` of
  the last one (26 characters of `[A-Za-z0-9]`, else 400), answers those older
  than it, and a page shorter than its size is the last one (ADR 0028). It is
  sorted by `cursor`, a ULID made when the user was created, on the index
  `cursor_desc` (migration `000038`). `search` matches the email on every
  page. `ids=a,b,c` (at most 100 non-empty IDs, otherwise 400) returns just
  those users in one answer, ignoring `cursor` and a valid `limit`; `search`
  still applies. Unknown IDs are left out. The Teams page asks for
  its members' and viewers' users this way.

Signup requires a pending confirmation code, and signup responses, signup
tokens, and admin user updates never include password hashes. Admin user search
matches the text literally.

## Settings

| Endpoint                                  | Requirement | Successful status |
| ----------------------------------------- | ----------- | ----------------- |
| `GET /api/settings/auth`                  | Admin       | 200               |
| `PUT /api/settings/auth`                  | Admin       | 200               |
| `POST /api/settings/auth/test-connection` | Admin       | 200               |
| `GET /api/settings/launches`              | Admin       | 200               |
| `PUT /api/settings/launches`              | Admin       | 200               |

- `GET` answers `password`, `signup`, `ssoCreateAccounts`, `sso` (`enabled`,
  `issuer`, `clientId`, `clientSecretSet`, `label`), `redirectUri`,
  `updatedAt`, `updatedBy` (`{ _id, name }`, see the user names above; no
  `name` for `cli`, `env` or a deleted user) and `lockout`, counted against the configured
  issuer: `ssoOnly` counts users with an OIDC identity and no password,
  `passwordOnly` users with a password and no OIDC identity, `ssoLinked`
  users who must link again if the issuer changes, and `ssoStale` users whose
  OIDC identities match no issuer. The client secret itself is never
  answered.
- `PUT` takes `password`, `signup`, `ssoCreateAccounts` and `sso` (`enabled`,
  `issuer`, `clientId`, `label` and an optional new `clientSecret`; without it
  the stored one is kept) and answers like `GET`. An empty label becomes
  `SSO`. It refuses with 400 and `details.code`: `no_sign_in_method` (both
  off), `admin_without_sso` (password off while the acting admin has no OIDC
  identity), `sso_incomplete` (SSO on without issuer, client ID or secret),
  `sso_discovery_failed` (SSO turned on, or issuer or client changed, and
  discovery fails). A change is published on `settings:changed`.
- `test-connection` takes `issuer`, `clientId` and an optional `clientSecret`
  (the stored one otherwise), runs discovery and answers
  `{ ok: true, issuer }` or `{ ok: false, error }`.
- `GET /api/settings/launches` answers the Launch retention (ADR 0024):
  `keepDays` (1–90, 7 by default), `deletable`, `updatedAt` and `updatedBy`
  (`{ _id, name }` for an admin; `{ _id: "env" }` without a name for the seed
  from `MAX_STORE_LAUNCH_DAYS`).
  `deletable` counts the ended Launches launched more than `?keepDays=` days
  ago (the stored value without it): what the next cleanup would delete.
  A `keepDays` outside 1–90 or not a whole number answers 400. `PUT` takes
  `{ keepDays }`, validated the same way, and answers like `GET` for the new
  value.
  The same document holds `keepTestRuns` (1–50, 5 by default, ADR 0040): how
  many Test Runs each target keeps, the saved Project and each Deploy Draft
  apart. `GET` answers it with `deletableTestRuns`, the ended runs that
  keeping `?keepTestRuns=` per target (the stored value without it) would
  delete now. `PUT` takes it beside `keepDays`; left out, the stored count
  stays. A lower count deletes the runs beyond it at once, a new Test Run
  those of its own target. A run in progress stays, and so does the newest
  full run that wasn't stopped, which the publish gate reads.

## Teams

Teams group users who share Projects (ADR 0012): members use them, viewers
only read them (ADR 0030). Only admins manage them.

| Endpoint                 | Requirement                            | Successful status |
| ------------------------ | -------------------------------------- | ----------------- |
| `GET /api/teams`         | Logged-in user                         | 200               |
| `GET /api/teams/:_id`    | Admin, member or viewer; 404 otherwise | 200               |
| `POST /api/teams`        | Admin                                  | 200               |
| `PATCH /api/teams/:_id`  | Admin; 404 if absent                   | 200               |
| `DELETE /api/teams/:_id` | Admin; 404 if absent                   | 204               |

- A Team is `{ _id, name, members, viewers, createdAt, createdBy: { _id } }`;
  `members` and `viewers` are user IDs. A Team saved before viewers existed
  has no `viewers`.
- The list returns every Team to admins and only the Teams the caller is a
  member or viewer of to other users, sorted by name without case.
- Create takes `{ name, members?, viewers? }`, update takes `name`, `members`
  and/or `viewers` and keeps fields left out; both return the saved Team. The
  name is saved without outer spaces and has 1 to 100 characters; members and
  viewers are deduplicated. A user in both lists, as sent or with the stored
  list left out, answers 400 `Users can't be both members and viewers: <ids>`. An
  update that sends one list writes it only while the stored other list
  holds none of its users; otherwise it answers 409 `The team changed
meanwhile: reload it`. Names
  are unique without case (`teams.name_unique` index): a taken name answers
  409 `A team with this name already exists`, unknown user IDs answer 400
  `Unknown users: <ids>`. Non-admins, including users with the editor role, get 400.
- Deleting a Team unsets `team` on its Projects, which become personal again.

## Error mapping

| Error                  | HTTP behavior                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `DataError`            | 400; message and exposed details, or plain message when it has no details           |
| `UnauthorizedError`    | 401 with message                                                                    |
| `NotFoundError`        | 404 with message                                                                    |
| `ConflictError`        | 409 with message (`backend/types/errors.ts`)                                        |
| `TooManyRequestsError` | 429 with message                                                                    |
| `PenTestingError`      | Existing 302 redirect                                                               |
| Unexpected error       | Reported to Sentry; 500 with `SERVICE_OFFLINE\|Our service temporarily unavailable` |
