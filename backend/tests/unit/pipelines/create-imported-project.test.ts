import { toInstance } from "utils/transform";
import { Pipeline } from "models/pipeline";
import { User } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  projects: { insertOne: vi.fn(), find: vi.fn() },
  titlesCursor: { limit: vi.fn(), toArray: vi.fn() },
  users: { find: vi.fn() },
  usersCursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { projects: doubles.projects, users: doubles.users },
}));

const { createImportedProject } = await import(
  "packages/pipelines/create-imported-project"
);

const USER = new User({ _id: "user-1" });

function insertedProject() {
  return doubles.projects.insertOne.mock.calls[0][0];
}

beforeEach(() => {
  doubles.projects.insertOne.mockResolvedValue({ insertedId: "project-1" });
  doubles.projects.find.mockReturnValue(doubles.titlesCursor);
  doubles.titlesCursor.limit.mockReturnValue(doubles.titlesCursor);
  doubles.titlesCursor.toArray.mockResolvedValue([]);
  doubles.users.find.mockReturnValue(doubles.usersCursor);
  doubles.usersCursor.toArray.mockResolvedValue([]);
});

describe("saving an imported Pipeline as a Project", () => {
  it("tags the Project with the Pipeline's tags", async () => {
    const pipeline = toInstance(
      { name: "Image upscaler", tags: ["images", "upscale"] },
      Pipeline
    );

    const project = await createImportedProject(USER, {
      pipeline,
      launchRequest: null,
    });

    expect(insertedProject().tags).toEqual(["images", "upscale"]);
    expect(project["tags"]).toEqual(["images", "upscale"]);
  });

  it("leaves a Project of a Pipeline without tags untagged", async () => {
    const pipeline = toInstance({ name: "Image upscaler" }, Pipeline);

    await createImportedProject(USER, { pipeline, launchRequest: null });

    expect(insertedProject().tags).toBeUndefined();
  });
});
