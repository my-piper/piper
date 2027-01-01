import { httpDoubles } from "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { HTTP_TEST_TIME } from "../../fixtures/http";
import { toInstance } from "utils/transform";
import { Project } from "models/project";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The versions of a Deploy address (ADR 0023): project-http holds
// owner-user/summarizer; member-user is in its Team, admin-user is not.
const ADDRESS = { prefix: "owner-user", slug: "summarizer" };
const OWNER = new User({ _id: "owner-user" });
const MEMBER = new User({ _id: "member-user" });
const STRANGER = new User({ _id: "stranger-user" });
const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });
const LATER = new Date("2026-03-01T00:00:00.000Z");
const LOCKED_MESSAGE =
  "This project is locked: only an admin can deploy it, delete its live deploys or delete the project";

let scenario: ReturnType<typeof httpScenario>;
let deploys: typeof import("packages/deploy");
let drafts: typeof import("packages/deploy/drafts");
let request: typeof import("models/deploy-request");
let errors: typeof import("types/errors");

beforeEach(async () => {
  scenario = httpScenario();
  deployStore.clear();
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && ["owner-user", "member-user"].includes(members)
      ? { _id }
      : null
  );
  vi.resetModules();
  errors = await import("types/errors");
  request = await import("models/deploy-request");
  deploys = await import("packages/deploy");
  drafts = await import("packages/deploy/drafts");
});

function projectFixture(_id = "project-http") {
  return toInstance({ ...scenario.project, _id }, Project);
}

function config(changes: object = {}) {
  return toInstance(
    { ...ADDRESS, whatIsChanged: "A change to the API", ...changes },
    request.DeployRequest
  );
}

function freeze(changes: object = {}, deployer = OWNER, project?: Project) {
  return deploys.freeze(project ?? projectFixture(), config(changes), deployer);
}

function lock() {
  Object.assign(scenario.project, {
    lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
  });
}

function numbers(address = "owner-user/summarizer") {
  return deployStore.versionsAt(address).map(({ version }) => version);
}

describe("numbering the versions of an address", () => {
  it("numbers the versions 1, 2, 3 and makes the newest current", async () => {
    const first = await freeze();
    const second = await freeze();
    const third = await freeze();

    expect([first.version, second.version, third.version]).toEqual([1, 2, 3]);
    expect(numbers()).toEqual([1, 2, 3]);
    expect(deployStore.addresses.get("owner-user/summarizer")).toMatchObject({
      current: third._id,
      lastVersion: 3,
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer"))
    ).toMatchObject({
      _id: third._id,
      version: 3,
    });
  });

  it("numbers every address on its own", async () => {
    await freeze();
    await freeze();

    await freeze({ slug: "notes" });
    await freeze({ prefix: "other-user" }, ADMIN);

    expect(numbers("owner-user/notes")).toEqual([1]);
    expect(numbers("other-user/summarizer")).toEqual([1]);
    expect(numbers()).toEqual([1, 2]);
  });

  it("stores each version under its own id, apart from its address", async () => {
    const first = await freeze();
    const second = await freeze();

    expect(first._id).not.toBe(second._id);
    expect(deployStore.stored.has(first._id)).toBe(true);
    expect(deployStore.stored.has("owner-user/summarizer")).toBe(false);
  });

  it("never reuses a number after a version is deleted", async () => {
    const first = await freeze();
    const second = await freeze();
    await deploys.makeCurrent(OWNER, "project-http", first._id);
    await deploys.deleteVersion(OWNER, "project-http", second._id);

    const third = await freeze();

    expect(third.version).toBe(3);
    expect(numbers()).toEqual([1, 3]);
  });

  it("starts again at 1 once the address is removed", async () => {
    await freeze();
    await freeze();
    await deploys.remove(ADDRESS);

    const again = await freeze();

    expect(again.version).toBe(1);
  });
});

describe("publishing a Draft as a version", () => {
  it("adds a new version, makes it current and keeps who drafted and deployed it", async () => {
    await freeze();
    await drafts.prepareDraft(OWNER, "project-http", {
      ...ADDRESS,
      whatIsChanged: "Reviewed change",
    });
    const draft = deployStore.drafts.get("owner-user/summarizer");
    vi.setSystemTime(LATER);

    await drafts.publishDraft(ADMIN, "project-http", ADDRESS, {
      draftedAt: new Date(draft.draftedAt as string).toISOString(),
    });

    expect(numbers()).toEqual([1, 2]);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 2,
      whatIsChanged: "Reviewed change",
      deployedAt: LATER,
      deployedBy: { _id: "admin-user" },
      draftedBy: { _id: "owner-user" },
      draftedAt: HTTP_TEST_TIME,
    });
    expect(deployStore.addresses.get("owner-user/summarizer")).toMatchObject({
      currentBy: { _id: "admin-user" },
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer"))
    ).toMatchObject({ version: 2 });
    expect(deployStore.drafts.size).toBe(0);
  });
});

describe("making a version current", () => {
  it("points the address and the live copy to the older version, recording who and when", async () => {
    const first = await freeze({ whatIsChanged: "The first change" });
    await freeze({ whatIsChanged: "The second change" });
    vi.setSystemTime(LATER);

    await deploys.makeCurrent(MEMBER, "project-http", first._id);

    expect(deployStore.addresses.get("owner-user/summarizer")).toMatchObject({
      current: first._id,
      currentSince: LATER,
      currentBy: { _id: "member-user" },
      lastVersion: 2,
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer"))
    ).toMatchObject({ _id: first._id, whatIsChanged: "The first change" });
    expect(numbers()).toEqual([1, 2]);
  });

  it("rolls forward again to the newer version", async () => {
    const first = await freeze();
    const second = await freeze();
    await deploys.makeCurrent(OWNER, "project-http", first._id);

    await deploys.makeCurrent(OWNER, "project-http", second._id);

    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 2,
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer"))
    ).toMatchObject({ _id: second._id });
  });

  it("only rewrites the live copy of the version that is current", async () => {
    const only = await freeze();
    deployStore.live.clear();
    vi.setSystemTime(LATER);

    await deploys.makeCurrent(MEMBER, "project-http", only._id);

    expect(deployStore.live.has("deploy:owner-user:summarizer")).toBe(true);
    expect(deployStore.addresses.get("owner-user/summarizer")).toMatchObject({
      currentSince: HTTP_TEST_TIME,
      currentBy: { _id: "owner-user" },
    });
  });

  it.each([{ user: OWNER }, { user: MEMBER }])(
    "refuses $user._id on a locked Project",
    async ({ user }) => {
      const first = await freeze();
      await freeze();
      lock();

      const result = deploys.makeCurrent(user, "project-http", first._id);

      await expect(result).rejects.toThrow(LOCKED_MESSAGE);
      expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
        version: 2,
      });
    }
  );

  it("lets an admin on a locked Project", async () => {
    const first = await freeze();
    await freeze();
    lock();

    await deploys.makeCurrent(ADMIN, "project-http", first._id);

    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 1,
    });
  });

  it.each([OWNER, ADMIN])(
    "refuses $_id on an Archived Project",
    async (user) => {
      const first = await freeze();
      await freeze();
      Object.assign(scenario.project, {
        archive: { createdBy: { _id: "owner-user" }, createdAt: new Date() },
      });

      const result = deploys.makeCurrent(user, "project-http", first._id);

      await expect(result).rejects.toThrow(
        "This project is archived: unarchive it to deploy it or publish a draft"
      );
      expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
        version: 2,
      });
    }
  );

  it("finds no version of another Project", async () => {
    const foreign = seedVersion({
      prefix: "other-user",
      slug: "summarizer",
      project: { _id: "project-2" },
    });

    const result = deploys.makeCurrent(OWNER, "project-http", foreign);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(deployStore.live.size).toBe(0);
  });

  it("finds no version for a stranger", async () => {
    const first = await freeze();

    const result = deploys.makeCurrent(STRANGER, "project-http", first._id);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
  });

  it("writes no live copy for a version whose address was removed meanwhile", async () => {
    const first = await freeze();
    // the version as makeCurrent read it, before the address was removed
    const stale = structuredClone(deployStore.stored.get(first._id));
    await deploys.remove(ADDRESS);
    deployStore.stored.set(first._id, stale);

    const result = deploys.makeCurrent(OWNER, "project-http", first._id);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(deployStore.live.size).toBe(0);
    expect(deployStore.addresses.size).toBe(0);
  });

  it("never takes over the address another Project claimed since", async () => {
    const first = await freeze();
    const stale = structuredClone(deployStore.stored.get(first._id));
    await deploys.remove(ADDRESS);
    deployStore.stored.set(first._id, stale);
    const taken = await freeze({}, OWNER, projectFixture("project-2"));

    const result = deploys.makeCurrent(OWNER, "project-http", first._id);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(deployStore.addresses.get("owner-user/summarizer")).toMatchObject({
      project: "project-2",
      current: taken._id,
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer"))
    ).toMatchObject({ _id: taken._id, project: { _id: "project-2" } });
  });
});

describe("deleting a version", () => {
  it("can no longer be made current once deleted", async () => {
    const first = await freeze();
    await freeze();
    const stale = structuredClone(deployStore.stored.get(first._id));
    await deploys.deleteVersion(OWNER, "project-http", first._id);
    deployStore.stored.set(first._id, stale);

    const result = deploys.makeCurrent(OWNER, "project-http", first._id);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 2,
    });
  });

  it("deletes a version that isn't current", async () => {
    const first = await freeze();
    const second = await freeze();

    await deploys.deleteVersion(MEMBER, "project-http", first._id);

    expect(deployStore.stored.has(first._id)).toBe(false);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      _id: second._id,
    });
  });

  it("refuses the current version with a conflict", async () => {
    await freeze();
    const second = await freeze();

    const result = deploys.deleteVersion(OWNER, "project-http", second._id);

    await expect(result).rejects.toBeInstanceOf(errors.ConflictError);
    expect(numbers()).toEqual([1, 2]);
  });

  it.each([{ user: OWNER }, { user: MEMBER }])(
    "lets $user._id delete one on a locked Project",
    async ({ user }) => {
      const first = await freeze();
      await freeze();
      lock();

      await deploys.deleteVersion(user, "project-http", first._id);

      expect(numbers()).toEqual([2]);
    }
  );

  it("finds no version for a stranger", async () => {
    const first = await freeze();
    await freeze();

    const result = deploys.deleteVersion(STRANGER, "project-http", first._id);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(numbers()).toEqual([1, 2]);
  });

  it("finds no version of another Project", async () => {
    const foreign = seedVersion(
      {
        prefix: "other-user",
        slug: "summarizer",
        project: { _id: "project-2" },
      },
      { current: false }
    );

    const result = deploys.deleteVersion(OWNER, "project-http", foreign);

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(deployStore.stored.has(foreign)).toBe(true);
  });
});

describe("removing an address", () => {
  it("removes every version, the address and the live copy", async () => {
    await freeze();
    await freeze();
    await freeze({ slug: "notes" });

    const removed = await deploys.remove(ADDRESS);

    expect(removed).toBe(true);
    expect(numbers()).toEqual([]);
    expect([...deployStore.addresses.keys()]).toEqual(["owner-user/notes"]);
    expect([...deployStore.live.keys()]).toEqual(["deploy:owner-user:notes"]);
  });

  it("frees the address for another Project", async () => {
    await freeze();
    const other = projectFixture("project-2");
    await deploys.remove(ADDRESS);

    const taken = await freeze({}, OWNER, other);

    expect(taken.version).toBe(1);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      project: { _id: "project-2" },
    });
  });
});

describe("listing the versions of a Project", () => {
  it("names who made the current version current", async () => {
    await freeze();
    await freeze();
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "member-user", name: "Mia Member" },
    ]);
    const first = deployStore.versionsAt("owner-user/summarizer")[0]._id;
    await deploys.makeCurrent(MEMBER, "project-http", first);

    const versions = await deploys.listProjectDeploys(OWNER, "project-http");

    expect(
      versions.map(({ version, current, currentBy }) => ({
        version,
        current,
        currentBy,
      }))
    ).toEqual([
      { version: 2, current: false, currentBy: undefined },
      {
        version: 1,
        current: true,
        currentBy: new User({ _id: "member-user", name: "Mia Member" }),
      },
    ]);
  });
});
