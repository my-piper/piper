import { vi } from "vitest";
import "./live-state";
import { registry } from "./registry";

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
  projectsAggregation: { toArray: vi.fn() },
  projectComments: {
    find: vi.fn(),
    insertOne: vi.fn(),
    countDocuments: vi.fn(),
    deleteMany: vi.fn(),
  },
  projectCommentsCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  launches: {
    findOne: vi.fn(),
    find: vi.fn(),
    insertOne: vi.fn(),
    distinct: vi.fn(),
    deleteOne: vi.fn(),
    countDocuments: vi.fn(),
  },
  launchesCursor: { sort: vi.fn(), limit: vi.fn(), toArray: vi.fn() },
  launchArtefacts: { deleteMany: vi.fn() },
  launchNodes: { deleteMany: vi.fn(), find: vi.fn(), findOne: vi.fn() },
  launchNodesCursor: { toArray: vi.fn() },
  chatMessages: { find: vi.fn(), deleteMany: vi.fn() },
  chatMessagesCursor: { sort: vi.fn(), toArray: vi.fn() },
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
  assets: { deleteOne: vi.fn() },
  batches: { find: vi.fn() },
  batchesCursor: { toArray: vi.fn() },
  storage: { artefact: vi.fn() },
  nodePackages: {
    findOne: vi.fn(),
    find: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
  },
  settings: { findOne: vi.fn(), insertOne: vi.fn(), replaceOne: vi.fn() },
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
  redis: {
    get: vi.fn(),
    getDel: vi.fn(),
    GET: vi.fn(),
    setEx: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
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
    launches: httpDoubles.launches,
    launchArtefacts: httpDoubles.launchArtefacts,
    launchNodes: httpDoubles.launchNodes,
    chatMessages: httpDoubles.chatMessages,
    nodes: httpDoubles.nodes,
    nodePackages: httpDoubles.nodePackages,
    deploys: httpDoubles.deploys,
    deployDrafts: httpDoubles.deployDrafts,
    teams: httpDoubles.teams,
    assets: httpDoubles.assets,
    batches: httpDoubles.batches,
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
vi.mock("app/storage", () => ({ artefact: httpDoubles.storage.artefact }));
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
    ...Object.values(httpDoubles.projectComments),
    ...Object.values(httpDoubles.projectCommentsCursor),
    ...Object.values(httpDoubles.launches),
    ...Object.values(httpDoubles.launchesCursor),
    ...Object.values(httpDoubles.launchNodesCursor),
    ...Object.values(httpDoubles.launchArtefacts),
    ...Object.values(httpDoubles.launchNodes),
    ...Object.values(httpDoubles.chatMessages),
    ...Object.values(httpDoubles.chatMessagesCursor),
    ...Object.values(httpDoubles.nodes),
    ...Object.values(httpDoubles.nodesCursor),
    ...Object.values(httpDoubles.deploys),
    ...Object.values(httpDoubles.deploysCursor),
    ...Object.values(httpDoubles.deployDrafts),
    ...Object.values(httpDoubles.assets),
    ...Object.values(httpDoubles.batches),
    ...Object.values(httpDoubles.batchesCursor),
    ...Object.values(httpDoubles.storage),
    ...Object.values(httpDoubles.nodePackages),
    ...Object.values(httpDoubles.settings),
    ...Object.values(httpDoubles.apiTokens),
    ...Object.values(httpDoubles.tagColors),
    ...Object.values(httpDoubles.tagColorsCursor),
    httpDoubles.notify,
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
  httpDoubles.nodes.find.mockReturnValue(httpDoubles.nodesCursor);
  httpDoubles.nodesCursor.toArray.mockResolvedValue([]);
  httpDoubles.deploys.find.mockReturnValue(httpDoubles.deploysCursor);
  httpDoubles.deploysCursor.sort.mockReturnValue(httpDoubles.deploysCursor);
  httpDoubles.deploysCursor.limit.mockReturnValue(httpDoubles.deploysCursor);
  httpDoubles.deploysCursor.toArray.mockResolvedValue([]);
  httpDoubles.batches.find.mockReturnValue(httpDoubles.batchesCursor);
  httpDoubles.batchesCursor.toArray.mockResolvedValue([]);
  httpDoubles.launches.distinct.mockResolvedValue([]);
  httpDoubles.launches.countDocuments.mockResolvedValue(0);
  httpDoubles.launches.find.mockReturnValue(httpDoubles.launchesCursor);
  httpDoubles.launchesCursor.sort.mockReturnValue(httpDoubles.launchesCursor);
  httpDoubles.launchesCursor.limit.mockReturnValue(httpDoubles.launchesCursor);
  httpDoubles.launchesCursor.toArray.mockResolvedValue([]);
  // nothing archived
  httpDoubles.launchNodes.find.mockReturnValue(httpDoubles.launchNodesCursor);
  httpDoubles.launchNodesCursor.toArray.mockResolvedValue([]);
  httpDoubles.launchNodes.findOne.mockResolvedValue(null);
  httpDoubles.chatMessages.find.mockReturnValue(httpDoubles.chatMessagesCursor);
  httpDoubles.chatMessagesCursor.sort.mockReturnValue(
    httpDoubles.chatMessagesCursor
  );
  httpDoubles.chatMessagesCursor.toArray.mockResolvedValue([]);
  httpDoubles.projects.aggregate.mockReturnValue(
    httpDoubles.projectsAggregation
  );
  httpDoubles.projectsAggregation.toArray.mockResolvedValue([]);
  httpDoubles.settings.findOne.mockResolvedValue(null);
  httpDoubles.deployDrafts.findOne.mockResolvedValue(null);
  httpDoubles.settings.replaceOne.mockResolvedValue({ acknowledged: true });
  httpDoubles.users.countDocuments.mockResolvedValue(0);
  httpDoubles.redis.get.mockResolvedValue(null);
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
}

/**
 * Stores the `auth` settings document; unset fields keep their defaults.
 * Set it before an app's first request: each app caches its settings.
 */
export function storeAuthSettings(settings: object) {
  httpDoubles.settings.findOne.mockResolvedValue({ _id: "auth", ...settings });
}
