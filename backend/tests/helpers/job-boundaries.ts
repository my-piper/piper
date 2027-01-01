import { vi } from "vitest";
import { history } from "./launch-history";
import { liveStore } from "./live-state";
import { registry } from "./registry";

type Handler = (payload: object) => Promise<unknown>;

const jobDoubles = vi.hoisted(() => ({
  // Real queue declarations register here; payloads go through their real job models.
  handlers: new Map<string, Handler>(),
  plans: new Map<string, ReturnType<typeof vi.fn>>(),
  // a queue's job lookup by id; finds none unless a test says otherwise
  jobs: new Map<string, ReturnType<typeof vi.fn>>(),
  redis: { get: vi.fn(), setEx: vi.fn(), lRange: vi.fn() },
  mongo: {
    users: { updateOne: vi.fn() },
    launchArtefacts: { findOneAndUpdate: vi.fn() },
    nodes: { find: vi.fn(), bulkWrite: vi.fn() },
    nodePackages: { findOne: vi.fn(), updateOne: vi.fn() },
    testRuns: {
      insertOne: vi.fn(),
      findOne: vi.fn(),
      find: vi.fn(),
      updateOne: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  clickhouse: { query: vi.fn() },
  notify: vi.fn(),
  captureException: vi.fn(),
  download: vi.fn(),
  storage: { bucket: vi.fn(), output: vi.fn(), artefact: vi.fn() },
}));

export { jobDoubles };
export { history } from "./launch-history";
export { liveState, liveStore } from "./live-state";
export { registry } from "./registry";

vi.mock("app/queue", async () => {
  const { DelayedError } = await import("bullmq");
  const { toInstance } = await import("utils/transform");

  class JobsQueue<T> {
    plan = vi.fn();
    getJob = vi.fn(async () => undefined);

    constructor(
      private id: string,
      private model: new () => T
    ) {
      jobDoubles.plans.set(id, this.plan);
      jobDoubles.jobs.set(id, this.getJob);
    }

    process(handler: (payload: T) => Promise<unknown>) {
      jobDoubles.handlers.set(this.id, (payload) =>
        handler(toInstance(payload, this.model))
      );
    }
  }

  return { DelayedError, JobsQueue };
});
// The real declarations only construct JobsQueue instances, which are faked above.
vi.mock("app/queues", async () => vi.importActual("app/queues"));
vi.mock("app/redis/redis", () => ({ default: jobDoubles.redis }));
vi.mock("app/redis", async () => ({
  ...(await import("app/redis/utils")),
  default: jobDoubles.redis,
}));
vi.mock("app/mongo", () => ({ default: jobDoubles.mongo }));
vi.mock("app/streams", () => ({
  streams: { pipeline: {} },
}));
vi.mock("app/clickhouse", () => ({
  default: jobDoubles.clickhouse,
}));
vi.mock("app/io", () => ({ notify: jobDoubles.notify }));
vi.mock("app/sentry", () => ({
  default: { captureException: jobDoubles.captureException },
}));
vi.mock("app/storage", () => jobDoubles.storage);
vi.mock("utils/web", () => ({ download: jobDoubles.download }));
vi.mock("packages/deno/execute", () => ({ execute: vi.fn() }));
vi.mock("utils/string", () => ({ sid: () => "fixed-artefact" }));
vi.mock("ulid", () => ({ ulid: () => "fixed-cursor" }));

export function resetJobDoubles() {
  history.clear();
  liveStore.clear();
  registry.clear();
  for (const mock of [
    ...jobDoubles.plans.values(),
    ...Object.values(jobDoubles.redis),
    ...Object.values(jobDoubles.mongo).flatMap((collection) =>
      Object.values(collection)
    ),
    jobDoubles.clickhouse.query,
    jobDoubles.notify,
    jobDoubles.captureException,
    jobDoubles.download,
    ...Object.values(jobDoubles.storage),
  ]) {
    mock.mockReset();
  }

  for (const getJob of jobDoubles.jobs.values()) {
    getJob.mockReset();
    getJob.mockResolvedValue(undefined);
  }
  jobDoubles.redis.get.mockResolvedValue(null);
  jobDoubles.redis.lRange.mockResolvedValue([]);
  jobDoubles.storage.bucket.mockReturnValue(null);
  jobDoubles.mongo.nodes.find.mockReturnValue({ toArray: async () => [] });
  jobDoubles.mongo.nodePackages.findOne.mockResolvedValue(null);
  // an upsert that inserts: the stored artefact is the one written
  jobDoubles.mongo.launchArtefacts.findOneAndUpdate.mockImplementation(
    async ({ _id }, { $setOnInsert }) => ({ _id, ...$setOnInsert })
  );
}

export function runJob(queue: string, payload: object) {
  const handler = jobDoubles.handlers.get(queue);
  if (!handler) throw new Error(`No handler registered for ${queue}`);
  return handler(payload);
}
