import { toPlain } from "core-kit/packages/transform";
import { ImageData, StringData } from "models/launch";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => {
  const cursor = {
    sort: vi.fn(),
    limit: vi.fn(),
    toArray: vi.fn(),
  };
  return { cursor, launchArtefacts: { find: vi.fn() } };
});

vi.mock("app/mongo", () => ({
  default: { launchArtefacts: doubles.launchArtefacts },
}));

const { listArtefacts } = await import("packages/artefacts/list-artefacts");

const STORED = {
  _id: "artefact-1",
  project: "project-1",
  launch: "launch-1",
  node: "node-1",
  filledAt: new Date("2025-01-01T00:00:00.000Z"),
  launchedBy: { _id: "owner-user" },
  type: "image",
  title: "Picture",
  data: { format: "png", url: "https://cdn/a.png", width: 2, height: 1 },
  cursor: "01HZY0000000000000000000AB",
};

beforeEach(() => {
  doubles.launchArtefacts.find.mockReturnValue(doubles.cursor);
  doubles.cursor.sort.mockReturnValue(doubles.cursor);
  doubles.cursor.limit.mockReturnValue(doubles.cursor);
  doubles.cursor.toArray.mockResolvedValue([STORED]);
});

describe("listing Launch Artefacts", () => {
  it("reads the stored artefact through its model, data included", async () => {
    const user = new User({ _id: "owner-user" });

    const [artefact] = await listArtefacts(user, {});

    expect(artefact.data).toBeInstanceOf(ImageData);
    expect(toPlain(artefact)).toEqual(STORED);
  });

  it.each([
    { type: "string[]", data: { value: "a, b" }, model: StringData },
    { type: "archive", data: { url: "https://cdn/a.zip" }, model: Object },
  ])("keeps the data of a $type artefact", async ({ type, data, model }) => {
    doubles.cursor.toArray.mockResolvedValue([{ ...STORED, type, data }]);
    const user = new User({ _id: "owner-user" });

    const [artefact] = await listArtefacts(user, {});

    expect(artefact.data).toBeInstanceOf(model);
    expect(toPlain(artefact)).toEqual({ ...STORED, type, data });
  });

  it.each([
    {
      user: new User({ _id: "owner-user" }),
      filter: { "launchedBy._id": "owner-user", type: "image" },
    },
    {
      user: new User({ _id: "admin-user", roles: [UserRole.admin] }),
      filter: { type: "image" },
    },
  ])("shows $user._id the artefacts it may see", async ({ user, filter }) => {
    await listArtefacts(user, { type: "image" });

    expect(doubles.launchArtefacts.find).toHaveBeenCalledWith(filter);
  });
});
