import { vi } from "vitest";
import { liveStore } from "./live-state";

const doubles = vi.hoisted(() => ({
  // Redis outside the Launch live state: the Environment and Deploys
  redis: {
    get: vi.fn(),
    type: vi.fn(),
  },

  plans: {
    rapid: vi.fn(),
    regular: vi.fn(),
    deferred: vi.fn(),
    protracted: vi.fn(),
    artefacts: vi.fn(),
    output: vi.fn(),
    inputs: vi.fn(),
    errors: vi.fn(),
    run: vi.fn(),
    interrupted: vi.fn(),
    archive: vi.fn(),
    testResult: vi.fn(),
  },
  // the run_launch job of a waiting Launch, as a freed slot looks it up to
  // wake it; none by default
  runJob: vi.fn(),
  metrics: {
    outputs: vi.fn(),
    finished: vi.fn(),
    errors: vi.fn(),
    nodeRuns: vi.fn(),
    launchRuns: vi.fn(),
    nodeExecutions: vi.fn(),
  },
  // the concurrency Scope of a Deploy's Project, as its Launches read it;
  // none by default (ADR 0034)
  projectScope: vi.fn(),
  execute: vi.fn(),
  notify: vi.fn(),
  insertOne: vi.fn(),
  updateOne: vi.fn(),
  distinct: vi.fn(),
  // which of the asked Projects are archived; none by default (ADR 0042)
  findArchived: vi.fn(),
  // how many Test Cases a Project has; none by default, so it deploys
  // without a Draft (ADR 0040)
  countTestCases: vi.fn(),
  artefact: vi.fn(),
  bucket: vi.fn(),
  captureException: vi.fn(),
}));

export { doubles };
export { liveState, liveStore } from "./live-state";

vi.mock("app/redis/redis", () => ({ default: doubles.redis }));
vi.mock("app/redis", async () => ({
  ...(await import("app/redis/utils")),
  default: doubles.redis,
}));
vi.mock("app/queue", async () => ({
  DelayedError: (await import("bullmq")).DelayedError,
}));
vi.mock("app/queues", () => ({
  queues: {
    nodes: {
      process: {
        rapid: { plan: doubles.plans.rapid },
        regular: { plan: doubles.plans.regular },
        deferred: { plan: doubles.plans.deferred },
        protracted: { plan: doubles.plans.protracted },
      },
    },
    launches: {
      artefacts: { save: { plan: doubles.plans.artefacts } },
      outputs: { set: { plan: doubles.plans.output } },
      inputs: { set: { plan: doubles.plans.inputs } },
      errors: { set: { plan: doubles.plans.errors } },
      run: { plan: doubles.plans.run, getJob: doubles.runJob },
      interrupted: { record: { plan: doubles.plans.interrupted } },
      archive: { plan: doubles.plans.archive },
      testResult: { plan: doubles.plans.testResult },
    },
  },
}));
vi.mock("app/streams", () => ({
  streams: {
    pipeline: {
      metrics: {
        outputs: { send: doubles.metrics.outputs },
        finished: { send: doubles.metrics.finished },
      },
      errors: { send: doubles.metrics.errors },
      runs: {
        nodes: { send: doubles.metrics.nodeRuns },
        launches: { send: doubles.metrics.launchRuns },
        executions: { send: doubles.metrics.nodeExecutions },
      },
    },
  },
}));
vi.mock("app/io", () => ({ notify: doubles.notify }));
vi.mock("app/sentry", () => ({
  default: { captureException: doubles.captureException },
}));
vi.mock("app/mongo", () => ({
  default: {
    launches: {
      insertOne: doubles.insertOne,
      updateOne: doubles.updateOne,
      distinct: doubles.distinct,
    },
    testCases: { countDocuments: doubles.countTestCases },
    projects: { find: doubles.findArchived },
  },
}));
vi.mock("app/storage", () => ({
  artefact: doubles.artefact,
  bucket: doubles.bucket,
}));
vi.mock("packages/deno/execute", () => ({ execute: doubles.execute }));
vi.mock("packages/projects/scope-store", () => ({
  readProjectScope: doubles.projectScope,
  writeProjectScope: vi.fn(),
}));

export function resetExecutionDoubles() {
  liveStore.clear();
  for (const mock of [
    ...Object.values(doubles.redis),
    ...Object.values(doubles.plans),
    ...Object.values(doubles.metrics),
    doubles.runJob,
    doubles.projectScope,
    doubles.execute,
    doubles.notify,
    doubles.insertOne,
    doubles.updateOne,
    doubles.distinct,
    doubles.findArchived,
    doubles.countTestCases,
    doubles.artefact,
    doubles.bucket,
    doubles.captureException,
  ]) {
    mock.mockReset();
  }

  doubles.redis.get.mockResolvedValue(null);
  doubles.runJob.mockResolvedValue(undefined);
  doubles.projectScope.mockResolvedValue(null);
  doubles.updateOne.mockResolvedValue({ modifiedCount: 1 });
  doubles.distinct.mockResolvedValue([]);
  doubles.countTestCases.mockResolvedValue(0);
  doubles.findArchived.mockReturnValue({ toArray: async () => [] });
  doubles.bucket.mockReturnValue(null);
  doubles.execute.mockResolvedValue({
    result: {
      __type: "next",
      outputs: { result: { enabled: false, count: 0 } },
    },
    logs: [],
  });
}
