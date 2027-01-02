/**
 * Plain wire fixtures shared by the fast suites and the browser suite.
 *
 * Every export is a factory returning a fresh, independent object: mutate the
 * result freely. This module must stay free of Angular, test-runner and `src/...`
 * imports so Playwright (Node) can load it too.
 *
 * Wire sources (backend):
 * - project/pipeline shapes: backend/schemas/pipeline.json, backend/models/project.ts
 * - patch: backend/api/projects/patch-project.ts (PATCH /api/projects/:_id/patch/:revision)
 * - errors: backend/utils/http.ts `handle` (DataError → 400, text body when no details)
 * - launch input and output data: backend/models/launch.ts `ioDataTransformer`
 *   (`data` carries no `type`: its class follows the `type` of the input or
 *   output that holds it, #919)
 * - launch list and statuses: backend/api/launches/list.ts, statuses.ts
 * - artefacts: backend/packages/artefacts/list-artefacts.ts (GET /api/artefacts)
 * - node events: backend/jobs/process-node/notifier.ts
 * - launch events: backend/jobs/set-launch-output.ts, set-launch-inputs.ts, set-launch-errors.ts
 * - rooms: backend/sockets.ts (`join_room` / `leave_room` carry the room name,
 *   built by src/consts/rooms.ts, and `join_room` is acknowledged by
 *   backend/packages/sockets/join-room.ts; the handshake `auth` carries the
 *   user token)
 */

export type Plain = Record<string, unknown>;

/**
 * Flows for a Pipeline Input that a test adds to Project A: one into
 * `node_one`'s Prompt, which the `topic` input feeds too. The editor drops an
 * input without Flows on its next update (`dropDangling`, #847), which may
 * come in the middle of a test.
 */
export function promptFlows(key: string): Plain {
  return { [`${key}_to_prompt`]: { to: "node_one", input: "prompt" } };
}

export const PROJECT_A_ID = "project_aaaa";
export const PROJECT_B_ID = "project_bbbb";

export const USER_IDS = {
  owner: "user_owner",
  editor: "user_editor",
  admin: "user_admin",
  stranger: "user_stranger",
} as const;

export type UserKind = keyof typeof USER_IDS;

export function userPlain(kind: UserKind = "owner"): Plain {
  const roles: Record<UserKind, string[]> = {
    owner: [],
    editor: ["editor"],
    admin: ["admin"],
    stranger: [],
  };
  return {
    _id: USER_IDS[kind],
    email: `${kind}@piper.test`,
    createdAt: "2026-01-01T00:00:00.000Z",
    roles: roles[kind],
  };
}

export const TEAM_ID = "team_design";

/**
 * A Team as the Teams API returns it (backend/api/teams, backend/models/team.ts):
 * `members` are user IDs.
 */
export function teamPlain(
  name = "Design",
  members: UserKind[] = ["owner", "editor"],
  _id = TEAM_ID,
): Plain {
  return {
    _id,
    name,
    members: members.map((kind) => USER_IDS[kind]),
    createdAt: "2026-04-01T00:00:00.000Z",
    createdBy: { _id: USER_IDS.admin },
  };
}

/**
 * `GET /api/settings/auth` (backend/api/settings/auth.ts,
 * backend/models/settings.ts `AuthSettingsView`): password on, SSO on with a
 * stored secret, last changed by the admin.
 */
export function authSettingsPlain(): Plain {
  return {
    password: true,
    signup: false,
    ssoCreateAccounts: true,
    sso: {
      enabled: true,
      issuer: "https://auth.piper.test/application/o/piper/",
      clientId: "piper",
      clientSecretSet: true,
      label: "Authentik",
    },
    redirectUri: "http://piper.test/oauth/oidc/callback",
    lockout: { ssoOnly: 2, passwordOnly: 3, ssoLinked: 5, ssoStale: 0 },
    updatedAt: "2026-11-01T10:00:00.000Z",
    updatedBy: { _id: USER_IDS.admin, name: "Ada Admin" },
  };
}

/** `GET /api/settings/launches` (backend/api/settings/launches.ts). */
export function launchSettingsPlain(): Plain {
  return {
    keepDays: 7,
    deletable: 0,
    keepTestRuns: 5,
    deletableTestRuns: 0,
    updatedAt: "2026-11-01T10:00:00.000Z",
    updatedBy: { _id: USER_IDS.admin, name: "Ada Admin" },
  };
}

/** Response body of `POST /api/login` (backend/api/users/login.ts). */
export function authorizationPlain(kind: UserKind = "owner"): Plain {
  return { token: `fake-token-${kind}`, user: userPlain(kind) };
}

/**
 * Two nodes with scalar ports wired `pipeline input topic → node_one.prompt →
 * node_one.text → node_two.text → node_two.result → pipeline output result`.
 */
export function smallGraphPipeline(): Plain {
  return {
    name: "Small graph",
    version: 1,
    description: "Two node fixture",
    tags: ["fixture"],
    layout: { left: 0, top: 0, zoom: 1 },
    start: { nodes: ["node_one"] },
    inputs: {
      topic: {
        order: 1,
        title: "Topic",
        type: "string",
        required: true,
        arrange: { x: 20, y: 40 },
        flows: { topic_to_prompt: { to: "node_one", input: "prompt" } },
      },
    },
    outputs: {
      result: {
        order: 1,
        title: "Result",
        type: "json",
        arrange: { x: 900, y: 40 },
        flows: { result_from_two: { from: "node_two", output: "result" } },
      },
    },
    flows: {
      one_to_two: {
        from: "node_one",
        output: "text",
        to: "node_two",
        input: "text",
      },
    },
    nodes: {
      node_one: {
        _id: "node_one",
        title: "Generate text",
        version: 1,
        execution: "regular",
        arrange: { x: 200, y: 40 },
        script: "export async function run() { return {}; }",
        inputs: {
          prompt: {
            order: 1,
            title: "Prompt",
            type: "string",
            featured: true,
            required: true,
          },
          temperature: {
            order: 2,
            title: "Temperature",
            type: "float",
            default: 0.5,
          },
        },
        outputs: { text: { title: "Text", type: "string" } },
      },
      node_two: {
        _id: "node_two",
        title: "Make JSON",
        version: 1,
        execution: "rapid",
        arrange: { x: 560, y: 40 },
        script: "export async function run() { return {}; }",
        inputs: {
          text: { order: 1, title: "Text", type: "string", featured: true },
          flag: { order: 2, title: "Flag", type: "boolean", default: false },
          count: { order: 3, title: "Count", type: "integer", default: 0 },
          label: { order: 4, title: "Label", type: "string", default: "" },
        },
        outputs: {
          result: { title: "Result", type: "json" },
          images: { title: "Images", type: "image[]" },
        },
      },
    },
  };
}

type Graph = {
  flows: Record<string, Plain>;
  nodes: Record<string, { inputs: Record<string, Plain> }>;
};

/** Small graph plus a `json` transformer flow node_two.result → node_three.answer. */
export function smallGraphWithJsonTransformer(path = "data.answer"): Plain {
  const pipeline = smallGraphPipeline();
  const graph = pipeline as unknown as Graph;
  graph.nodes["node_three"] = {
    _id: "node_three",
    title: "Consume JSON",
    version: 1,
    execution: "rapid",
    arrange: { x: 900, y: 240 },
    inputs: {
      answer: { order: 1, title: "Answer", type: "string", featured: true },
      limit: { order: 2, title: "Limit", type: "integer", featured: true },
      enabled: { order: 3, title: "Enabled", type: "boolean", featured: true },
    },
    outputs: {},
  } as unknown as { inputs: Record<string, Plain> };
  graph.flows["two_to_three"] = {
    from: "node_two",
    output: "result",
    to: "node_three",
    input: "answer",
    transformer: { type: "json", path },
  };
  return pipeline;
}

/** Small graph plus an `array` transformer flow node_two.images[index] → node_four.image. */
export function smallGraphWithImageTransformer(index = 1): Plain {
  const pipeline = smallGraphPipeline();
  const graph = pipeline as unknown as Graph;
  graph.nodes["node_four"] = {
    _id: "node_four",
    title: "Consume image",
    version: 1,
    execution: "rapid",
    arrange: { x: 900, y: 440 },
    inputs: {
      image: { order: 1, title: "Image", type: "image", featured: true },
    },
    outputs: {},
  } as unknown as { inputs: Record<string, Plain> };
  graph.flows["two_to_four"] = {
    from: "node_two",
    output: "images",
    to: "node_four",
    input: "image",
    transformer: { type: "array", index },
  };
  return pipeline;
}

/**
 * Launch request with every falsy flavour kept distinct: `zero: 0`,
 * `off: false`, `empty: ""`; `absent` is deliberately missing.
 */
export function launchRequestPlain(): Plain {
  return {
    options: { bucket: "outputs" },
    inclusive: { nodes: ["node_one", "node_two"] },
    inputs: { topic: "Cats", zero: 0, off: false, empty: "" },
    nodes: {
      node_one: { inputs: { temperature: 0 } },
      node_two: {
        inputs: { flag: true, count: 3, label: "custom" },
        outputs: { result: '{"data":{"answer":"42"}}' },
      },
    },
  };
}

export function environmentPlain(): Plain {
  return { variables: { API_URL: "http://dummy.piper.test", RETRIES: 0 } };
}

function projectPlain(
  _id: string,
  title: string,
  revision: string,
  owner: UserKind,
): Plain {
  return {
    _id,
    title,
    tags: ["fixture"],
    revision,
    createdAt: "2026-02-01T10:00:00.000Z",
    updatedAt: "2026-02-02T10:00:00.000Z",
    createdBy: { _id: USER_IDS[owner], email: `${owner}@piper.test` },
    updatedBy: { _id: USER_IDS[owner] },
    pipeline: smallGraphPipeline(),
    launchRequest: launchRequestPlain(),
    environment: environmentPlain(),
  };
}

export function projectAPlain(): Plain {
  return projectPlain(PROJECT_A_ID, "Project A", "rev_a_1", "owner");
}

export function projectBPlain(): Plain {
  const project = projectPlain(PROJECT_B_ID, "Project B", "rev_b_1", "editor");
  (project["pipeline"] as Plain)["name"] = "Project B pipeline";
  return project;
}

export const PATCH_PROJECT_URL = (id: string, revision: string) =>
  `/api/projects/${id}/patch/${revision}`;

/**
 * The answer to `PATCH /api/projects/:id/patch/:revision`: the new revision
 * and each field the server stored (`stored`), as the base of the client's
 * next delta (#638).
 */
export function patchResponsePlain(
  revision: string,
  kind: UserKind = "owner",
  stored: Plain = {},
): Plain {
  return {
    revision,
    updatedBy: { _id: USER_IDS[kind] },
    updatedAt: "2026-03-01T00:00:00.000Z",
    ...stored,
  };
}

/** Revision conflict: DataError without details → HTTP 400 with a text body. */
export function revisionConflict(serverRevision = "rev_server") {
  return {
    status: 400,
    statusText: "Bad Request",
    body: `Version on sever is more fresh version ${serverRevision}`,
  };
}

/** DataError with details → HTTP 400 with `{ message, details }`. */
export function schemaInvalid() {
  return {
    status: 400,
    statusText: "Bad Request",
    body: {
      message: "Pipeline schema invalid",
      details: ["/nodes/node_one: must have required property 'title': {}"],
    },
  };
}

export const LAUNCH_ID = "launch_one";

export function launchPlain(projectId = PROJECT_A_ID): Plain {
  return {
    _id: LAUNCH_ID,
    launchedAt: "2026-03-01T12:00:00.000Z",
    startedAt: "2026-03-01T12:00:01.000Z",
    project: { _id: projectId, title: "Project A" },
    errors: [],
    pipeline: smallGraphPipeline(),
    launchRequest: launchRequestPlain(),
    inputs: {
      topic: {
        title: "Topic",
        type: "string",
        data: { value: "Cats", length: 4 },
      },
    },
    outputs: {},
  };
}

/**
 * Node-level events (`node_running`, `node_done`, `node_error`, `node_flow`,
 * `node_reset`, …) are emitted to the launch room as `{ launch, node }`.
 * The backend does not include the frontend PipelineEvent `event` field.
 */
export function nodeEventPlain(node = "node_one", launch = LAUNCH_ID): Plain {
  return { launch, node };
}

/**
 * A Child Launch as GET /api/launches lists it, with its `status` and
 * `activeUntil` (backend/api/launches/list.ts) and the `caller` and
 * `failures` added since #784.
 */
export function listedChildLaunchPlain(): Plain {
  return {
    ...launchPlain(),
    _id: "launch_child",
    launchedBy: { _id: USER_IDS.owner, name: "Owner" },
    calledVia: "child",
    parent: "launch_parent",
    parentNode: "call_c",
    callers: ["project_p:call_c"],
    depth: 1,
    caller: { project: "project_p", title: "Project P", node: "call_c" },
    errors: ["node_two: failed"],
    failures: [{ node: "node_two", message: "failed" }],
    cursor: "cursor_child",
    status: "error",
    activeUntil: null,
  };
}

/** An item of GET /api/launches/status: `activeUntil` is null once it ended. */
export function launchStatusPlain(
  _id = LAUNCH_ID,
  status = "running",
  activeUntil: string | null = "2026-03-01T12:05:00.000Z",
): Plain {
  return { _id, status, activeUntil };
}

/** An item of GET /api/artefacts, with fields the list does not show. */
export function artefactPlain(): Plain {
  return {
    _id: "artefact_one",
    project: PROJECT_A_ID,
    launch: LAUNCH_ID,
    node: "node_two",
    filledAt: "2026-03-01T12:00:05.000Z",
    launchedBy: { _id: USER_IDS.owner },
    type: "image",
    title: "Cover",
    order: 1,
    data: {
      format: "png",
      url: "https://cdn.test/cover.png",
      width: 640,
      height: 480,
    },
    cursor: "cursor_artefact",
  };
}

/** `set_inputs` is emitted to the launching user's room. */
export function setInputsEventPlain(launch = LAUNCH_ID): Plain {
  return {
    launch,
    inputs: {
      topic: {
        title: "Topic",
        type: "string",
        order: 1,
        data: { value: "Dogs", length: 4 },
      },
    },
  };
}

/** `set_output` is emitted to the launching user's room. */
export function setOutputEventPlain(launch = LAUNCH_ID): Plain {
  return {
    launch,
    id: "result",
    output: {
      _id: "result",
      title: "Result",
      type: "json",
      data: { value: { answer: 42 } },
    },
  };
}

export function setErrorsEventPlain(launch = LAUNCH_ID): Plain {
  return { launch, errors: ["node_two: failed"] };
}

/**
 * `launch_ended` is emitted to the launching user's room once, when the
 * launch's run is recorded, whatever its options
 * (backend/packages/launches/launch-ended.ts launchEnded).
 */
export function launchEndedEventPlain(
  launch = LAUNCH_ID,
  status = "done",
): Plain {
  return { launch, status };
}

export const SOCKET_EVENTS = {
  joinRoom: "join_room",
  leaveRoom: "leave_room",
} as const;

// Responses outside launches, as the backend sends them (#925). Each carries
// the fields the backend sends that the frontend model doesn't declare, so the
// contract spec can pin that they are dropped.

/** `GET /api/me` (backend/api/me/get-me.ts): the user, identities and hasPassword. */
export function mePlain(): Plain {
  return {
    ...userPlain("owner"),
    name: "Owner",
    prefix: "owner",
    identities: [
      {
        provider: "oidc",
        issuer: "https://sso.piper.test",
        subject: "owner-sub",
        email: "owner@piper.test",
        linkedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
    hasPassword: true,
  };
}

/** `GET /api/node-packages/:_id` (backend/api/node-packages/get-package.ts). */
export function nodePackagePlain(): Plain {
  return {
    _id: "text_tools",
    title: "Text tools",
    description: "Work with text",
    author: "Piper",
    url: "https://piper.test/text_tools.yaml",
    version: 3,
    readme: "# Text tools",
    public: true,
    nodes: { upper: { title: "Upper", inputs: {}, outputs: {} } },
    cursor: "cursor_1",
  };
}

/** `GET /api/node-packages/updates/state` (packages-update-state.ts). */
export function packageUpdatesStatePlain(): Plain {
  const updated: Plain = { ...nodePackagePlain(), version: 4 };
  delete updated["nodes"];
  return {
    status: null,
    updates: [{ current: nodePackagePlain(), updated, errors: null }],
  };
}

/** `GET /api/environment` (backend/api/environment/get-environment.ts). */
export function globalEnvironmentPlain(): Plain {
  return {
    scope: "global",
    variables: { API_URL: "http://dummy.piper.test" },
    visible: ["API_URL"],
  };
}

/** `GET /api/:prefix/:slug` (backend/api/deploys/get-deploy.ts). */
export function deployPlain(): Plain {
  return {
    _id: "deploy_one",
    version: 2,
    prefix: "owner",
    slug: "summarize",
    deployedAt: "2026-03-01T10:00:00.000Z",
    whatIsChanged: "Shorter answers",
    pipeline: smallGraphPipeline(),
    launchRequest: launchRequestPlain(),
    project: { _id: PROJECT_A_ID, title: "Project A" },
  };
}

/** `GET /api/projects/:id/drafts/:prefix/:slug` (packages/deploy/drafts.ts `viewDraft`). */
export function deployDraftPlain(): Plain {
  return {
    _id: "draft_one",
    prefix: "owner",
    slug: "summarize",
    whatIsChanged: "Shorter answers",
    draftedBy: { _id: USER_IDS.owner, name: "Owner" },
    draftedAt: "2026-03-01T09:00:00.000Z",
    pipeline: smallGraphPipeline(),
    launchRequest: launchRequestPlain(),
    project: { _id: PROJECT_A_ID, title: "Project A" },
  };
}

/**
 * `GET /api/projects/:id/draft-changes/:prefix/:slug`
 * (packages/deploy/draft-changes.ts): only the launch request differs.
 */
export function draftChangesPlain(): Plain {
  const draft = deployDraftPlain();
  delete draft["pipeline"];
  delete draft["launchRequest"];
  const same = { changed: false, current: {}, draft: {} };
  return {
    draft,
    current: {
      _id: "00000000000000000000000a",
      version: 3,
      deployedAt: "2026-02-01T09:00:00.000Z",
    },
    pipeline: { ...same },
    launchRequest: {
      changed: true,
      current: { inputs: { topic: "Dogs" } },
      draft: { inputs: { topic: "Cats" } },
    },
    environment: { ...same },
    secrets: [],
    layoutOnly: false,
    requiredInputs: [],
  };
}

/** `GET /api/pipeline-messages` (backend/api/messages/messages.ts). */
export function pipelineMessagePlain(): Plain {
  return {
    createdAt: "2026-03-01T10:00:00.000Z",
    project: PROJECT_A_ID,
    launch: LAUNCH_ID,
    node: "node_one",
    type: "info",
    message: "Prompt sent",
    // opaque, base64url of the second and how many of it were sent
    cursor: "MTc3MjM1OTIwMC4x",
  };
}

/**
 * An Error Group of GET /api/projects/:id/errors
 * (backend/api/projects/get-project-errors.ts, service packages/launches/error-groups.ts, #994): the failed Launches
 * that failed at one node with one Error Signature and kind; `node` "" for
 * a failure with no node.
 */
export function errorGroupPlain(overrides: Plain = {}): Plain {
  return {
    node: "node_one",
    nodeTitle: "Generate text",
    signature: "Upstream API answered <n>",
    kind: "app",
    sample: "Upstream API answered 503",
    summary: "Upstream API answered 503",
    launches: 3,
    firstSeen: "2026-12-08T09:00:00.000Z",
    lastSeen: "2026-12-08T11:30:00.000Z",
    origins: ["ui", "api"],
    ...overrides,
  };
}

/**
 * GET /api/projects/:id/errors?period=&origin=: the Launch retention's days,
 * the period's first instant as the backend counted it, the failed Launches
 * in the period and the top Error Groups, most Launches first.
 */
export const ERRORS_SINCE = "2026-12-07T13:00:00.000Z";
export function projectErrorsPlain(
  groups: Plain[] = [errorGroupPlain()],
  overrides: Plain = {},
): Plain {
  return {
    keepDays: 30,
    since: ERRORS_SINCE,
    failedLaunches: 4,
    groups,
    ...overrides,
  };
}

/** One suggestion of GET /api/projects/:id/suggestions: a Node that times out. */
export function suggestionPlain(overrides: Plain = {}): Plain {
  return {
    node: "node_one",
    current: "regular",
    suggested: "deferred",
    reason: "timeouts",
    currentLimitMs: 20_000,
    suggestedLimitMs: 60_000,
    calls: 340,
    timeouts: 12,
    p95DurationMs: 19_000,
    maxDurationMs: 20_100,
    ...overrides,
  };
}

/**
 * A Project's `access` as GET /api/projects/:_id sends it to a viewer of its
 * Team (backend/packages/access/projects.ts, ADR 0030).
 */
export function viewerAccessPlain(): Plain {
  return {
    edit: false,
    editTests: false,
    editSla: false,
    launch: false,
    draft: false,
    deploy: false,
    undeploy: false,
    transfer: false,
    remove: false,
    archive: false,
    locked: false,
  };
}

/**
 * A Project's `access` as GET /api/projects/:_id sends it to its owner or a
 * member of its Team, no admin, while the Project is locked (ADR 0041).
 */
export function lockedAccessPlain(): Plain {
  return {
    edit: true,
    editTests: false,
    editSla: false,
    launch: true,
    draft: true,
    deploy: false,
    undeploy: true,
    transfer: false,
    remove: false,
    archive: false,
    locked: true,
  };
}

/** A Project's `access` as it is sent to an admin, locked or not. */
export function adminAccessPlain(): Plain {
  return {
    edit: true,
    editTests: true,
    editSla: true,
    launch: true,
    draft: true,
    deploy: true,
    undeploy: true,
    transfer: true,
    remove: true,
    archive: true,
    locked: false,
  };
}

/**
 * A pipeline with a required text input, an optional number, and a text and
 * an image output: one output that takes every kind of Check and one that
 * can only be produced.
 */
export function testedPipelinePlain(): Plain {
  return {
    ...smallGraphPipeline(),
    inputs: {
      topic: { order: 1, title: "Topic", type: "string", required: true },
      count: { order: 2, title: "Count", type: "integer" },
    },
    outputs: {
      summary: { order: 1, title: "Summary", type: "string" },
      picture: { order: 2, title: "Picture", type: "image" },
    },
  };
}

/** A Test Case as GET /api/projects/:project/test-cases sends it. */
export function testCasePlain(overrides: Plain = {}): Plain {
  return {
    _id: "01JTESTCASE0000000000000AA",
    project: PROJECT_A_ID,
    name: "Cats summary",
    description: "The summary names the topic",
    inputs: { topic: "Cats" },
    checks: [
      { output: "summary", kind: "contains", expected: "cat" },
      { output: "picture", kind: "produced" },
    ],
    createdAt: "2026-12-30T10:00:00.000Z",
    createdBy: { _id: "user_owner" },
    updatedAt: "2026-12-30T10:00:00.000Z",
    ...overrides,
  };
}

/**
 * A Test Run as GET /api/projects/:project/test-runs/:run sends it: its one
 * case passed. The list sends each result with only `case`, `name`, `launch`,
 * `status` and `finishedAt`.
 */
export function testRunPlain(overrides: Plain = {}): Plain {
  return {
    _id: "01JTESTRUN00000000000000AA",
    project: PROJECT_A_ID,
    target: "canvas",
    full: true,
    status: "passed",
    startedAt: "2026-12-30T11:00:00.000Z",
    startedBy: { _id: "user_owner" },
    finishedAt: "2026-12-30T11:00:20.000Z",
    results: [testResultPlain()],
    ...overrides,
  };
}

/** One case of a Test Run, read in full. */
export function testResultPlain(overrides: Plain = {}): Plain {
  return {
    case: "01JTESTCASE0000000000000AA",
    name: "Cats summary",
    inputs: { topic: "Cats" },
    checks: [
      { output: "summary", kind: "contains", expected: "cat" },
      { output: "picture", kind: "produced" },
    ],
    launch: "launch_test_1",
    status: "passed",
    checkResults: [
      {
        output: "summary",
        kind: "contains",
        expected: "cat",
        passed: true,
        actual: "A cat sleeps",
      },
      { output: "picture", kind: "produced", passed: true },
    ],
    finishedAt: "2026-12-30T11:00:20.000Z",
    ...overrides,
  };
}
