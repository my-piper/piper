import { vi } from "vitest";
import "./live-state";
import { registry } from "./registry";
import { storeTestRuns } from "./test-run-store";

const httpDoubles = vi.hoisted(() => ({
  users: {
    findOne: vi.fn(),
    find: vi.fn(),
    insertOne: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
    countDocuments: vi.fn(),
    updateMany: vi.fn(),
  },
  usersCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  teams: {
    findOne: vi.fn(),
    find: vi.fn(),
    insertOne: vi.fn(),
    updateOne: vi.fn(),
    updateMany: vi.fn(),
    deleteOne: vi.fn(),
  },
  teamsCursor: { sort: vi.fn(), toArray: vi.fn() },
  projects: {
    countDocuments: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    distinct: vi.fn(),
    aggregate: vi.fn(),
    bulkWrite: vi.fn(),
    insertOne: vi.fn(),
    updateOne: vi.fn(),
    updateMany: vi.fn(),
    deleteOne: vi.fn(),
  },
  projectsCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  // in memory once a test installs storeScopeClaims() (helpers/scope-claims)
  scopeClaims: {
    findOne: vi.fn(),
    find: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
  },
  projectsAggregation: { toArray: vi.fn() },
  projectComments: {
    find: vi.fn(),
    insertOne: vi.fn(),
    countDocuments: vi.fn(),
    deleteMany: vi.fn(),
  },
  projectCommentsCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  testCases: {
    find: vi.fn(),
    findOne: vi.fn(),
    insertOne: vi.fn(),
    insertMany: vi.fn(),
    findOneAndUpdate: vi.fn(),
    countDocuments: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
  },
  testCasesCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  testRuns: {
    insertOne: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    updateOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
    aggregate: vi.fn(),
  },
  launches: {
    findOne: vi.fn(),
    find: vi.fn(),
    insertOne: vi.fn(),
    distinct: vi.fn(),
    deleteOne: vi.fn(),
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
  },
  launchesCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  launchesAggregation: { toArray: vi.fn() },
  launchArtefacts: { deleteMany: vi.fn(), find: vi.fn() },
  launchArtefactsCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  launchNodes: { deleteMany: vi.fn(), find: vi.fn(), findOne: vi.fn() },
  launchNodesCursor: { toArray: vi.fn() },
  pipelineSnapshots: { findOne: vi.fn() },
  nodes: {
    findOne: vi.fn(),
    find: vi.fn(),
    aggregate: vi.fn(),
    updateOne: vi.fn(),
    bulkWrite: vi.fn(),
  },
  nodesCursor: { toArray: vi.fn() },
  deploys: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
  },
  deploysCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  deployDrafts: {
    find: vi.fn(),
    findOne: vi.fn(),
    updateOne: vi.fn(),
    replaceOne: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
  },
  assets: { deleteOne: vi.fn(), find: vi.fn(), insertOne: vi.fn() },
  assetsCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  storage: { artefact: vi.fn() },
  s3: { load: vi.fn(), upload: vi.fn() },
  nodePackages: {
    findOne: vi.fn(),
    find: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
  },
  settings: {
    findOne: vi.fn(),
    insertOne: vi.fn(),
    replaceOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
  },
  apiTokens: {
    findOne: vi.fn(),
    find: vi.fn(),
    insertOne: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
    countDocuments: vi.fn(),
  },
  tagColors: { find: vi.fn(), updateOne: vi.fn(), deleteOne: vi.fn() },
  tagColorsCursor: { toArray: vi.fn() },
  notify: vi.fn(),
  // the run_launch job of a waiting Launch, as a saved Project Scope looks
  // it up to wake it; none by default
  runJob: vi.fn(),
  redis: {
    get: vi.fn(),
    getDel: vi.fn(),
    GET: vi.fn(),
    setEx: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    type: vi.fn(),
    EXISTS: vi.fn(),
    scriptLoad: vi.fn(),
    evalSha: vi.fn(),
    lRange: vi.fn(),
    sMembers: vi.fn(),
    publish: vi.fn(),
  },
  plans: {
    rapid: vi.fn(),
    regular: vi.fn(),
    deferred: vi.fn(),
    protracted: vi.fn(),
    inputs: vi.fn(),
    interrupted: vi.fn(),
    run: vi.fn(),
    testResult: vi.fn(),
  },
  clickhouse: { query: vi.fn(), insert: vi.fn() },
  sendEmail: vi.fn(),
  axios: vi.fn(),
  execute: vi.fn(),
  captureException: vi.fn(),
}));

export { httpDoubles };
export { liveState, liveStore } from "./live-state";
export { registry } from "./registry";

vi.mock("app/mongo", () => ({
  default: {
    users: httpDoubles.users,
    projects: httpDoubles.projects,
    projectComments: httpDoubles.projectComments,
    testCases: httpDoubles.testCases,
    testRuns: httpDoubles.testRuns,
    launches: httpDoubles.launches,
    launchArtefacts: httpDoubles.launchArtefacts,
    launchNodes: httpDoubles.launchNodes,
    pipelineSnapshots: httpDoubles.pipelineSnapshots,
    nodes: httpDoubles.nodes,
    nodePackages: httpDoubles.nodePackages,
    deploys: httpDoubles.deploys,
    deployDrafts: httpDoubles.deployDrafts,
    scopeClaims: httpDoubles.scopeClaims,
    teams: httpDoubles.teams,
    assets: httpDoubles.assets,
    settings: httpDoubles.settings,
    apiTokens: httpDoubles.apiTokens,
    tagColors: httpDoubles.tagColors,
  },
}));
vi.mock("app/redis/redis", () => ({
  default: httpDoubles.redis,
}));
vi.mock("app/redis", async () => ({
  ...(await import("app/redis/utils")),
  default: httpDoubles.redis,
}));
vi.mock("app/io", () => ({ notify: httpDoubles.notify }));
vi.mock("app/sentry", () => ({
  default: { captureException: httpDoubles.captureException },
}));
// the URL handling of storage is real; only S3 behind it is a double
vi.mock("app/s3", () => ({
  load: httpDoubles.s3.load,
  upload: httpDoubles.s3.upload,
}));
vi.mock("app/storage", async () => ({
  ...(await vi.importActual<object>("app/storage")),
  artefact: httpDoubles.storage.artefact,
}));
vi.mock("app/queues", () => ({
  queues: {
    nodes: {
      process: {
        rapid: { plan: httpDoubles.plans.rapid },
        regular: { plan: httpDoubles.plans.regular },
        deferred: { plan: httpDoubles.plans.deferred },
        protracted: { plan: httpDoubles.plans.protracted },
      },
    },
    launches: {
      inputs: { set: { plan: httpDoubles.plans.inputs } },
      interrupted: { record: { plan: httpDoubles.plans.interrupted } },
      run: { plan: httpDoubles.plans.run, getJob: httpDoubles.runJob },
      testResult: { plan: httpDoubles.plans.testResult },
    },
  },
}));
vi.mock("app/clickhouse", () => ({
  default: httpDoubles.clickhouse,
}));
vi.mock("app/mailer", () => ({
  sendEmail: httpDoubles.sendEmail,
}));
// Outbound HTTP (email verification, captcha, remote assets) is rejected unless a test stubs it.
vi.mock("axios", () => ({
  default: Object.assign(httpDoubles.axios, {
    create: () => httpDoubles.axios,
  }),
}));
vi.mock("packages/deno/execute", () => ({ execute: httpDoubles.execute }));
vi.mock("utils/string", () => ({ sid: () => "http-generated-id" }));
vi.mock("ulid", () => ({ ulid: () => "http-generated-cursor" }));

export function resetHttpDoubles() {
  registry.clear();
  for (const mock of [
    ...Object.values(httpDoubles.users),
    ...Object.values(httpDoubles.usersCursor),
    ...Object.values(httpDoubles.teams),
    ...Object.values(httpDoubles.teamsCursor),
    ...Object.values(httpDoubles.projects),
    ...Object.values(httpDoubles.projectsCursor),
    ...Object.values(httpDoubles.projectsAggregation),
    ...Object.values(httpDoubles.scopeClaims),
    ...Object.values(httpDoubles.projectComments),
    ...Object.values(httpDoubles.projectCommentsCursor),
    ...Object.values(httpDoubles.testCases),
    ...Object.values(httpDoubles.testCasesCursor),
    ...Object.values(httpDoubles.testRuns),
    ...Object.values(httpDoubles.launches),
    ...Object.values(httpDoubles.launchesCursor),
    ...Object.values(httpDoubles.launchesAggregation),
    ...Object.values(httpDoubles.launchNodesCursor),
    ...Object.values(httpDoubles.launchArtefacts),
    ...Object.values(httpDoubles.launchArtefactsCursor),
    ...Object.values(httpDoubles.launchNodes),
    ...Object.values(httpDoubles.pipelineSnapshots),
    ...Object.values(httpDoubles.nodes),
    ...Object.values(httpDoubles.nodesCursor),
    ...Object.values(httpDoubles.deploys),
    ...Object.values(httpDoubles.deploysCursor),
    ...Object.values(httpDoubles.deployDrafts),
    ...Object.values(httpDoubles.assets),
    ...Object.values(httpDoubles.assetsCursor),
    ...Object.values(httpDoubles.storage),
    ...Object.values(httpDoubles.s3),
    ...Object.values(httpDoubles.nodePackages),
    ...Object.values(httpDoubles.settings),
    ...Object.values(httpDoubles.apiTokens),
    ...Object.values(httpDoubles.tagColors),
    ...Object.values(httpDoubles.tagColorsCursor),
    httpDoubles.notify,
    httpDoubles.runJob,
    ...Object.values(httpDoubles.redis),
    ...Object.values(httpDoubles.plans),
    ...Object.values(httpDoubles.clickhouse),
    httpDoubles.sendEmail,
    httpDoubles.axios,
    httpDoubles.execute,
    httpDoubles.captureException,
  ])
    mock.mockReset();

  httpDoubles.users.find.mockReturnValue(httpDoubles.usersCursor);
  httpDoubles.usersCursor.sort.mockReturnValue(httpDoubles.usersCursor);
  httpDoubles.usersCursor.limit.mockReturnValue(httpDoubles.usersCursor);
  httpDoubles.usersCursor.toArray.mockResolvedValue([]);
  httpDoubles.teams.find.mockReturnValue(httpDoubles.teamsCursor);
  httpDoubles.teamsCursor.sort.mockReturnValue(httpDoubles.teamsCursor);
  httpDoubles.teamsCursor.toArray.mockResolvedValue([]);
  httpDoubles.projects.find.mockReturnValue(httpDoubles.projectsCursor);
  httpDoubles.projectsCursor.sort.mockReturnValue(httpDoubles.projectsCursor);
  httpDoubles.projectsCursor.limit.mockReturnValue(httpDoubles.projectsCursor);
  httpDoubles.projectsCursor.toArray.mockResolvedValue([]);
  httpDoubles.projects.distinct.mockResolvedValue([]);
  httpDoubles.tagColors.find.mockReturnValue(httpDoubles.tagColorsCursor);
  httpDoubles.tagColorsCursor.toArray.mockResolvedValue([]);
  httpDoubles.projectComments.find.mockReturnValue(
    httpDoubles.projectCommentsCursor
  );
  httpDoubles.projectCommentsCursor.sort.mockReturnValue(
    httpDoubles.projectCommentsCursor
  );
  httpDoubles.projectCommentsCursor.limit.mockReturnValue(
    httpDoubles.projectCommentsCursor
  );
  httpDoubles.projectCommentsCursor.toArray.mockResolvedValue([]);
  httpDoubles.projectComments.countDocuments.mockResolvedValue(0);
  httpDoubles.testCases.find.mockReturnValue(httpDoubles.testCasesCursor);
  httpDoubles.testCasesCursor.sort.mockReturnValue(httpDoubles.testCasesCursor);
  httpDoubles.testCasesCursor.limit.mockReturnValue(
    httpDoubles.testCasesCursor
  );
  httpDoubles.testCasesCursor.toArray.mockResolvedValue([]);
  httpDoubles.testCases.findOne.mockResolvedValue(null);
  httpDoubles.testCases.findOneAndUpdate.mockResolvedValue(null);
  httpDoubles.testCases.countDocuments.mockResolvedValue(0);
  // no Test Runs; suites that need them call storeTestRuns (test-run-store)
  storeTestRuns(httpDoubles.testRuns);
  httpDoubles.nodes.find.mockReturnValue(httpDoubles.nodesCursor);
  httpDoubles.nodesCursor.toArray.mockResolvedValue([]);
  httpDoubles.deploys.find.mockReturnValue(httpDoubles.deploysCursor);
  httpDoubles.deploysCursor.sort.mockReturnValue(httpDoubles.deploysCursor);
  httpDoubles.deploysCursor.limit.mockReturnValue(httpDoubles.deploysCursor);
  httpDoubles.deploysCursor.toArray.mockResolvedValue([]);
  httpDoubles.assets.find.mockReturnValue(httpDoubles.assetsCursor);
  httpDoubles.assetsCursor.sort.mockReturnValue(httpDoubles.assetsCursor);
  httpDoubles.assetsCursor.limit.mockReturnValue(httpDoubles.assetsCursor);
  httpDoubles.assetsCursor.toArray.mockResolvedValue([]);
  httpDoubles.launchArtefacts.find.mockReturnValue(
    httpDoubles.launchArtefactsCursor
  );
  httpDoubles.launchArtefactsCursor.sort.mockReturnValue(
    httpDoubles.launchArtefactsCursor
  );
  httpDoubles.launchArtefactsCursor.limit.mockReturnValue(
    httpDoubles.launchArtefactsCursor
  );
  httpDoubles.launchArtefactsCursor.toArray.mockResolvedValue([]);
  httpDoubles.launches.distinct.mockResolvedValue([]);
  httpDoubles.launches.countDocuments.mockResolvedValue(0);
  httpDoubles.launches.find.mockReturnValue(httpDoubles.launchesCursor);
  httpDoubles.launchesCursor.sort.mockReturnValue(httpDoubles.launchesCursor);
  httpDoubles.launchesCursor.limit.mockReturnValue(httpDoubles.launchesCursor);
  httpDoubles.launchesCursor.toArray.mockResolvedValue([]);
  httpDoubles.launches.aggregate.mockReturnValue(
    httpDoubles.launchesAggregation
  );
  httpDoubles.launchesAggregation.toArray.mockResolvedValue([]);
  // nothing archived
  httpDoubles.launchNodes.find.mockReturnValue(httpDoubles.launchNodesCursor);
  httpDoubles.launchNodesCursor.toArray.mockResolvedValue([]);
  httpDoubles.launchNodes.findOne.mockResolvedValue(null);
  httpDoubles.pipelineSnapshots.findOne.mockResolvedValue(null);
  httpDoubles.projects.aggregate.mockReturnValue(
    httpDoubles.projectsAggregation
  );
  httpDoubles.projectsAggregation.toArray.mockResolvedValue([]);
  httpDoubles.settings.findOne.mockResolvedValue(null);
  httpDoubles.deployDrafts.findOne.mockResolvedValue(null);
  httpDoubles.settings.replaceOne.mockResolvedValue({ acknowledged: true });
  // answers the document stored before, as `returnDocument: "before"`
  httpDoubles.settings.findOneAndUpdate.mockImplementation(() =>
    httpDoubles.settings.findOne()
  );
  httpDoubles.users.countDocuments.mockResolvedValue(0);
  httpDoubles.redis.get.mockResolvedValue(null);
  httpDoubles.runJob.mockResolvedValue(undefined);
  httpDoubles.redis.GET.mockResolvedValue(null);
  httpDoubles.redis.EXISTS.mockResolvedValue(0);
  httpDoubles.redis.scriptLoad.mockResolvedValue("http-test-script");
  httpDoubles.redis.evalSha.mockResolvedValue("1");
  httpDoubles.redis.lRange.mockResolvedValue([]);
  httpDoubles.redis.sMembers.mockResolvedValue([]);
  httpDoubles.axios.mockRejectedValue(
    new Error("Unexpected external HTTP request in an HTTP contract test")
  );
  httpDoubles.execute.mockResolvedValue({ result: 1, logs: [] });
  // no analytics recorded
  httpDoubles.clickhouse.query.mockResolvedValue({ json: async () => [] });
}

/**
 * Stores the `auth` settings document; unset fields keep their defaults.
 * Set it before an app's first request: each app caches its settings.
 */
export function storeAuthSettings(settings: object) {
  httpDoubles.settings.findOne.mockResolvedValue({ _id: "auth", ...settings });
}
