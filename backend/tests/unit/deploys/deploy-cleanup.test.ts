import { httpDoubles } from "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { toInstance } from "utils/transform";
import { Project } from "models/project";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Keeping the last versions of each Deploy address (#786): project-http holds
// owner-user/summarizer; member-user is in its Team, admin-user is not.
const ADDRESS = { prefix: "owner-user", slug: "summarizer" };
const OWNER = new User({ _id: "owner-user" });
const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });

let scenario: ReturnType<typeof httpScenario>;
let deploys: typeof import("packages/deploy");
let drafts: typeof import("packages/deploy/drafts");
let request: typeof import("models/deploy-request");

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

function keep(keepDeploys: number | null) {
  deployStore.projects.set("project-http", {
    _id: "project-http",
    ...(keepDeploys !== null && { keepDeploys }),
  });
}

async function deployTimes(count: number) {
  const ids: string[] = [];
  for (let day = 1; day <= count; day += 1) {
    vi.setSystemTime(new Date(Date.UTC(2026, 0, day)));
    ids.push((await freeze())._id);
  }
  return ids;
}

describe("cleaning up after a new version", () => {
  it("keeps the newest versions, N in total", async () => {
    keep(2);

    await deployTimes(4);

    expect(numbers()).toEqual([3, 4]);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 4,
    });
  });

  it("keeps every version without the setting", async () => {
    keep(null);

    await deployTimes(4);

    expect(numbers()).toEqual([1, 2, 3, 4]);
  });

  it("keeps an older current version after a rollback", async () => {
    keep(3);
    const [first] = await deployTimes(3);
    await deploys.makeCurrent(OWNER, "project-http", first);
    keep(2);

    await deploys.keepVersions(ADDRESS, 2);

    expect(numbers()).toEqual([1, 3]);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 1,
    });
  });

  it("cleans up after a published Draft too", async () => {
    keep(2);
    await deployTimes(2);
    await drafts.prepareDraft(OWNER, "project-http", {
      ...ADDRESS,
      whatIsChanged: "Reviewed change",
    });
    const draft = deployStore.drafts.get("owner-user/summarizer");

    await drafts.publishDraft(OWNER, "project-http", ADDRESS, {
      draftedAt: new Date(draft.draftedAt as string).toISOString(),
    });

    expect(numbers()).toEqual([2, 3]);
  });

  it("cleans up on a locked Project, deployed by an admin", async () => {
    keep(2);
    lock();

    for (let day = 1; day <= 3; day += 1) {
      await freeze({}, ADMIN);
    }

    expect(numbers()).toEqual([2, 3]);
  });

  it("leaves other addresses of the Project alone", async () => {
    keep(2);
    await freeze({ slug: "other-api" });
    await freeze({ slug: "other-api" });
    await freeze({ slug: "other-api" });

    await deployTimes(1);

    expect(numbers("owner-user/other-api")).toEqual([2, 3]);
    expect(numbers()).toEqual([1]);
  });

  it("never fails the deploy when the cleanup fails", async () => {
    keep(2);
    await deployTimes(2);
    vi.spyOn(deployStore, "keptVersions").mockRejectedValue(
      new Error("Mongo is down")
    );

    const deployed = await freeze();

    expect(deployed.version).toBe(3);
    expect(numbers()).toEqual([1, 2, 3]);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      version: 3,
    });
  });
});

describe("cleaning up every address of a Project", () => {
  it("cleans up the other addresses when one fails", async () => {
    await freeze({ slug: "other-api" });
    await freeze({ slug: "other-api" });
    await freeze({ slug: "other-api" });
    await deployTimes(3);
    const keptVersions = deployStore.keptVersions.bind(deployStore);
    vi.spyOn(deployStore, "keptVersions").mockImplementation(
      async (address) => {
        if (address.slug === "other-api") {
          throw new Error("Mongo is down");
        }
        return await keptVersions(address);
      }
    );

    await deploys.keepProjectVersions("project-http", 2);

    expect(numbers("owner-user/other-api")).toEqual([1, 2, 3]);
    expect(numbers()).toEqual([2, 3]);
  });
});
