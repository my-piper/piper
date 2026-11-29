import type { Logger } from "core-kit/packages/logger";
import { pipelineFixture } from "../../fixtures/pipeline";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  redis: { keys: vi.fn(), get: vi.fn(), del: vi.fn() },
  mongo: {
    projects: { find: vi.fn(), updateOne: vi.fn() },
    deploys: { find: vi.fn() },
  },
}));

vi.mock("core-kit/packages/redis", () => ({ default: doubles.redis }));
vi.mock("core-kit/packages/redis/redis", () => ({ default: doubles.redis }));
vi.mock("app/mongo", () => ({ default: doubles.mongo }));

const { migrateUserEnvironments } = await import(
  "packages/environment/migrate-user-environments"
);

function pipelineDeclaring(names: string[]) {
  const plain = pipelineFixture();
  Object.assign(plain.nodes.echo_node, {
    environment: Object.fromEntries(
      names.map((name) => [name, { type: "string" }])
    ),
  });
  return plain;
}

function found(documents: object[]) {
  return { toArray: async () => documents };
}

let logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

beforeEach(() => {
  for (const double of [
    ...Object.values(doubles.redis),
    doubles.mongo.projects.find,
    doubles.mongo.projects.updateOne,
    doubles.mongo.deploys.find,
  ]) {
    double.mockReset();
  }
  logger = { info: vi.fn(), warn: vi.fn() };
  doubles.redis.keys.mockResolvedValue(["environment:owner-1"]);
  doubles.redis.get.mockResolvedValue(
    JSON.stringify({ variables: { TOKEN: "t", UNUSED: "u" } })
  );
  doubles.mongo.projects.find.mockReturnValue(
    found([{ _id: "project-1", pipeline: pipelineDeclaring(["TOKEN"]) }])
  );
  doubles.mongo.deploys.find.mockReturnValue(
    found([
      {
        prefix: "team",
        slug: "echo",
        pipeline: pipelineDeclaring(["TOKEN"]),
      },
    ])
  );
});

describe("moving User Environments onto Projects", () => {
  it("copies the User Variables a Project read and drops the User Environment", async () => {
    await migrateUserEnvironments(false, logger as unknown as Logger);

    expect(doubles.redis.keys).toHaveBeenCalledWith("environment:*");
    expect(doubles.mongo.projects.find).toHaveBeenCalledWith(
      { "createdBy._id": "owner-1" },
      { projection: { pipeline: 1, environment: 1 } }
    );
    expect(doubles.mongo.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-1" },
      {
        $set: {
          environment: expect.objectContaining({ variables: { TOKEN: "t" } }),
        },
      }
    );
    expect(doubles.redis.del).toHaveBeenCalledExactlyOnceWith(
      "environment:owner-1"
    );
    expect(logger.info).toHaveBeenCalledWith("User owner-1 drops: UNUSED");
    expect(logger.warn).toHaveBeenCalledWith(
      "Deploy team/echo now reads from the Global Environment: TOKEN"
    );
  });

  it("only reports on a dry run", async () => {
    await migrateUserEnvironments(true, logger as unknown as Logger);

    expect(doubles.mongo.projects.updateOne).not.toHaveBeenCalled();
    expect(doubles.redis.del).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith("Project project-1: TOKEN");
  });
});
