import type { BrowserContext, Route } from "@playwright/test";
import Ajv from "ajv";
import { patch } from "jsondiffpatch/with-text-diffs";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  authSettingsPlain,
  launchSettingsPlain,
  authorizationPlain,
  patchResponsePlain,
  Plain,
  projectAPlain,
  teamPlain,
  USER_IDS,
  userPlain,
  UserKind,
} from "../../fixtures/plain";

/**
 * Stateful per-test HTTP fixture for `/api/**`. Each handler mirrors one
 * backend route (cited inline) closely enough that the frontend cannot pass
 * against a shape the real backend never produces. Requests that no handler
 * claims are answered with 501 and recorded in `unhandled`; the test fixture
 * fails the test when that list is not empty.
 */

const SCHEMAS = JSON.parse(
  readFileSync(
    path.resolve(import.meta.dirname, "../../../src/schemas/compiled.json"),
    "utf-8",
  ),
) as { pipeline: object };

const ajv = new Ajv({ strict: false, allErrors: false });
for (const format of ["number", "url", "textarea"]) {
  ajv.addFormat(format, () => true);
}
const validatePipeline = ajv.compile(SCHEMAS.pipeline);

export type ApiCall = {
  method: string;
  path: string;
  /** The query string, as `URLSearchParams` reads it. */
  query: URLSearchParams;
  body: unknown;
  status: number;
};

export type Reply = {
  status: number;
  json?: unknown;
  text?: string;
  /** A file answered as an attachment, like the export routes. */
  file?: { name: string; contentType: string; body: string };
};

/** The headers of a `file` reply, as express's `res.attachment` sets them. */
export function fileHeaders({ name, contentType }: NonNullable<Reply["file"]>) {
  return {
    "content-type": contentType,
    "content-disposition": `attachment; filename="${name}"`,
  };
}

type Handler = (args: {
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  user: Plain | null;
}) => Reply | Promise<Reply>;

type Override = {
  method: string;
  pattern: RegExp;
  reply: Reply;
  times: number;
};

export const CREDENTIALS = { identity: "owner@piper.test", password: "secret" };

const clone = <T>(value: T): T => structuredClone(value);

/**
 * Shows an Environment as the backend's `showProjectEnvironment` does: string
 * Variables become HIDDEN_STRING (consts/core.ts).
 */
function maskEnvironment(environment: Plain | undefined) {
  const variables = environment?.["variables"] as Plain | undefined;
  for (const key of Object.keys(variables || {})) {
    if (typeof variables[key] === "string") {
      variables[key] = "[encrypted]";
    }
  }
}

/** Text body like backend `handle()` sends for DataError without details. */
// backend/models/tag-color.ts TAG_COLORS
const TAG_COLORS = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "violet",
  "pink",
];

const dataError = (message: string): Reply => ({ status: 400, text: message });
/** backend/types/errors.ts ConflictError, answered as text with 409. */
const conflict = (message: string): Reply => ({ status: 409, text: message });
// PAGE_SIZE of backend/packages/projects/list-projects.ts
const PROJECTS_PAGE_SIZE = 20;
// the page of backend/packages/users/list-users.ts and assets/list-assets.ts
const USERS_PAGE_SIZE = 30;
const ASSETS_PAGE_SIZE = 30;
// the page of backend/packages/artefacts/list-artefacts.ts
const ARTEFACTS_PAGE_SIZE = 20;
// PAGE_SIZE of backend/packages/messages/list-messages.ts
const MESSAGES_PAGE_SIZE = 50;
// DRAFTS_PAGE_SIZE of backend/packages/deploy/drafts.ts
const DRAFTS_PAGE_SIZE = 20;

/**
 * A page of a list (ADR 0028): `limit` items (1–100, else 400; `size`
 * without it) after the one whose `cursor` is sent (a malformed one is a
 * 400). A cursor that names no listed item asks past the end. The cursor is
 * an item's `key` field, its `cursor` unless a list pages by its `_id`.
 */
function pageOf(
  items: Plain[],
  query: URLSearchParams,
  size: number,
  { key = "cursor", pattern = /^[A-Za-z0-9_]{1,64}$/ } = {},
): Plain[] | Reply {
  const cursor = query.get("cursor");
  const limit = Number(query.get("limit") ?? size);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return dataError("limit must be an integer from 1 to 100");
  }
  if (cursor !== null && !pattern.test(cursor)) {
    return dataError("cursor must be an item's cursor");
  }
  const at = items.findIndex((item) => item[key] === cursor);
  const from = !cursor ? 0 : at < 0 ? items.length : at + 1;
  return items.slice(from, from + limit);
}
const TITLE_TAKEN = "A project with this title already exists";
const TEAM_NAME_TAKEN = "A team with this name already exists";
/** Nothing of an Archived Project goes live, for admins too (ADR 0042). */
const ARCHIVED_DEPLOYS: Reply = {
  status: 403,
  text: "This project is archived: unarchive it to deploy it or publish a draft",
};
/** backend NotFoundError, answered as text with 404. */
const notFound = (): Reply => ({ status: 404, text: "Not found" });
/** A DataError with details, answered as `{ message, details }` with 400. */
const refused = (code: string, message: string): Reply => ({
  status: 400,
  json: { message, details: { code } },
});

/**
 * Stands in for OIDC discovery (backend/packages/oauth/oidc/discovery.ts):
 * an `https` issuer, or plain HTTP on localhost, works.
 */
function discover(issuer: string): string | null {
  let url: URL | null = null;
  try {
    url = new URL(issuer);
  } catch {
    // not a URL
  }
  if (
    !url ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "localhost")
    )
  ) {
    return "issuer must be an https URL";
  }
  return null;
}

/**
 * A user's own Deploy prefix (backend/packages/access/deploys.ts `ownPrefix`):
 * the old login of a user migrated to an opaque ID (#592), else their `_id`.
 */
const ownPrefix = (user: Plain): unknown => user["prefix"] ?? user["_id"];

/**
 * backend/packages/deploy/claim.ts `checkAddress` (ADR 0022): an address the
 * Project holds is its own; a new one is the user's own prefix or none, any
 * prefix for admins. The refusal, or null when the claim is allowed.
 */
function claimRefusal(
  user: Plain,
  project: string,
  held: Plain[],
  prefix: unknown,
  slug: unknown,
): Reply | null {
  const admin = (user["roles"] as string[]).includes("admin");
  // a short slug with "_" would take a prefixed address's `_id`
  const squats = !prefix && String(slug).includes("_");
  if (admin || (!prefix && !squats) || prefix === ownPrefix(user)) {
    return null;
  }
  const holds = held.some(
    (d) =>
      d["prefix"] === prefix &&
      d["slug"] === slug &&
      (d["project"] as Plain | undefined)?.["_id"] === project,
  );
  if (holds) {
    return null;
  }
  return dataError(
    squats
      ? `A short address can't contain «_»: only an admin can deploy at ${slug}`
      : `Only ${prefix} or an admin can deploy at ${prefix}/${slug}`,
  );
}

/** A Deploy's address, `prefix/slug` or `slug`; never its `_id` (ADR 0023). */
function addressOf({ prefix, slug }: Plain): string {
  return [prefix, slug].filter(Boolean).join("/");
}

/** A version as the Project's list shows it: no pipeline, no Project. */
function versionRow(version: Plain): Plain {
  const row = clone(version);
  delete row["pipeline"];
  delete row["project"];
  delete row["launchRequest"];
  delete row["environment"];
  return row;
}

/**
 * A version's inputs and outputs, as the sockets routes answer them
 * (backend/packages/deploy/deploy-sockets.ts): flows and arrange left out.
 */
function socketsOf(version: Plain): Plain {
  const pipeline = (version["pipeline"] ?? {}) as Plain;
  const strip = (sockets: unknown) =>
    Object.fromEntries(
      Object.entries((sockets ?? {}) as Record<string, Plain>).map(
        ([id, { flows: _flows, arrange: _arrange, ...rest }]) => [
          id,
          { ...rest, title: rest["title"] || id },
        ],
      ),
    );
  return {
    prefix: version["prefix"],
    slug: version["slug"],
    title: (version["project"] as Plain | undefined)?.["title"],
    deployedAt: version["deployedAt"],
    inputs: strip(pipeline["inputs"]),
    outputs: strip(pipeline["outputs"]),
  };
}

const ok = (json: unknown): Reply =>
  json === null ? { status: 204 } : { status: 200, json };

// a project's runs over the last 24 hours, varied by its position in the request
function runsSummaryOf(project: string, i: number): Plain | null {
  const variants = [
    {
      succeeded: 17,
      failed: 1,
      interrupted: 1,
      avgDurationMs: 199_000,
      p95DurationMs: 412_000,
    },
    {
      succeeded: 0,
      failed: 6,
      interrupted: 0,
      avgDurationMs: 12_000,
      p95DurationMs: 18_000,
    },
    null,
  ];
  const variant = variants[i % variants.length];
  if (variant === null) {
    return null;
  }

  const runs = variant.succeeded + variant.failed + variant.interrupted;
  return {
    project,
    runs,
    ...variant,
    successRate: variant.succeeded / runs,
    lastRunAt: "2026-11-30T10:00:00.000Z",
    sla: null,
  };
}

export class ApiFixture {
  readonly calls: ApiCall[] = [];
  readonly unhandled: string[] = [];

  /** Raw tag → palette colour, as backend/packages/projects/tag-colors.ts. */
  tagColors = new Map<string, string>();
  projects = new Map<string, Plain>([
    [projectAPlain()["_id"] as string, projectAPlain()],
  ]);
  /** Node catalog served by GET /api/nodes and GET /api/nodes/:id. */
  catalog: Plain[] = [catalogNode()];
  /**
   * Deploy versions (ADR 0023), newest first: each one of an address, which
   * answers with the one marked `current`.
   */
  deploys: Plain[] = [];
  private versionCount = 0;
  /** Deploy Drafts (ADR 0021), newest first, as the backend stores them. */
  drafts: Plain[] = [];
  /**
   * Deploys a Run Deploy node can use, as GET /api/deploys/:prefix/:slug/sockets
   * returns them (with `inputs` and `outputs`).
   */
  deployNodes: Plain[] = [];
  launches = new Map<string, Plain>();
  /** Numbers the Test Runs the fixture starts, for their ids. */
  private testRunSerial = 0;
  /** Redis-backed node state, keyed `launch/node`. */
  nodeStatus = new Map<string, Plain>();
  nodeOutputs = new Map<string, Plain>();
  /** A node's stored state, keyed `launch/node` (GET …/nodes/:node/state). */
  nodeState = new Map<string, Plain>();
  /** A node's queue jobs, keyed `launch/node` (GET …/nodes/:node/jobs). */
  nodeJobs = new Map<string, Plain[]>();
  /** Node Logs per launch, as GET /api/launches/:launch/logs returns them. */
  launchLogs = new Map<string, Plain>();
  /** Recorded runs of finished launches, as GET /api/launches/:id/run returns them. */
  launchRuns = new Map<string, Plain>();
  /**
   * Pipeline Messages served by GET /api/pipeline-messages, newest first like
   * the backend; one without a `cursor` gets its position as one.
   */
  pipelineMessages: Plain[] = [];
  readonly interrupted: string[] = [];
  /** Assets served by GET /api/assets, newest first like the backend. */
  assets: Plain[] = [];
  /** Test Cases of every Project, newest first like the backend. */
  testCases: Plain[] = [];
  // the Test Runs of Projects, newest first; a run started here ends at once
  // with `testVerdict` for each of its cases
  testRuns: Plain[] = [];
  testVerdict: "passed" | "failed" = "passed";
  /** Launch Artefacts served by GET /api/artefacts, newest first. */
  artefacts: Plain[] = [];
  /** Users served by GET /api/users, newest first like the backend. */
  users: Plain[] = (Object.keys(USER_IDS) as UserKind[]).map((k) =>
    userPlain(k),
  );
  teams = new Map<string, Plain>([[teamPlain()["_id"] as string, teamPlain()]]);
  private teamCount = 0;
  private userCount = 0;
  /**
   * The Global Environment of `GET /api/environment`, Secret values masked
   * as the backend sends them; null while none is stored.
   */
  globalEnvironment: Plain | null = null;
  /** `GET /api/settings/auth`; the admin has an SSO identity of its issuer. */
  authSettings: Plain = authSettingsPlain();
  /** Whether the admin has an OIDC identity under the stored issuer. */
  adminLinked = true;
  /** `GET /api/settings/launches`, with `deletable` for the stored days. */
  launchSettings: Plain = launchSettingsPlain();

  private revision = 1;
  private overrides: Override[] = [];
  private routes: [string, RegExp, Handler][] = [];

  constructor() {
    this.register();
  }

  /** Answers the next `times` matching requests with `reply` instead. */
  override(method: string, pattern: RegExp, reply: Reply, times = 1) {
    this.overrides.push({ method, pattern, reply, times });
  }

  on(method: string, pattern: string, handler: Handler) {
    const regex = new RegExp(
      "^" + pattern.replace(/:([a-zA-Z_]+)/g, "(?<$1>[^/]+)") + "$",
    );
    // Later registrations win, so tests can replace a default handler.
    this.routes.unshift([method, regex, handler]);
  }

  callsTo(method: string, pattern: RegExp): ApiCall[] {
    return this.calls.filter(
      (c) => c.method === method && pattern.test(c.path),
    );
  }

  async attach(context: BrowserContext) {
    await context.route("**/api/**", (route) => this.handle(route));
  }

  private userFor(token: string | undefined): Plain | null {
    const kind = (Object.keys(USER_IDS) as UserKind[]).find(
      (k) => authorizationPlain(k)["token"] === token,
    );
    // the stored user, so a rename shows in GET /api/me
    return kind
      ? clone(
          this.users.find((u) => u["_id"] === USER_IDS[kind]) ??
            userPlain(kind),
        )
      : null;
  }

  private async handle(route: Route) {
    const request = route.request();
    const reply = await this.respond(
      request.method(),
      new URL(request.url()),
      request.postData(),
      request.headers()["user-token"],
    );
    if (reply.file) {
      await route.fulfill({
        status: reply.status,
        headers: fileHeaders(reply.file),
        body: reply.file.body,
      });
    } else if (reply.json !== undefined) {
      await route.fulfill({ status: reply.status, json: reply.json });
    } else {
      await route.fulfill({
        status: reply.status,
        contentType: "text/plain",
        body: reply.text ?? "",
      });
    }
  }

  /** Answers one API request; transport-free so `serve.ts` can use it too. */
  async respond(
    method: string,
    url: URL,
    raw: string | null,
    token: string | undefined,
  ): Promise<Reply> {
    let body: unknown = raw;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      // text/plain bodies stay as strings
    }

    let reply: Reply | null = null;
    const override = this.overrides.find(
      (o) => o.method === method && o.pattern.test(url.pathname),
    );
    if (override) {
      override.times--;
      if (override.times <= 0) {
        this.overrides.splice(this.overrides.indexOf(override), 1);
      }
      reply = override.reply;
    } else {
      for (const [m, regex, handler] of this.routes) {
        const match = m === method ? regex.exec(url.pathname) : null;
        if (match) {
          reply = await handler({
            params: { ...match.groups },
            query: url.searchParams,
            body,
            user: this.userFor(token),
          });
          break;
        }
      }
    }

    if (!reply) {
      this.unhandled.push(`${method} ${url.pathname}${url.search}`);
      reply = { status: 501, text: "Unhandled by browser API fixture" };
    }

    this.calls.push({
      method,
      path: url.pathname,
      query: url.searchParams,
      body,
      status: reply.status,
    });
    return reply;
  }

  /**
   * Whether another project of the owner has the title, ignoring case like
   * the backend's per-owner unique index.
   */
  private titleTaken(title: string, owner: string, except?: string): boolean {
    return [...this.projects.values()].some(
      (p) =>
        p["_id"] !== except &&
        (p["createdBy"] as Plain)?.["_id"] === owner &&
        String(p["title"]).toLowerCase() === title.toLowerCase(),
    );
  }

  /**
   * A project as the backend reads it (packages/projects/teams.ts
   * withTeamNames): its Team with the current name, or none once deleted.
   */
  private withTeamName(project: Plain): Plain {
    const plain = clone(project);
    const team = this.teams.get((plain["team"] as Plain)?.["_id"] as string);
    if (team) {
      plain["team"] = { _id: team["_id"], name: team["name"] };
    } else {
      delete plain["team"];
    }
    return plain;
  }

  /** The refusal of a change to the tests of a Project, if any (ADR 0041). */
  private refuseTestChange(id: string, user: Plain): Reply | undefined {
    const denied = this.requireUser(user);
    if (denied) {
      return denied;
    }
    const project = this.projects.get(id);
    if (!project) {
      return undefined;
    }
    const access = this.accessFor(project, user);
    if (access["editTests"]) {
      return undefined;
    }
    return {
      status: 403,
      text: access["edit"]
        ? "This project is locked: only an admin can change its tests"
        : "You can only view this project",
    };
  }

  /**
   * The project's `access` for the user (backend/packages/access/projects.ts
   * projectsAccess, ADR 0030): nothing for a viewer of its Team, `remove` for
   * its owner and admins, admins only when locked. The fake API lets everyone
   * else open any project, so they get the rest.
   */
  private accessFor(project: Plain, user: Plain): Plain {
    const team = this.teams.get((project["team"] as Plain)?.["_id"] as string);
    const viewer = ((team?.["viewers"] ?? []) as string[]).includes(
      user["_id"] as string,
    );
    const admin = (user["roles"] as string[]).includes("admin");
    const owner =
      admin || (project["createdBy"] as Plain)?.["_id"] === user["_id"];
    const full = owner || !viewer;
    const unlocked = !project["lock"] || admin;
    return {
      edit: full,
      editTests: full && unlocked,
      editSla: full && unlocked,
      launch: full,
      draft: full,
      deploy: full && unlocked,
      undeploy: full,
      transfer: owner,
      remove: owner && unlocked,
      archive: full && unlocked,
      locked: full && !unlocked,
    };
  }

  /**
   * The Team a project is assigned to, as packages/projects/teams.ts
   * cleanProjectTeam stores it, or its DataError.
   */
  private cleanProjectTeam(user: Plain, team: unknown): Plain | null | Reply {
    if (team === null || team === undefined) {
      return null;
    }
    const _id = (team as Plain)["_id"];
    if (typeof _id !== "string" || _id.length === 0) {
      return dataError("Team must be an object with a team ID");
    }
    const found = this.teams.get(_id);
    if (!found) {
      return dataError("Unknown team");
    }
    const admin = (user["roles"] as string[]).includes("admin");
    if (
      !admin &&
      !(found["members"] as string[]).includes(user["_id"] as string)
    ) {
      return dataError("You aren't a member of this team");
    }
    return { _id };
  }

  private requireLockAdmin(user: Plain | null): Reply | null {
    return (
      this.requireUser(user) ??
      ((user["roles"] as string[]).includes("admin")
        ? null
        : { status: 403, text: "Only an admin can lock or unlock a project" })
    );
  }

  // tags only Archived Projects have are listed with `archived` (ADR 0042);
  // their colours are kept either way
  private availableTags(archived = true): string[] {
    const tags = [...this.projects.values()]
      .filter((p) => archived || !p["archive"])
      .flatMap((p) => (p["tags"] as string[] | undefined) ?? []);
    return [...new Set(tags)].filter(Boolean).sort();
  }

  private requireAdmin(user: Plain | null): Reply | null {
    // backend/utils/http.ts checkAdmin: DataError "You aren't admin".
    return (
      this.requireUser(user) ??
      ((user["roles"] as string[]).includes("admin")
        ? null
        : dataError("You aren't admin"))
    );
  }

  /**
   * A Team's name and members as backend/packages/teams/teams.ts cleans
   * them, or the DataError/ConflictError it answers.
   */
  private cleanTeam(body: Plain, except?: string): Plain | Reply {
    const cleaned: Plain = {};
    if (body["name"] !== undefined) {
      if (typeof body["name"] !== "string") {
        return dataError("Team name must be a string");
      }
      const name = body["name"].trim();
      if (name.length < 1 || name.length > 100) {
        return dataError("Team name must have 1 to 100 characters");
      }
      const taken = [...this.teams.values()].some(
        (t) =>
          t["_id"] !== except &&
          String(t["name"]).toLowerCase() === name.toLowerCase(),
      );
      if (taken) {
        return conflict(TEAM_NAME_TAKEN);
      }
      cleaned["name"] = name;
    }
    if (body["members"] !== undefined) {
      const members = [...new Set(body["members"] as string[])];
      const unknown = members.filter(
        (m) => !this.users.some((u) => u["_id"] === m),
      );
      if (unknown.length > 0) {
        return dataError(`Unknown users: ${unknown.join(", ")}`);
      }
      cleaned["members"] = members;
    }
    if (body["viewers"] !== undefined) {
      const viewers = [...new Set(body["viewers"] as string[])];
      const unknown = viewers.filter(
        (v) => !this.users.some((u) => u["_id"] === v),
      );
      if (unknown.length > 0) {
        return dataError(`Unknown users: ${unknown.join(", ")}`);
      }
      cleaned["viewers"] = viewers;
    }
    // backend/packages/teams/teams.ts checkMembersAndViewers
    const stored = except ? this.teams.get(except) : undefined;
    const members = (cleaned["members"] ??
      stored?.["members"] ??
      []) as string[];
    const viewers = (cleaned["viewers"] ??
      stored?.["viewers"] ??
      []) as string[];
    const both = viewers.filter((v) => members.includes(v));
    if (both.length > 0) {
      return dataError(
        `Users can't be both members and viewers: ${both.join(", ")}`,
      );
    }
    return cleaned;
  }

  private sortedTeams(): Plain[] {
    return [...this.teams.values()].sort((a, b) =>
      String(a["name"]).localeCompare(String(b["name"]), undefined, {
        sensitivity: "base",
      }),
    );
  }

  // backend/packages/launches/launch-status.ts: a stored launch's `status`,
  // `running` (active for 30 s more) when the test gave it none
  private statusOf(launch: Plain): Plain {
    const status = (launch["status"] as string | undefined) ?? "running";
    return {
      _id: launch["_id"],
      status,
      activeUntil:
        status === "running" || status === "stalled"
          ? new Date(Date.now() + 30_000).toISOString()
          : null,
    };
  }

  /**
   * Deploys a new version at its address (backend/packages/deploy, ADR
   * 0023): numbered after the address's last one and made current, then
   * the Project's `keepDeploys` drops the oldest.
   */
  private addVersion(version: Plain, user: Plain) {
    const address = addressOf(version);
    const last = Math.max(
      0,
      ...this.deploys
        .filter((d) => addressOf(d) === address)
        .map((d) => d["version"] as number),
    );
    this.versionCount += 1;
    const added: Plain = {
      ...version,
      _id: this.versionCount.toString(16).padStart(24, "0"),
      version: last + 1,
      deployedAt: new Date().toISOString(),
      deployedBy: { _id: user["_id"], name: user["name"] },
    };
    this.deploys.unshift(added);
    this.makeCurrent(added, user);
    this.keepVersions((version["project"] as Plain)["_id"] as string);
  }

  private makeCurrent(version: Plain, user: Plain) {
    const address = addressOf(version);
    for (const d of this.deploys.filter((d) => addressOf(d) === address)) {
      d["current"] = false;
      delete d["currentSince"];
      delete d["currentBy"];
    }
    Object.assign(version, {
      current: true,
      currentSince: new Date().toISOString(),
      currentBy: { _id: user["_id"], name: user["name"] },
    });
  }

  private versionOf(project: string, _id: string): Plain | undefined {
    return this.deploys.find(
      (d) => d["_id"] === _id && (d["project"] as Plain)["_id"] === project,
    );
  }

  /**
   * backend/packages/deploy/cleanup.ts: each address of the Project keeps
   * its current version and the newest others, `keepDeploys` in total.
   */
  private keepVersions(project: string) {
    const keep = this.projects.get(project)?.["keepDeploys"] as
      | number
      | null
      | undefined;
    if (!keep) {
      return;
    }
    // the current one takes a place; the others fill the rest, newest first
    const others = new Map<string, number>();
    this.deploys = this.deploys.filter((d) => {
      if ((d["project"] as Plain)["_id"] !== project || d["current"]) {
        return true;
      }
      const address = addressOf(d);
      const n = (others.get(address) ?? 0) + 1;
      others.set(address, n);
      return n <= keep - 1;
    });
  }

  /**
   * backend/packages/tests/gate.ts `draftTests`: what the Project's Test
   * Cases say about a Draft, from its latest full run that wasn't stopped;
   * null for a Project without cases.
   */
  private draftTests(draft: Plain): Plain | null {
    const project = (draft["project"] as Plain)["_id"];
    const cases = this.testCases.filter((c) => c["project"] === project);
    if (!cases.length) {
      return null;
    }
    // `testRuns` is kept newest first
    const run = this.testRuns.find(
      (r) =>
        r["target"] === `draft:${draft["_id"]}` &&
        r["full"] &&
        r["status"] !== "stopped",
    );
    if (!run) {
      return {
        status: "not-run",
        reason: "The tests were not run on this draft",
      };
    }
    const results = run["results"] as Plain[];
    const failed = results.filter((r) => r["status"] !== "passed");
    const of = {
      run: run["_id"],
      ranAt: run["startedAt"],
      passed: results.length - failed.length,
      total: results.length,
    };
    if ((run["draft"] as Plain)["draftedAt"] !== draft["draftedAt"]) {
      return {
        ...of,
        status: "stale",
        reason: "The draft was saved again after its last test run",
      };
    }
    if (run["status"] === "running") {
      return { ...of, status: "running", reason: "The tests are running" };
    }
    if (cases.some((c) => String(c["updatedAt"]) > String(run["startedAt"]))) {
      return {
        ...of,
        status: "stale",
        reason: "A test case was added or edited after the last test run",
      };
    }
    if (failed.length) {
      return {
        ...of,
        status: "failed",
        reason:
          failed.length === 1
            ? "1 test case failed"
            : `${failed.length} test cases failed`,
        failed: failed.slice(0, 10).map((r) => r["name"]),
      };
    }
    return { ...of, status: "passed" };
  }

  /**
   * backend/packages/tests/run-store.ts: each target keeps its newest
   * `keepTestRuns` runs, a run in progress and the newest full run that
   * ended without being stopped, which the publish gate reads. `testRuns` is
   * newest first.
   */
  private pruneTestRuns() {
    const keep = this.launchSettings["keepTestRuns"] as number;
    const seen = new Map<string, number>();
    const verdicts = new Set<string>();
    this.testRuns = this.testRuns.filter((r) => {
      const target = `${r["project"]} ${r["target"]}`;
      const n = seen.get(target) ?? 0;
      seen.set(target, n + 1);
      const verdict =
        !verdicts.has(target) &&
        r["full"] &&
        r["status"] !== "stopped" &&
        r["status"] !== "running";
      if (verdict) {
        verdicts.add(target);
      }
      return n < keep || verdict || r["status"] === "running";
    });
  }

  /** A Draft that is discarded or published takes its Test Runs with it. */
  private dropDraftRuns(draft: Plain) {
    this.testRuns = this.testRuns.filter(
      (r) => r["target"] !== `draft:${draft["_id"]}`,
    );
  }

  private requireUser(user: Plain | null): Reply | null {
    // backend/utils/roles.ts checkLogged: UnauthorizedError, text with 401.
    return user ? null : { status: 401, text: "You aren't logged" };
  }

  private register() {
    // backend/api/users/login.ts
    this.on("POST", "/api/login", ({ body }) => {
      const { identity, password } = body as Plain;
      if (
        identity !== CREDENTIALS.identity ||
        password !== CREDENTIALS.password
      ) {
        return dataError("Email or password is incorrect");
      }
      return ok(authorizationPlain("owner"));
    });

    // backend/api/me/get-me.ts: with the user's own Deploy prefix
    this.on(
      "GET",
      "/api/me",
      ({ user }) =>
        this.requireUser(user) ?? ok({ ...user, prefix: ownPrefix(user) }),
    );

    // backend/api/projects/list.ts: a bare array, a page of `limit` (1–100,
    // else 400; 20 without it) after the project whose `cursor` is sent (a
    // malformed one is a 400). The fixture pages in its stored order and
    // gives a project without a stored `cursor` its ID as one.
    // `group` picks one folder, `ungrouped=true` the projects outside any,
    // `team` one Team's projects or, as `personal`, those without a Team,
    // `search` part of the title in any case, `tags` (repeatable) the
    // projects having all of them
    this.on("GET", "/api/projects", ({ query, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const group = query.get("group");
      const ungrouped = query.get("ungrouped") === "true";
      const team = query.get("team");
      const search = query.get("search")?.toLowerCase();
      const tags = query.getAll("tags");
      // Archived Projects only when asked for (ADR 0042)
      const archived = query.get("archived") === "true";
      const projects = [...this.projects.values()]
        .filter((p) => archived || !p["archive"])
        .filter(
          (p) => !search || String(p["title"]).toLowerCase().includes(search),
        )
        .filter((p) =>
          group ? p["group"] === group : ungrouped ? !p["group"] : true,
        )
        .filter((p) => {
          const _id = (p["team"] as Plain)?.["_id"];
          return !team || (team === "personal" ? !_id : _id === team);
        })
        .filter((p) =>
          tags.every((tag) => ((p["tags"] as string[]) ?? []).includes(tag)),
        )
        .map(
          (p): Plain => ({
            cursor: p["_id"],
            ...this.withTeamName(p),
            access: this.accessFor(p, user),
          }),
        );
      const page = pageOf(projects, query, PROJECTS_PAGE_SIZE);
      return Array.isArray(page) ? ok(page) : page;
    });

    // backend/api/projects/add-project.ts: trims the title, validates its
    // length (schemas/project.json), refuses a taken one with 409
    // (packages/projects/titles.ts) and answers without the graph.
    this.on("POST", "/api/projects", ({ body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const request = body as Plain;
      const title = String(request["title"] ?? "").trim();
      if (title.length < 5 || title.length > 160) {
        return {
          status: 400,
          json: {
            message: "Project schema invalid",
            details: [
              title.length < 5
                ? "/title: must NOT have fewer than 5 characters"
                : "/title: must NOT have more than 160 characters",
            ],
          },
        };
      }
      if (this.titleTaken(title, user["_id"] as string)) {
        return conflict(TITLE_TAKEN);
      }
      const team = this.cleanProjectTeam(user, request["team"]);
      if (team && "status" in team) {
        return team as Reply;
      }
      const _id = `project_new_${++this.revision}`;
      const project: Plain = {
        _id,
        revision: `rev_${_id}`,
        createdAt: new Date().toISOString(),
        createdBy: { _id: user["_id"] },
        title,
        pipeline: request["pipeline"],
        launchRequest: request["launchRequest"],
        cursor: _id,
        ...(team ? { team } : {}),
      };
      this.projects.set(_id, project);
      const summary = this.withTeamName(project);
      delete summary["pipeline"];
      delete summary["launchRequest"];
      return ok({ ...summary, access: this.accessFor(project, user) });
    });

    // backend/api/projects/tags/list-available-tags.ts: distinct sorted tags
    this.on("GET", "/api/projects/tags/available", ({ user, query }) => {
      return (
        this.requireUser(user) ??
        ok(this.availableTags(query.get("archived") === "true"))
      );
    });

    // backend/api/projects/tags/tag-colors.ts: colours of the available tags
    this.on("GET", "/api/projects/tags/colors", ({ user }) => {
      const tags = new Set(this.availableTags());
      return (
        this.requireUser(user) ??
        ok(
          [...this.tagColors]
            .filter(([tag]) => tags.has(tag))
            .map(([tag, color]) => ({ tag, color })),
        )
      );
    });

    // backend/api/projects/tags/tag-colors.ts: editors set or reset one
    this.on("PUT", "/api/projects/tags/colors", ({ body, user }) => {
      const denied =
        this.requireUser(user) ??
        ((user["roles"] as string[]).some((r) =>
          ["admin", "editor"].includes(r),
        )
          ? null
          : dataError("You aren't editor"));
      if (denied) {
        return denied;
      }
      const { tag, color } = body as { tag: string; color: string | null };
      if (color !== null && !TAG_COLORS.includes(color)) {
        return dataError("Unknown tag colour");
      }
      if (!this.availableTags().includes(tag)) {
        return dataError("Unknown tag");
      }
      if (color === null) {
        this.tagColors.delete(tag);
      } else {
        this.tagColors.set(tag, color);
      }
      return ok({ tag, color });
    });

    // backend/api/projects/get-project.ts: matches `_id`, masks
    // string environment variables with HIDDEN_STRING (consts/core.ts).
    this.on("GET", "/api/projects/:id", ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const project = [...this.projects.values()].find(
        (p) => p["_id"] === params["id"],
      );
      if (!project) {
        return { status: 404, text: "Project not found" };
      }
      const plain = this.withTeamName(project);
      plain["access"] = this.accessFor(project, user);
      maskEnvironment(plain["environment"] as Plain);
      return ok(plain);
    });

    // backend/api/projects/export-project.ts: the Pipeline YAML, `------` and
    // the Launch request JSON, as `<title>.yaml`; 404 for an unknown project
    this.on("GET", "/api/projects/:id/export", ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const project = this.projects.get(params["id"]);
      if (!project) {
        return { status: 404, text: "Project not found" };
      }
      return {
        status: 200,
        file: {
          name: `${project["title"]}.yaml`,
          contentType: "text/yaml; charset=utf-8",
          body: `${JSON.stringify(project["pipeline"])}\n------\n${JSON.stringify(project["launchRequest"])}\n`,
        },
      };
    });

    // backend/api/projects/export-projects.ts: a zip of the Projects the
    // list's filters match. Registered after `:id` so the static path wins;
    // the body is a stand-in, as the browser only saves it.
    this.on("GET", "/api/projects/export", ({ user }) => {
      return (
        this.requireUser(user) ?? {
          status: 200,
          file: {
            name: "piper-projects-2026-01-02.zip",
            contentType: "application/zip",
            body: "zip",
          },
        }
      );
    });

    // backend/api/projects/groups/list-groups.ts: distinct sorted groups.
    // Registered after `:id` so the static path wins.
    this.on("GET", "/api/projects/groups", ({ user }) => {
      const groups = [...this.projects.values()].map(
        (p) => p["group"] as string | undefined,
      );
      return (
        this.requireUser(user) ??
        ok([...new Set(groups)].filter(Boolean).sort())
      );
    });

    // backend/api/projects/groups/list-group-counts.ts: projects per group,
    // sorted by group. Registered after `:id` so the static path wins.
    this.on("GET", "/api/projects/groups/counts", ({ user, query }) => {
      const counts = new Map<string, number>();
      const archived = query.get("archived") === "true";
      for (const p of this.projects.values()) {
        const group = p["group"] as string | undefined;
        if (group && (archived || !p["archive"])) {
          counts.set(group, (counts.get(group) ?? 0) + 1);
        }
      }
      return (
        this.requireUser(user) ??
        ok(
          [...counts.keys()]
            .sort()
            .map((group) => ({ group, count: counts.get(group) })),
        )
      );
    });

    // backend/api/projects/set-project-scope.ts: stores the Project's
    // concurrency Scope, or clears it with null (ADR 0034), and answers it.
    // Access is the deploy rule's; a locked Project only admins.
    this.on("POST", "/api/projects/:id/scope", ({ params, body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const project = this.projects.get(params["id"]);
      if (!project) {
        return notFound();
      }
      const admin = (user["roles"] as string[]).includes("admin");
      if (project["lock"] && !admin) {
        return {
          status: 403,
          text: "This project is locked: only an admin can deploy it, delete its live deploys or delete the project",
        };
      }
      const scope = (body as Plain)["scope"] as Plain | null;
      if (
        scope &&
        !(
          /^[a-z0-9_]{5,40}$/.test(String(scope["id"])) &&
          Number.isInteger(scope["maxConcurrent"]) &&
          (scope["maxConcurrent"] as number) >= 1
        )
      ) {
        return dataError("scope needs an id and a whole limit of at least 1");
      }
      const saved = scope
        ? { id: scope["id"], maxConcurrent: scope["maxConcurrent"] }
        : null;
      if (saved) {
        project["scope"] = saved;
      } else {
        delete project["scope"];
      }
      return { status: 200, json: { scope: saved } };
    });

    // backend/api/projects/update-project-settings.ts: stores the Folder;
    // `team` (owner or admin only, else 404) assigns a Team, null clears it,
    // left out or unchanged keeps it. Answers the changed fields only.
    this.on("POST", "/api/projects/:id/settings", ({ params, body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const project = this.projects.get(params["id"]);
      if (!project) {
        return notFound();
      }
      const request = body as Plain;
      const current = (project["team"] as Plain)?.["_id"] ?? null;
      const changesTeam =
        request["team"] !== undefined &&
        ((request["team"] as Plain)?.["_id"] ?? null) !== current;
      let team: Plain | null = null;
      if (changesTeam) {
        const owner = (project["createdBy"] as Plain)?.["_id"] === user["_id"];
        if (!owner && !(user["roles"] as string[]).includes("admin")) {
          return notFound();
        }
        const cleaned = this.cleanProjectTeam(user, request["team"]);
        if (cleaned && "status" in cleaned) {
          return cleaned as Reply;
        }
        team = cleaned;
      }
      const keep = request["keepDeploys"];
      if (
        keep !== undefined &&
        keep !== null &&
        !(Number.isInteger(keep) && (keep as number) >= 2)
      ) {
        return dataError(
          "keepDeploys must be null or an integer of at least 2",
        );
      }
      const sla = request["slaSeconds"];
      if (
        sla !== undefined &&
        sla !== null &&
        !(
          Number.isInteger(sla) &&
          (sla as number) >= 1 &&
          (sla as number) <= 86400
        )
      ) {
        return dataError("slaSeconds must be null or an integer of 1 to 86400");
      }
      if (
        sla !== undefined &&
        sla !== (project["slaSeconds"] ?? null) &&
        !this.accessFor(project, user)["editSla"]
      ) {
        return {
          status: 403,
          text: "This project is locked: only an admin can change its SLA",
        };
      }
      const group = (request["group"] as string | null)?.trim() || null;
      const update: Plain = {
        group,
        ...(sla !== undefined ? { slaSeconds: sla } : {}),
        ...(keep !== undefined ? { keepDeploys: keep } : {}),
        updatedBy: { _id: user["_id"] },
        updatedAt: new Date().toISOString(),
      };
      Object.assign(project, update);
      if (keep !== undefined) {
        this.keepVersions(params["id"]);
      }
      if (!changesTeam) {
        return ok(update);
      }
      if (!team) {
        delete project["team"];
        return ok({ ...update, team: null });
      }
      project["team"] = team;
      return ok({ ...update, team: this.withTeamName(project)["team"] });
    });

    // backend/packages/projects/lock-project.ts: a missing Project is 404 before
    // the role is checked; admins only (403 otherwise);
    // locking a locked Project keeps its first lock (ADR 0019).
    this.on("PUT", "/api/projects/:id/lock", ({ params, user }) => {
      const project = this.projects.get(params["id"]);
      if (user && !project) {
        return notFound();
      }
      const denied = this.requireLockAdmin(user);
      if (denied) {
        return denied;
      }
      project["lock"] ??= {
        createdBy: { _id: user["_id"], name: user["name"] },
        createdAt: new Date().toISOString(),
      };
      return ok(project["lock"]);
    });

    this.on("DELETE", "/api/projects/:id/lock", ({ params, user }) => {
      const project = this.projects.get(params["id"]);
      if (user && !project) {
        return notFound();
      }
      const denied = this.requireLockAdmin(user);
      if (denied) {
        return denied;
      }
      delete project["lock"];
      return ok(null);
    });

    // backend/packages/projects/archive-project.ts: whoever may deploy the
    // Project archives it, admins only while it is locked (ADR 0042);
    // archiving an Archived Project keeps its first archive. The Deploys it
    // switches off are the Project's addresses.
    const archiveDenied = (project: Plain | undefined, user: Plain) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      if (!project) {
        return notFound();
      }
      return this.accessFor(project, user)["archive"]
        ? null
        : {
            status: 403,
            text: "This project is locked: only an admin can archive or unarchive it",
          };
    };

    this.on("GET", "/api/projects/:id/archive", ({ params, user }) => {
      const project = this.projects.get(params["id"]);
      const addresses = new Set(
        this.deploys
          .filter(
            (d) =>
              (d["project"] as Plain | undefined)?.["_id"] === params["id"],
          )
          .map((d) => `${d["prefix"] ?? ""}/${d["slug"]}`),
      );
      return archiveDenied(project, user) ?? ok({ deploys: addresses.size });
    });

    this.on("PUT", "/api/projects/:id/archive", ({ params, user }) => {
      const project = this.projects.get(params["id"]);
      const denied = archiveDenied(project, user);
      if (denied) {
        return denied;
      }
      project["archive"] ??= {
        createdBy: { _id: user["_id"], name: user["name"] },
        createdAt: new Date().toISOString(),
      };
      return ok(project["archive"]);
    });

    this.on("DELETE", "/api/projects/:id/archive", ({ params, user }) => {
      const project = this.projects.get(params["id"]);
      const denied = archiveDenied(project, user);
      if (denied) {
        return denied;
      }
      delete project["archive"];
      return ok(null);
    });

    // backend/api/projects/check-node-updates.ts
    this.on("GET", "/api/projects/:id/check-node-updates", () =>
      ok({ updates: {} }),
    );

    // backend/api/projects/get-project-suggestions.ts
    this.on("GET", "/api/projects/:id/suggestions", () =>
      ok({ days: 7, suggestions: [] }),
    );

    // backend/api/projects/test-cases: the cases of the Project, newest
    // first; a saved case is stored as sent, without the backend's checks
    this.on(
      "GET",
      "/api/projects/:id/test-cases",
      ({ params, user }) =>
        this.requireUser(user) ??
        ok(clone(this.testCases.filter((c) => c["project"] === params["id"]))),
    );
    this.on("GET", "/api/projects/:id/test-cases/:case", ({ params, user }) => {
      const found = this.testCases.find(
        (c) => c["project"] === params["id"] && c["_id"] === params["case"],
      );
      return this.requireUser(user) ?? (found ? ok(clone(found)) : notFound());
    });
    this.on(
      "POST",
      "/api/projects/:id/test-cases",
      ({ params, body, user }) => {
        const denied = this.refuseTestChange(params["id"], user);
        if (denied) {
          return denied;
        }
        const stored: Plain = {
          ...(body as Plain),
          _id: `01JTESTCASE${String(this.testCases.length).padStart(15, "0")}`,
          project: params["id"],
          createdBy: { _id: user["_id"] },
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: new Date().toISOString(),
        };
        this.testCases.unshift(stored);
        return ok(clone(stored));
      },
    );
    this.on(
      "PUT",
      "/api/projects/:id/test-cases/:case",
      ({ params, body, user }) => {
        const denied = this.refuseTestChange(params["id"], user);
        if (denied) {
          return denied;
        }
        const index = this.testCases.findIndex(
          (c) => c["project"] === params["id"] && c["_id"] === params["case"],
        );
        if (index < 0) {
          return notFound();
        }
        const { _id, project, createdBy, createdAt } = this.testCases[index];
        this.testCases[index] = {
          ...(body as Plain),
          _id,
          project,
          createdBy,
          createdAt,
          updatedAt: new Date().toISOString(),
        };
        return ok(clone(this.testCases[index]));
      },
    );
    this.on(
      "DELETE",
      "/api/projects/:id/test-cases/:case",
      ({ params, user }) => {
        const denied = this.refuseTestChange(params["id"], user);
        if (denied) {
          return denied;
        }
        this.testCases = this.testCases.filter(
          (c) =>
            !(c["project"] === params["id"] && c["_id"] === params["case"]),
        );
        return ok(null);
      },
    );

    // backend/api/projects/test-runs: a run ends as soon as it starts, each
    // case with `testVerdict` and its Checks judged the same way
    this.on(
      "GET",
      "/api/projects/:id/test-runs",
      ({ params, query, user }) =>
        this.requireUser(user) ??
        ok(
          clone(
            this.testRuns.filter(
              (r) =>
                r["project"] === params["id"] &&
                (!query.get("target") || r["target"] === query.get("target")),
            ),
          ).map((run) => ({
            ...run,
            // the list sends the short form of each result
            results: (run["results"] as Plain[]).map(
              ({ case: id, name, launch, status, finishedAt }) => ({
                case: id,
                name,
                launch,
                status,
                finishedAt,
              }),
            ),
          })),
        ),
    );
    this.on("GET", "/api/projects/:id/test-runs/:run", ({ params, user }) => {
      const found = this.testRuns.find(
        (r) => r["project"] === params["id"] && r["_id"] === params["run"],
      );
      return this.requireUser(user) ?? (found ? ok(clone(found)) : notFound());
    });
    this.on("POST", "/api/projects/:id/test-runs", ({ params, body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const only = (body as Plain)?.["case"];
      const cases = this.testCases.filter(
        (c) => c["project"] === params["id"] && (!only || c["_id"] === only),
      );
      if (cases.length === 0) {
        return only
          ? notFound()
          : dataError("This project has no test cases to run");
      }
      const draftId = (body as Plain)?.["draft"];
      const draft = this.drafts.find(
        (d) =>
          d["_id"] === draftId &&
          (d["project"] as Plain)["_id"] === params["id"],
      );
      if (draftId && !draft) {
        return notFound();
      }
      const target = draft ? `draft:${draft["_id"]}` : "canvas";
      const running = this.testRuns.some(
        (r) =>
          r["project"] === params["id"] &&
          r["target"] === target &&
          r["status"] === "running",
      );
      if (running) {
        return conflict("A test run of this project is already in progress");
      }
      const passed = this.testVerdict === "passed";
      const now = new Date().toISOString();
      // not the list's length: pruning shortens it
      const serial = this.testRunSerial++;
      const run = {
        _id: `01JTESTRUN${String(serial).padStart(16, "0")}`,
        project: params["id"],
        target,
        ...(draft && {
          draft: {
            prefix: draft["prefix"] ?? null,
            slug: draft["slug"],
            draftedAt: draft["draftedAt"],
          },
        }),
        full: !only,
        status: this.testVerdict,
        startedAt: now,
        startedBy: { _id: user["_id"] },
        finishedAt: now,
        results: cases.map((c, i) => ({
          case: c["_id"],
          name: c["name"],
          inputs: c["inputs"],
          checks: c["checks"],
          launch: `launch_test_${serial}_${i}`,
          status: this.testVerdict,
          checkResults: ((c["checks"] as Plain[]) ?? []).map((check) => ({
            ...check,
            passed,
            ...(check["kind"] === "produced" ? {} : { actual: "A dog barks" }),
          })),
          ...(passed ? {} : { error: "Node failed" }),
          finishedAt: now,
        })),
      };
      this.testRuns.unshift(run);
      this.pruneTestRuns();
      return ok(clone(run));
    });
    this.on(
      "POST",
      "/api/projects/:id/test-runs/:run/stop",
      ({ params, user }) => {
        const found = this.testRuns.find(
          (r) => r["project"] === params["id"] && r["_id"] === params["run"],
        );
        if (found?.["status"] === "running") {
          const now = new Date().toISOString();
          found["status"] = "stopped";
          found["finishedAt"] = now;
          for (const result of found["results"] as Plain[]) {
            if (result["status"] === "running") {
              result["status"] = "stopped";
              result["finishedAt"] = now;
            }
          }
        }
        return (
          this.requireUser(user) ?? (found ? ok(clone(found)) : notFound())
        );
      },
    );

    // backend/api/projects/get-project-summary.ts
    this.on("GET", "/api/projects/:id/summary", () => ok({ comments: 0 }));

    // backend/api/projects/stats/list-projects-stats.ts: requested projects
    // take turns between a mostly successful mix, only failures and no runs
    // (no entry). Registered after `:id` so the static path wins.
    this.on(
      "GET",
      "/api/projects/stats",
      ({ query, user }) =>
        this.requireUser(user) ??
        ok(
          query
            .getAll("projects")
            .map((project, i) => runsSummaryOf(project, i))
            .filter((summary) => summary !== null),
        ),
    );

    // backend/api/assets: no folders, and pages of 30 of `assets` by `limit`
    // and `cursor`, as the projects list pages; an asset without a stored
    // `cursor` gets its ID as one. Tests fill `assets` or override the list.
    this.on(
      "GET",
      "/api/assets/folders",
      ({ user }) => this.requireUser(user) ?? ok([]),
    );
    this.on("GET", "/api/assets", ({ query, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const page = pageOf(
        this.assets.map((a): Plain => ({ cursor: a["_id"], ...a })),
        query,
        ASSETS_PAGE_SIZE,
      );
      return Array.isArray(page) ? ok(clone(page)) : page;
    });

    // backend/api/artefacts/list.ts: pages of 20 of `artefacts` by `limit`
    // and `cursor`, filtered by type, project, launch and node; an artefact
    // without a stored `cursor` gets its ID as one.
    this.on("GET", "/api/artefacts", ({ query, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const filters = ["type", "project", "launch", "node"]
        .map((key) => [key, query.get(key)] as const)
        .filter(([, value]) => value !== null);
      const page = pageOf(
        this.artefacts
          .filter((a) => filters.every(([key, value]) => a[key] === value))
          .map((a): Plain => ({ cursor: a["_id"], ...a })),
        query,
        ARTEFACTS_PAGE_SIZE,
      );
      return Array.isArray(page) ? ok(clone(page)) : page;
    });

    // backend/api/projects/stats/get-project-stats.ts: a period without runs.
    this.on(
      "GET",
      "/api/projects/:id/stats",
      ({ query, user }) =>
        this.requireUser(user) ??
        ok({
          period: query.get("period") ?? "30d",
          runs: 0,
          succeeded: 0,
          failed: 0,
          interrupted: 0,
          successRate: null,
          avgDurationMs: null,
          lastRunAt: null,
          p50DurationMs: null,
          p95DurationMs: null,
          maxDurationMs: null,
          avgQueuedMs: null,
          sla: null,
          daily: [],
          hourly: [],
          nodes: [],
          slaBreaches: [],
        }),
    );

    // backend/api/projects/stats/get-project-calls.ts: no nested calls.
    this.on(
      "GET",
      "/api/projects/:id/stats/calls",
      ({ query, user }) =>
        this.requireUser(user) ??
        ok({
          period: query.get("period") ?? "30d",
          nodes: [],
          calls: [],
        }),
    );

    // backend/api/projects/patch-project.ts
    this.on(
      "PATCH",
      "/api/projects/:id/patch/:revision",
      ({ params, body, user }) => {
        const denied = this.requireUser(user);
        if (denied) {
          return denied;
        }
        const project = this.projects.get(params["id"]);
        if (!project) {
          return { status: 404, text: "Not found" };
        }
        if (params["revision"] !== project["revision"]) {
          return dataError(
            `Version on sever is more fresh version ${project["revision"]}`,
          );
        }

        const request = body as Plain;
        const next = clone(project);
        if (request["pipeline"]) {
          patch(next["pipeline"], request["pipeline"] as never);
          if (!validatePipeline(next["pipeline"])) {
            return {
              status: 400,
              json: {
                message: "Pipeline schema invalid",
                details: (validatePipeline.errors || []).map((e) =>
                  [e.instancePath || e.schemaPath, e.message].join(": "),
                ),
              },
            };
          }
          next["title"] = String((next["pipeline"] as Plain)["name"]).trim();
          if (
            next["title"] !== project["title"] &&
            this.titleTaken(
              next["title"] as string,
              (project["createdBy"] as Plain)["_id"] as string,
              params["id"],
            )
          ) {
            return conflict(TITLE_TAKEN);
          }
        }
        const stored: Plain = request["pipeline"]
          ? {
              title: next["title"],
              tags: (next["pipeline"] as Plain)["tags"] ?? [],
              pipeline: next["pipeline"],
            }
          : {};
        for (const key of ["launchRequest", "environment"]) {
          if (request[key]) {
            next[key] ??=
              key === "launchRequest"
                ? { inputs: {}, nodes: {} }
                : { variables: {} };
            patch(next[key], request[key] as never);
            stored[key] = next[key];
          }
        }
        next["revision"] = `rev_${params["id"]}_${++this.revision}`;
        this.projects.set(params["id"], next);
        const answer = clone(stored);
        maskEnvironment(answer["environment"] as Plain);
        return ok(
          patchResponsePlain(next["revision"] as string, "owner", answer),
        );
      },
    );

    // backend/api/projects/launch-project.ts: merges the body over the stored
    // launch request and returns the launch without `pipeline`.
    this.on("POST", "/api/projects/:id/launch", ({ params, body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const project = this.projects.get(params["id"]);
      if (!project) {
        return { status: 404, text: "Not found" };
      }
      const request = body as Plain;
      const stored = project["launchRequest"] as Plain;
      const launchRequest = {
        ...stored,
        ...request,
        inputs: {
          ...(stored["inputs"] as Plain),
          ...(request["inputs"] as Plain),
        },
      };
      const outputs: Plain = {};
      const pipeline = project["pipeline"] as Plain;
      for (const [key, output] of Object.entries(
        (pipeline["outputs"] as Record<string, Plain>) || {},
      )) {
        outputs[key] = {
          type: output["type"],
          title: output["title"],
          order: output["order"],
        };
      }
      const _id = `launch_${this.launches.size + 1}`;
      const launch: Plain = {
        _id,
        launchedAt: new Date().toISOString(),
        launchedBy: { _id: user["_id"] },
        project: {
          _id: project["_id"],
          title: project["title"],
          createdBy: project["createdBy"],
        },
        launchRequest,
        inputs: {},
        outputs,
        comment: "UI call",
        cursor: _id,
      };
      this.launches.set(_id, { ...launch, pipeline: clone(pipeline) });
      return ok(launch);
    });

    // backend/api/launches/list.ts: own launches, newest first, each with
    // its status (see /api/launches/status below).
    this.on("GET", "/api/launches", ({ query, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      // Every listed launch fits on the first page: a cursor reads past it.
      if (query.get("cursor")) {
        return ok([]);
      }
      const project = query.get("project");
      // a Deploy's calls: launches that recorded "<prefix>/<slug>" or "<slug>"
      const deploy = query.get("deploy");
      const pathOf = (l: Plain) => {
        const d = l["deploy"] as Plain | undefined;
        return d && [d["prefix"], d["slug"]].filter(Boolean).join("/");
      };
      return ok(
        [...this.launches.values()]
          .reverse()
          .filter((l) => !project || (l["project"] as Plain)["_id"] === project)
          .filter((l) => !deploy || pathOf(l) === deploy)
          // Stored launches carry the cursor the next page reads past.
          .map(
            ({ pipeline, ...launch }) => (
              void pipeline,
              {
                cursor: launch["_id"],
                ...clone(launch),
                ...this.statusOf(launch),
              }
            ),
          ),
      );
    });

    // backend/api/launches/heartbeat.ts: null → 204
    this.on("GET", "/api/launches/:id/heartbeat", () => ok(null));
    // backend/api/launches/launch-run.ts: a launch_runs row, or null → 204
    this.on("GET", "/api/launches/:id/run", ({ params }) =>
      ok(clone(this.launchRuns.get(params["id"]) ?? null)),
    );

    // backend/api/launches/delete-launch.ts
    this.on("DELETE", "/api/launches/:id", ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      if (!this.launches.delete(params["id"])) {
        return { status: 404, text: "Not found" };
      }
      return ok(null);
    });

    // backend/api/launches/interrupt-launch.ts
    this.on("POST", "/api/launches/:id/interrupt", ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      if (!this.launches.has(params["id"])) {
        return { status: 404, text: "Not found" };
      }
      this.interrupted.push(params["id"]);
      return ok(null);
    });

    // backend/api/launches/nodes/node-{status,progress,outputs}.ts read Redis.
    this.on("GET", "/api/launches/:launch/:node/status", ({ params }) =>
      ok(this.nodeStatus.get(`${params["launch"]}/${params["node"]}`) ?? null),
    );
    this.on("GET", "/api/launches/:launch/:node/progress", () => ok(null));
    this.on("GET", "/api/launches/:launch/:node/outputs", ({ params }) =>
      ok(this.nodeOutputs.get(`${params["launch"]}/${params["node"]}`) ?? {}),
    );
    // backend/api/launches/nodes/node-inputs.ts
    this.on("GET", "/api/launches/:launch/:node/inputs", ({ params }) =>
      this.launches.has(params["launch"])
        ? ok({})
        : dataError("Launch is not found"),
    );

    // backend/api/launches/nodes/node-state.ts: the stored state, or null
    this.on("GET", "/api/launches/:launch/nodes/:node/state", ({ params }) =>
      ok(
        clone(
          this.nodeState.get(`${params["launch"]}/${params["node"]}`) ?? null,
        ),
      ),
    );
    // backend/api/launches/nodes/node-jobs.ts: newest finished first
    this.on("GET", "/api/launches/:launch/nodes/:node/jobs", ({ params }) =>
      this.launches.has(params["launch"])
        ? ok(
            clone(
              this.nodeJobs.get(`${params["launch"]}/${params["node"]}`) ?? [],
            ),
          )
        : dataError("Launch is not found"),
    );

    // backend/api/launches/launch-logs.ts: oldest first, `?node=` narrows
    this.on("GET", "/api/launches/:launch/logs", ({ params, query, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      if (!this.launches.has(params["launch"])) {
        return { status: 404, text: "Not found" };
      }
      const logs = this.launchLogs.get(params["launch"]) ?? {
        available: true,
        logs: [],
        dropped: {},
      };
      const node = query.get("node");
      return ok({
        ...clone(logs),
        logs: (logs["logs"] as Plain[]).filter(
          (log) => !node || log["node"] === node,
        ),
      });
    });

    // backend/api/messages/messages.ts: the messages of `launch` and/or
    // `project` (every one only for an admin), in pages of 50 by `limit` and
    // the opaque `cursor`, as the projects list pages
    this.on("GET", "/api/pipeline-messages", ({ query, user }) => {
      const launch = query.get("launch");
      const project = query.get("project");
      const denied =
        launch || project ? this.requireUser(user) : this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const page = pageOf(
        this.pipelineMessages
          .map((m, i): Plain => ({ cursor: `message_${i}`, ...m }))
          .filter(
            (m) =>
              (!launch || m["launch"] === launch) &&
              (!project || m["project"] === project),
          ),
        query,
        MESSAGES_PAGE_SIZE,
      );
      return Array.isArray(page) ? ok(clone(page)) : page;
    });

    // backend/packages/tests/from-launch.ts: a Test Case drafted from an
    // ended launch of a Project, of what the Project's pipeline has now
    this.on("GET", "/api/launches/:id/test-case", ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const launch = this.launches.get(params["id"]);
      const projectId = (launch?.["project"] as Plain | undefined)?.["_id"];
      const project = this.projects.get(projectId as string);
      if (launch && !projectId) {
        return dataError("This launch belongs to no project");
      }
      if (!launch || !project) {
        return { status: 404, text: "Not found" };
      }
      const refused = this.refuseTestChange(projectId as string, user);
      if (refused) {
        return refused;
      }
      if (
        !["done", "error", "interrupted"].includes(launch["status"] as string)
      ) {
        return dataError("This launch is still running");
      }
      const pipeline = project["pipeline"] as Plain;
      const empty = (value: unknown) =>
        value === undefined || value === null || value === "";
      const given = ((launch["launchRequest"] as Plain)?.["inputs"] ??
        {}) as Plain;
      const inputs = Object.fromEntries(
        Object.keys((pipeline["inputs"] ?? {}) as Plain)
          .filter((key) => !empty(given[key]))
          .map((key) => [key, given[key]]),
      );
      const produced = (launch["outputs"] ?? {}) as Record<string, Plain>;
      const checks = Object.entries(
        (pipeline["outputs"] ?? {}) as Record<string, Plain>,
      )
        .filter(([key]) => produced[key]?.["data"])
        .map(([key, { type }]) => {
          const value = (produced[key]["data"] as Plain)["value"];
          const scalar = ["string", "boolean", "integer", "float", "json"];
          return scalar.includes(type as string) && !empty(value)
            ? {
                output: key,
                kind: "equals",
                expected: type === "json" ? JSON.stringify(value) : value,
              }
            : { output: key, kind: "produced" };
        });
      return ok({ project: projectId, inputs, checks });
    });

    // backend/api/launches/get-launch.ts: a missing launch is 404
    // backend/api/launches/get-launch.ts: the project copy names the
    // Project's current Team and SLA
    this.on("GET", "/api/launches/:id", ({ params }) => {
      const launch = this.launches.get(params["id"]);
      if (!launch) {
        return { status: 404, text: "Not found" };
      }
      const plain = clone(launch);
      const copy = plain["project"] as Plain | undefined;
      const project = copy && this.projects.get(copy["_id"] as string);
      if (copy) {
        delete copy["team"];
        const team = project && this.withTeamName(project)["team"];
        if (team) {
          copy["team"] = team;
        }
        delete copy["slaSeconds"];
        if (project?.["slaSeconds"]) {
          copy["slaSeconds"] = project["slaSeconds"];
        }
      }
      return ok(plain);
    });

    // backend/api/launches/statuses.ts. Registered after /api/launches/:id:
    // the later route wins here, and `status` would read as a launch id.
    // A stored launch reads `running` until a test gives it a `status`.
    this.on("GET", "/api/launches/status", ({ query, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const ids = (query.get("ids") ?? "").split(",").filter(Boolean);
      return ok(
        ids.flatMap((id) => {
          const launch = this.launches.get(id);
          return launch ? [this.statusOf(launch)] : [];
        }),
      );
    });

    // backend/api/nodes/list.ts
    this.on("GET", "/api/nodes", ({ query }) => {
      // `accepts`: nodes with an input of one of the comma-separated types.
      const accepts = (query.get("accepts") ?? "").split(",").filter(Boolean);
      const listed = this.catalog.filter(
        (node) =>
          accepts.length <= 0 ||
          Object.values((node["inputs"] ?? {}) as Record<string, Plain>).some(
            (input) => accepts.includes(input["type"] as string),
          ),
      );
      return ok(clone(listed));
    });

    // backend/api/nodes/get-node.ts
    this.on("GET", "/api/nodes/:id", ({ params }) => {
      const node = this.catalog.find((n) => n["_id"] === params["id"]);
      return node ? ok(clone(node)) : { status: 404, text: "Node not found" };
    });

    // backend/api/projects/deploys/list.ts: a page of versions, newest
    // first, without pipeline; `deploy` filters by address, `cursor` is the
    // last row's `_id` and an unknown one is an empty page (ADR 0023)
    this.on(
      "GET",
      "/api/projects/:project/deploys",
      ({ params, query, user }) => {
        const denied = this.requireUser(user);
        if (denied) {
          return denied;
        }
        const address = query.get("deploy");
        let rows = this.deploys.filter(
          (d) =>
            (d["project"] as Plain)["_id"] === params["project"] &&
            (!address || addressOf(d) === address),
        );
        const cursor = query.get("cursor");
        if (cursor) {
          const at = rows.findIndex((d) => d["_id"] === cursor);
          rows = at < 0 ? [] : rows.slice(at + 1);
        }
        return ok(
          rows.slice(0, Number(query.get("limit") ?? 20)).map(versionRow),
        );
      },
    );

    // backend/packages/deploy/versions.ts makeCurrent: a locked Project's
    // non-admin is refused; another Project's version is 404
    this.on(
      "POST",
      "/api/projects/:project/deploys/:deploy/current",
      ({ params, user }) => {
        const denied = this.requireUser(user);
        if (denied) {
          return denied;
        }
        const target = this.versionOf(params["project"], params["deploy"]);
        if (!target) {
          return notFound();
        }
        if (this.projects.get(params["project"])?.["archive"]) {
          return ARCHIVED_DEPLOYS;
        }
        const admin = (user["roles"] as string[]).includes("admin");
        if (this.projects.get(params["project"])?.["lock"] && !admin) {
          return {
            status: 403,
            text: "This project is locked: only an admin can deploy it, delete its live deploys or delete the project",
          };
        }
        if (!target["current"]) {
          this.makeCurrent(target, user);
        }
        return ok(null);
      },
    );

    // backend/packages/deploy/versions.ts deleteVersion: the current one is
    // 409; the lock doesn't block it
    this.on(
      "DELETE",
      "/api/projects/:project/deploys/:deploy",
      ({ params, user }) => {
        const denied = this.requireUser(user);
        if (denied) {
          return denied;
        }
        const target = this.versionOf(params["project"], params["deploy"]);
        if (!target) {
          return notFound();
        }
        if (target["current"]) {
          return {
            status: 409,
            text: "This is the current version of its Deploy: make another one current first",
          };
        }
        this.deploys = this.deploys.filter((d) => d !== target);
        return ok(null);
      },
    );

    // backend/api/projects/deploys/get-sockets.ts: a version's inputs and
    // outputs
    this.on(
      "GET",
      "/api/projects/:project/deploys/:deploy/sockets",
      ({ params, user }) => {
        const denied = this.requireUser(user);
        if (denied) {
          return denied;
        }
        const target = this.versionOf(params["project"], params["deploy"]);
        return target ? ok(socketsOf(target)) : notFound();
      },
    );

    // backend/api/projects/deploy-project.ts: returns null (204);
    // `whatIsChanged` is 10–1000 characters once trimmed
    // (backend/models/deploy-request.ts)
    this.on("POST", "/api/projects/:id/deploy", ({ params, body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      if (this.projects.get(params["id"])?.["archive"]) {
        return ARCHIVED_DEPLOYS;
      }
      const { prefix, slug, whatIsChanged } = body as Plain;
      const changed =
        typeof whatIsChanged === "string" ? whatIsChanged.trim() : "";
      const length = [...changed].length;
      if (length < 10 || length > 1000) {
        return dataError("whatIsChanged must be 10–1000 characters");
      }
      const refused = claimRefusal(
        user,
        params["id"],
        [...this.deploys, ...this.drafts],
        prefix,
        slug,
      );
      if (refused) {
        return refused;
      }
      // backend/packages/deploy/deploys.ts freeze: a Project with Test Cases
      // goes live through a tested Draft only (ADR 0040)
      if (this.testCases.some((c) => c["project"] === params["id"])) {
        return dataError(
          "This project has tests: save a draft and run them, then publish it",
        );
      }
      const project = this.projects.get(params["id"]);
      this.addVersion(
        {
          prefix,
          slug,
          whatIsChanged: changed,
          pipeline: clone(project?.["pipeline"]),
          project: { _id: params["id"], title: project?.["title"] },
        },
        user,
      );
      return ok(null);
    });

    // backend/api/projects/drafts (ADR 0021): lists carry no Pipeline,
    // launch request or Environment; the admins' list spans every Project
    const draftRow = (draft: Plain): Plain => {
      const row = clone(draft);
      delete row["pipeline"];
      delete row["launchRequest"];
      delete row["environment"];
      const tests = this.draftTests(draft);
      return { ...row, ...(tests && { tests }) };
    };
    // every Project's Drafts page by their `_id`, an address, newest first
    // (#967): the fixture keeps `drafts` newest first
    this.on("GET", "/api/projects/drafts", ({ user, query }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const page = pageOf(this.drafts, query, DRAFTS_PAGE_SIZE, {
        key: "_id",
        pattern: /^([^/\s]{1,40}\/)?[^/\s]{1,40}$/,
      });
      return Array.isArray(page) ? ok(page.map(draftRow)) : page;
    });
    this.on("GET", "/api/projects/:project/drafts", ({ params, user }) => {
      return (
        this.requireUser(user) ??
        ok(
          this.drafts
            .filter((d) => (d["project"] as Plain)["_id"] === params["project"])
            .map((d) => ({
              ...draftRow(d),
              deployed: this.deploys.some(
                (v) => v["current"] && addressOf(v) === addressOf(d),
              ),
            })),
        )
      );
    });

    // backend/packages/deploy/drafts.ts prepareDraft: a deploy's body, also
    // on a locked Project; replaces the Project's Draft at the address
    this.on(
      "POST",
      "/api/projects/:project/drafts",
      ({ params, body, user }) => {
        const denied = this.requireUser(user);
        if (denied) {
          return denied;
        }
        // a scope in the body is ignored: the Project holds it (ADR 0034)
        const { prefix, slug, whatIsChanged } = body as Plain;
        const changed =
          typeof whatIsChanged === "string" ? whatIsChanged.trim() : "";
        const length = [...changed].length;
        if (length < 10 || length > 1000) {
          return dataError("whatIsChanged must be 10–1000 characters");
        }
        const refused = claimRefusal(
          user,
          params["project"],
          [...this.deploys, ...this.drafts],
          prefix,
          slug,
        );
        if (refused) {
          return refused;
        }
        const _id = [...(prefix ? [prefix] : []), slug].join("_");
        // another Project's Deploy or Draft here is a 409, nothing changes
        // (backend packages/deploy/mongo-redis-store.ts checkClaim)
        const claimed = [...this.deploys, ...this.drafts].some(
          (d) =>
            addressOf(d) === addressOf({ prefix, slug }) &&
            (d["project"] as Plain)["_id"] !== params["project"],
        );
        if (claimed) {
          return {
            status: 409,
            text: "This Deploy address is used by another Project",
          };
        }
        const project = this.projects.get(params["project"]);
        // the frozen snapshot: later Project edits don't change it
        const draft = {
          _id,
          prefix: prefix ?? null,
          slug,
          whatIsChanged: changed,
          pipeline: clone(project?.["pipeline"]),
          launchRequest: clone(project?.["launchRequest"]),
          environment: clone(project?.["environment"]),
          draftedBy: { _id: user["_id"], name: user["name"] },
          draftedAt: new Date().toISOString(),
          project: { _id: params["project"], title: project?.["title"] },
        };
        this.drafts = [draft, ...this.drafts.filter((d) => d["_id"] !== _id)];
        return ok(clone(draft));
      },
    );

    // publishDraft: a locked Project's Draft needs an admin; the Draft
    // becomes the Deploy at its address and is gone
    const publish: Handler = ({ params, body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const _id = [
        ...(params["prefix"] ? [params["prefix"]] : []),
        params["slug"],
      ].join("_");
      if (this.projects.get(params["project"])?.["archive"]) {
        return ARCHIVED_DEPLOYS;
      }
      const draft = this.drafts.find(
        (d) =>
          d["_id"] === _id &&
          (d["project"] as Plain)["_id"] === params["project"],
      );
      if (!draft) {
        return notFound();
      }
      // the reviewed version, by `draftedAt`
      if ((body as Plain | null)?.["draftedAt"] !== draft["draftedAt"]) {
        return {
          status: 409,
          text: "This Draft was saved again since you opened it: review it again",
        };
      }
      const admin = (user["roles"] as string[]).includes("admin");
      if (this.projects.get(params["project"])?.["lock"] && !admin) {
        return {
          status: 403,
          text: "This project is locked: only an admin can deploy it, delete its live deploys or delete the project",
        };
      }
      // the publish gate (ADR 0040): the tests passed, or an admin overrides
      const tests = this.draftTests(draft);
      const overridden = !!tests && tests["status"] !== "passed";
      if (overridden) {
        if ((body as Plain)["override"] !== true) {
          return dataError(
            `${tests["reason"]}: a draft is published once the project's tests passed on it`,
          );
        }
        if (!admin) {
          return dataError("You aren't admin");
        }
      }
      this.drafts = this.drafts.filter((d) => d !== draft);
      this.dropDraftRuns(draft);
      // promoted as it was reviewed, snapshot included
      const version: Plain = clone(draft);
      delete version["_id"];
      if (tests) {
        version["tests"] = {
          status: tests["status"],
          ranAt: tests["ranAt"],
          passed: tests["passed"],
          total: tests["total"],
          ...(overridden && { override: true }),
        };
      }
      this.addVersion(version, user);
      return ok(null);
    };
    this.on("POST", "/api/projects/:project/drafts/:slug/publish", publish);
    this.on(
      "POST",
      "/api/projects/:project/drafts/:prefix/:slug/publish",
      publish,
    );

    // getDraft and discardDraft (backend/packages/deploy/drafts.ts)
    const draftAt = (params: Record<string, string>) => {
      const _id = [
        ...(params["prefix"] ? [params["prefix"]] : []),
        params["slug"],
      ].join("_");
      return this.drafts.find(
        (d) =>
          d["_id"] === _id &&
          (d["project"] as Plain)["_id"] === params["project"],
      );
    };
    const getDraft: Handler = ({ params, user }) => {
      const draft = draftAt(params);
      if (!draft) {
        return this.requireUser(user) ?? notFound();
      }
      const tests = this.draftTests(draft);
      return (
        this.requireUser(user) ??
        ok({ ...clone(draft), ...(tests && { tests }) })
      );
    };
    // whoever may draft the Project discards its Drafts, whatever their prefix
    const discard: Handler = ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const draft = draftAt(params);
      if (!draft) {
        return notFound();
      }
      this.drafts = this.drafts.filter((d) => d !== draft);
      this.dropDraftRuns(draft);
      return ok(null);
    };
    // getDraftChanges (backend/packages/deploy/draft-changes.ts), without the
    // layout rules, which the backend's tests cover
    const draftChanges: Handler = ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const draft = draftAt(params);
      if (!draft) {
        return notFound();
      }
      const current = this.deploys.find(
        (d) => d["current"] && addressOf(d) === addressOf(draft),
      );
      if (!current) {
        return ok({ draft: draftRow(draft) });
      }
      const part = (name: string) => {
        const [before, after] = [current[name] ?? {}, draft[name] ?? {}];
        return {
          changed: JSON.stringify(before) !== JSON.stringify(after),
          current: clone(before),
          draft: clone(after),
        };
      };
      return ok({
        draft: draftRow(draft),
        current: {
          _id: current["_id"],
          version: current["version"],
          deployedAt: current["deployedAt"],
        },
        pipeline: part("pipeline"),
        launchRequest: part("launchRequest"),
        environment: part("environment"),
        secrets: [],
        layoutOnly: false,
        requiredInputs: [],
      });
    };
    for (const address of [":slug", ":prefix/:slug"]) {
      this.on(
        "GET",
        `/api/projects/:project/draft-changes/${address}`,
        draftChanges,
      );
      const path = `/api/projects/:project/drafts/${address}`;
      this.on("GET", path, getDraft);
      this.on("DELETE", path, discard);
    }

    // backend/api/deploys/remove-deploy.ts: whoever may deploy the Deploy's
    // Project (every signed-in user of these fixtures) removes the address
    // with all its versions; a locked Project's only admins
    const remove: Handler = ({ params, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const address = addressOf(params);
      const admin = (user["roles"] as string[]).includes("admin");
      const project = this.deploys.find((d) => addressOf(d) === address)?.[
        "project"
      ] as Plain | undefined;
      if (this.projects.get(project?.["_id"] as string)?.["lock"] && !admin) {
        return {
          status: 403,
          text: "This project is locked: only an admin can deploy it, delete its live deploys or delete the project",
        };
      }
      this.deploys = this.deploys.filter((d) => addressOf(d) !== address);
      return ok(null);
    };

    // backend/packages/users/get-menu-counts.ts: `drafts` only for admins
    this.on("GET", "/api/me/counts", ({ user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const admin = (user["roles"] as string[]).includes("admin");
      return ok({
        // Archived Projects are not counted (ADR 0042)
        projects: [...this.projects.values()].filter((p) => !p["archive"])
          .length,
        ...(admin && { drafts: this.drafts.length }),
      });
    });

    // backend/api/me/list-deploys.ts: the Deploys of the user's Projects or
    // under their own prefix (admins get every one) that have pipeline
    // outputs, without sockets
    this.on("GET", "/api/me/deploys", ({ user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const admin = (user["roles"] as string[]).includes("admin");
      return ok(
        this.deployNodes
          .filter(
            (d) =>
              (admin ||
                d["prefix"] === ownPrefix(user) ||
                this.projects.has(
                  (d["project"] as Plain | undefined)?.["_id"] as string,
                )) &&
              // an Archived Project's Deploys refuse calls (ADR 0042)
              !this.projects.get(
                (d["project"] as Plain | undefined)?.["_id"] as string,
              )?.["archive"] &&
              Object.keys((d["outputs"] ?? {}) as Plain).length > 0,
          )
          .map(({ prefix, slug, title, deployedAt }) => ({
            prefix,
            slug,
            title,
            deployedAt,
          })),
      );
    });

    // backend/api/deploys/get-deploy-sockets.ts: a missing Deploy is 400
    const sockets: Handler = ({ params, user }) => {
      const current = this.deploys.find(
        (d) => d["current"] && addressOf(d) === addressOf(params),
      );
      const deploy =
        this.deployNodes.find(
          (d) =>
            (d["prefix"] ?? undefined) === params["prefix"] &&
            d["slug"] === params["slug"],
        ) ??
        (current && socketsOf(current));
      return (
        this.requireUser(user) ??
        (deploy
          ? ok(clone(deploy))
          : dataError(`Deploy ${params["slug"]} is not found`))
      );
    };
    this.on("GET", "/api/deploys/:slug/sockets", sockets);
    this.on("GET", "/api/deploys/:prefix/:slug/sockets", sockets);

    this.on("DELETE", "/api/deploys/:slug", remove);
    this.on("DELETE", "/api/deploys/:prefix/:slug", remove);

    // backend/api/users/list.ts: admins only, `search` matches the email,
    // `ids` (comma-separated) picks users without paging; else pages of 30
    // by `limit` and `cursor`, as the projects list pages (each user carries
    // its cursor, newest first)
    this.on("GET", "/api/users", ({ query, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const search = query.get("search")?.toLowerCase();
      const ids = query.get("ids")?.split(",");
      const users = this.users
        .map(
          (u, i): Plain => ({
            ...u,
            cursor: String(this.users.length - i).padStart(4, "0"),
          }),
        )
        .filter(
          (u) =>
            (!search || String(u["email"]).toLowerCase().includes(search)) &&
            (!ids || ids.includes(String(u["_id"]))),
        );
      const page = ids ? users : pageOf(users, query, USERS_PAGE_SIZE);
      return Array.isArray(page) ? ok(clone(page)) : page;
    });

    // backend/api/me/update-me.ts: renames the signed-in user
    this.on("PATCH", "/api/me", ({ body, user }) => {
      const denied = this.requireUser(user);
      if (denied) {
        return denied;
      }
      const stored = this.users.find((u) => u["_id"] === user["_id"]);
      if (!stored) {
        return notFound();
      }
      stored["name"] = (body as Plain)["name"];
      return ok(clone(stored));
    });

    // backend/api/users/get-user.ts (null for an unknown user)
    this.on("GET", "/api/users/:id", ({ params, user }) => {
      const found = this.users.find((u) => u["_id"] === params["id"]);
      return this.requireUser(user) ?? ok(found ? clone(found) : null);
    });

    // backend/api/users/add-user.ts: admins only; the backend gives the new
    // user an opaque ID and answers without the password
    this.on("POST", "/api/users", ({ body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const { name, email, roles } = body as Plain;
      const created: Plain = {
        _id: `user_new_${++this.userCount}`,
        ...(name ? { name } : {}),
        email,
        roles: roles ?? [],
        createdAt: new Date().toISOString(),
      };
      this.users.unshift(created);
      return ok(clone(created));
    });

    // backend/api/users/update-user.ts: admins only, answers without the
    // password
    this.on("PATCH", "/api/users/:id", ({ params, body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const stored = this.users.find((u) => u["_id"] === params["id"]);
      if (!stored) {
        return notFound();
      }
      const { name, email, roles } = body as Plain;
      Object.assign(stored, { name, email, roles });
      return ok(clone(stored));
    });

    // backend/api/environment/get-environment.ts
    this.on(
      "GET",
      "/api/environment",
      ({ user }) => this.requireUser(user) ?? ok(clone(this.globalEnvironment)),
    );

    // backend/api/settings/launches.ts; `deletable` is the stored count
    // whatever days are asked about
    this.on("GET", "/api/settings/launches", ({ user }) => {
      return this.requireAdmin(user) ?? ok(clone(this.launchSettings));
    });

    this.on("PUT", "/api/settings/launches", ({ body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const keepDays = (body as Plain | null)?.["keepDays"] as number;
      if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 90) {
        return dataError("keepDays must be a whole number from 1 to 90");
      }
      // left out, the stored count stays; a lower one prunes at once
      const keepTestRuns =
        (body as Plain)["keepTestRuns"] ?? this.launchSettings["keepTestRuns"];
      if (
        !Number.isInteger(keepTestRuns) ||
        (keepTestRuns as number) < 1 ||
        (keepTestRuns as number) > 50
      ) {
        return dataError("keepTestRuns must be a whole number from 1 to 50");
      }
      this.launchSettings = {
        ...this.launchSettings,
        keepDays,
        keepTestRuns,
        updatedAt: new Date().toISOString(),
        updatedBy: { _id: user["_id"], name: user["name"] },
      };
      this.pruneTestRuns();
      return ok(clone(this.launchSettings));
    });

    // backend/api/settings/auth.ts
    this.on("GET", "/api/settings/auth", ({ user }) => {
      return this.requireAdmin(user) ?? ok(clone(this.authSettings));
    });

    // backend/packages/settings/update-auth-settings.ts: refusals by
    // `details.code`; a secret left out keeps the stored one
    this.on("PUT", "/api/settings/auth", ({ body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const update = (body ?? {}) as Plain;
      const sso = (update["sso"] ?? {}) as Plain;
      const current = this.authSettings;
      const currentSso = current["sso"] as Plain;
      const issuer = String(sso["issuer"] ?? "").trim();
      const clientId = String(sso["clientId"] ?? "").trim();
      const secretSet =
        !!sso["clientSecret"] || !!currentSso["clientSecretSet"];
      if (!update["password"] && !sso["enabled"]) {
        return refused(
          "no_sign_in_method",
          "Keep password sign-in or single sign-on turned on",
        );
      }
      if (sso["enabled"] && (!issuer || !clientId || !secretSet)) {
        return refused(
          "sso_incomplete",
          "Single sign-on needs an issuer, a client ID and a client secret",
        );
      }
      if (
        !update["password"] &&
        (!this.adminLinked || issuer !== currentSso["issuer"])
      ) {
        // the admin's identity, if any, is under the stored issuer
        return refused(
          "admin_without_sso",
          "Connect single sign-on to your account before turning password sign-in off",
        );
      }
      const changed =
        issuer !== currentSso["issuer"] ||
        clientId !== currentSso["clientId"] ||
        !!sso["clientSecret"];
      const turnedOn = !!sso["enabled"] && !currentSso["enabled"];
      const failure = turnedOn || (changed && issuer) ? discover(issuer) : null;
      if (failure) {
        return refused(
          "sso_discovery_failed",
          `OIDC discovery failed: ${failure}`,
        );
      }
      const lockout = current["lockout"] as Plain;
      this.authSettings = {
        ...current,
        password: !!update["password"],
        signup: !!update["signup"],
        ssoCreateAccounts: !!update["ssoCreateAccounts"],
        sso: {
          enabled: !!sso["enabled"],
          issuer,
          clientId,
          clientSecretSet: secretSet,
          label: String(sso["label"] ?? "").trim() || "SSO",
        },
        // identities of another issuer no longer count
        lockout:
          issuer === currentSso["issuer"]
            ? lockout
            : {
                ssoOnly: 0,
                passwordOnly:
                  Number(lockout["passwordOnly"]) +
                  Number(lockout["ssoLinked"]) -
                  Number(lockout["ssoOnly"]),
                ssoLinked: 0,
                ssoStale:
                  Number(lockout["ssoStale"]) + Number(lockout["ssoLinked"]),
              },
        updatedAt: new Date().toISOString(),
        updatedBy: { _id: user["_id"], name: user["name"] },
      };
      return ok(clone(this.authSettings));
    });

    // backend/packages/settings/test-sso-connection.ts
    this.on("POST", "/api/settings/auth/test-connection", ({ body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const request = (body ?? {}) as Plain;
      const issuer = String(request["issuer"] ?? "").trim();
      const failure = discover(issuer);
      return ok(failure ? { ok: false, error: failure } : { ok: true, issuer });
    });

    // backend/api/teams/list.ts: every Team to admins, a user's own to others
    this.on("GET", "/api/teams", ({ user }) => {
      if (!user) {
        return this.requireUser(user);
      }
      const admin = (user["roles"] as string[]).includes("admin");
      return ok(
        clone(
          this.sortedTeams().filter(
            (t) =>
              admin ||
              (t["members"] as string[]).includes(user["_id"] as string) ||
              ((t["viewers"] ?? []) as string[]).includes(
                user["_id"] as string,
              ),
          ),
        ),
      );
    });

    // backend/api/teams/get-team.ts: missing to everyone but admins, members
    // and viewers
    this.on("GET", "/api/teams/:id", ({ params, user }) => {
      if (!user) {
        return this.requireUser(user);
      }
      const team = this.teams.get(params["id"]);
      const admin = (user["roles"] as string[]).includes("admin");
      return team &&
        (admin ||
          (team["members"] as string[]).includes(user["_id"] as string) ||
          ((team["viewers"] ?? []) as string[]).includes(user["_id"] as string))
        ? ok(clone(team))
        : notFound();
    });

    // backend/api/teams/add-team.ts
    this.on("POST", "/api/teams", ({ body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const plain = (body ?? {}) as Plain;
      const cleaned = this.cleanTeam({
        name: plain["name"] ?? null,
        members: plain["members"] ?? [],
        viewers: plain["viewers"] ?? [],
      });
      if ("status" in cleaned) {
        return cleaned as Reply;
      }
      const team: Plain = {
        _id: `team_new_${++this.teamCount}`,
        ...cleaned,
        createdAt: new Date().toISOString(),
        createdBy: { _id: user["_id"] },
      };
      this.teams.set(team["_id"] as string, team);
      return ok(clone(team));
    });

    // backend/api/teams/update-team.ts: fields left out stay as they are
    this.on("PATCH", "/api/teams/:id", ({ params, body, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      const team = this.teams.get(params["id"]);
      if (!team) {
        return notFound();
      }
      const cleaned = this.cleanTeam((body ?? {}) as Plain, params["id"]);
      if ("status" in cleaned) {
        return cleaned as Reply;
      }
      Object.assign(team, cleaned);
      return ok(clone(team));
    });

    // backend/api/teams/delete-team.ts
    this.on("DELETE", "/api/teams/:id", ({ params, user }) => {
      const denied = this.requireAdmin(user);
      if (denied) {
        return denied;
      }
      return this.teams.delete(params["id"]) ? ok(null) : notFound();
    });
  }
}

/** A catalog node as GET /api/nodes returns it (backend/models/node.ts). */
export function catalogNode(): Plain {
  return {
    _id: "uppercase",
    title: "Uppercase",
    version: 1,
    description: "Makes text loud",
    execution: "rapid",
    category: { _id: "text_tools", title: "Text", order: 1 },
    tags: [],
    arrange: { x: 0, y: 0 },
    script: "export async function run() { return {}; }",
    inputs: {
      text: { order: 1, title: "Loud input", type: "string", featured: true },
    },
    outputs: { loud: { title: "Loud output", type: "string" } },
  };
}
