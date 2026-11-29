import { DataError, NotFoundError } from "core-kit/types/errors";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  nodePackages: { findOne: vi.fn() },
  nodes: { find: vi.fn() },
  nodesCursor: { toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { nodePackages: doubles.nodePackages, nodes: doubles.nodes },
}));

const { exportNodePackage } = await import(
  "packages/node-packages/export-node-package"
);

const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });
const ENGINEER = new User({ _id: "engineer-user", roles: [UserRole.engineer] });

function storedPackage(isPublic: boolean) {
  return {
    _id: "art",
    title: "Art",
    version: 2,
    public: isPublic,
    cursor: "c",
  };
}

beforeEach(() => {
  doubles.nodes.find.mockReturnValue(doubles.nodesCursor);
  doubles.nodesCursor.toArray.mockResolvedValue([
    { _id: "upscale", title: "Upscale", package: "art" },
  ]);
});

describe("exporting a Node Package", () => {
  it("exports a public package with its Nodes and without its cursor", async () => {
    doubles.nodePackages.findOne.mockResolvedValue(storedPackage(true));

    const exported = await exportNodePackage(ENGINEER, "art");

    expect(exported.cursor).toBeUndefined();
    expect([...exported.nodes.keys()]).toEqual(["upscale"]);
    expect(doubles.nodes.find).toHaveBeenCalledWith({ package: "art" });
  });

  it("exports a private package for admins", async () => {
    doubles.nodePackages.findOne.mockResolvedValue(storedPackage(false));

    const exported = await exportNodePackage(ADMIN, "art");

    expect(exported._id).toBe("art");
  });

  it("refuses a private package to other users before reading its Nodes", async () => {
    doubles.nodePackages.findOne.mockResolvedValue(storedPackage(false));

    const exporting = exportNodePackage(ENGINEER, "art");

    await expect(exporting).rejects.toThrow(DataError);
    await expect(exporting).rejects.toThrow("You aren't admin");
    expect(doubles.nodes.find).not.toHaveBeenCalled();
  });

  it("answers not found for a missing package", async () => {
    doubles.nodePackages.findOne.mockResolvedValue(null);

    const exporting = exportNodePackage(ADMIN, "art");

    await expect(exporting).rejects.toBeInstanceOf(NotFoundError);
  });
});
