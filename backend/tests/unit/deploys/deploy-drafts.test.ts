import { httpDoubles } from "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { HTTP_TEST_TIME } from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { storeTestCases, storeTestRuns } from "../../helpers/test-run-store";
import { toInstance, toPlain } from "utils/transform";
import { Project } from "models/project";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = { prefix: "owner-user", slug: "summarizer" };
const OWNER = new User({ _id: "owner-user" });
const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });
const BODY = { ...ADDRESS, whatIsChanged: "Shorter summaries" };

let scenario: ReturnType<typeof httpScenario>;
let drafts: typeof import("packages/deploy/drafts");
let deploys: typeof import("packages/deploy/deploys");
let errors: typeof import("types/errors");

beforeEach(async () => {
  scenario = httpScenario();
  deployStore.clear();
  vi.resetModules();
  errors = await import("types/errors");
  drafts = await import("packages/deploy/drafts");
  deploys = await import("packages/deploy/deploys");
});

function projectFixture(_id = "project-http") {
  return toInstance({ ...scenario.project, _id }, Project);
}

function foreignPlain(slug = "summarizer") {
  return {
    _id: `owner-user/${slug}`,
    prefix: "owner-user",
    slug,
    project: { _id: "project-2" },
  };
}

describe("preparing a Draft", () => {
  it("keeps it apart from the live Deploys", async () => {
    await deploys.freeze(
      projectFixture(),
      toInstance(BODY, (await import("models/deploy-request")).DeployRequest),
      OWNER
    );
    const liveBefore = deployStore.live.get("deploy:owner-user:summarizer");

    await drafts.prepareDraft(OWNER, "project-http", {
      ...BODY,
      whatIsChanged: "Draft change",
    });

    expect(deployStore.drafts.get("owner-user/summarizer")).toMatchObject({
      prefix: "owner-user",
      slug: "summarizer",
      whatIsChanged: "Draft change",
      draftedBy: { _id: "owner-user" },
      draftedAt: HTTP_TEST_TIME,
      project: { _id: "project-http" },
    });
    expect(deployStore.live.size).toBe(1);
    expect(deployStore.live.get("deploy:owner-user:summarizer")).toBe(
      liveBefore
    );
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      whatIsChanged: "Shorter summaries",
    });
  });

  it("writes no live copy", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);

    expect(deployStore.live.size).toBe(0);
    expect(deployStore.stored.size).toBe(0);
  });

  it("replaces the Draft the Project has at the address", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);

    await drafts.prepareDraft(OWNER, "project-http", {
      ...BODY,
      whatIsChanged: "Second version",
    });

    expect(deployStore.drafts.size).toBe(1);
    expect(deployStore.drafts.get("owner-user/summarizer")).toMatchObject({
      whatIsChanged: "Second version",
    });
  });

  it("refuses an address another Project's Deploy holds", async () => {
    seedVersion(foreignPlain());

    const result = drafts.prepareDraft(OWNER, "project-http", BODY);

    await expect(result).rejects.toThrow(
      "This Deploy address is used by another Project"
    );
    expect(deployStore.drafts.size).toBe(0);
  });

  it("refuses an address another Project's Draft holds", async () => {
    deployStore.drafts.set("owner-user/summarizer", foreignPlain());

    const result = drafts.prepareDraft(OWNER, "project-http", BODY);

    await expect(result).rejects.toThrow(
      "This Deploy address is used by another Project"
    );
    expect(deployStore.drafts.get("owner-user/summarizer")).toMatchObject({
      project: { _id: "project-2" },
    });
  });
});

describe("claiming an address with a Deploy", () => {
  it("refuses an address another Project's Draft holds", async () => {
    deployStore.drafts.set("owner-user/summarizer", foreignPlain());
    const { DeployRequest } = await import("models/deploy-request");

    const result = deploys.freeze(
      projectFixture(),
      toInstance(BODY, DeployRequest),
      OWNER
    );

    await expect(result).rejects.toThrow(
      "This Deploy address is used by another Project"
    );
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
  });

  it.each([
    { deployer: OWNER, deployedBy: { _id: "owner-user" } },
    { deployer: undefined, deployedBy: undefined },
  ])(
    "records $deployedBy as who deployed",
    async ({ deployer, deployedBy }) => {
      const { DeployRequest } = await import("models/deploy-request");

      await deploys.freeze(
        projectFixture(),
        toInstance(BODY, DeployRequest),
        deployer
      );

      expect(
        deployStore.currentAt("owner-user/summarizer")?.deployedBy
      ).toEqual(deployedBy);
    }
  );
});

// the version of the Draft at ADDRESS, as the reviewer's page holds it
function reviewed() {
  const draft = deployStore.drafts.get("owner-user/summarizer");
  return { draftedAt: new Date(draft?.draftedAt as string).toISOString() };
}

describe("publishing a Draft", () => {
  it("refuses a Draft saved again since it was reviewed", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);
    const version = reviewed();
    vi.setSystemTime(new Date("2026-03-01T00:00:00.000Z"));
    await drafts.prepareDraft(OWNER, "project-http", {
      ...BODY,
      whatIsChanged: "A later, unreviewed change",
    });

    const result = drafts.publishDraft(ADMIN, "project-http", ADDRESS, version);

    await expect(result).rejects.toThrow("saved again since you opened it");
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.drafts.get("owner-user/summarizer")?.whatIsChanged).toBe(
      "A later, unreviewed change"
    );
  });

  it("asks which Draft was reviewed", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);

    const result = drafts.publishDraft(ADMIN, "project-http", ADDRESS, {});

    await expect(result).rejects.toThrow("Name the Draft you reviewed");
    expect(deployStore.stored.size).toBe(0);
  });

  it("keeps a Draft saved while the publish ran", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);
    const store = deployStore;
    const addVersion = store.addVersion.bind(store);
    vi.spyOn(store, "addVersion").mockImplementation(async (...args) => {
      const added = await addVersion(...args);
      const draft = store.drafts.get("owner-user/summarizer");
      if (draft) {
        draft.draftedAt = "2026-03-01T00:00:00.000Z";
        draft.whatIsChanged = "Saved during the publish";
      }
      return added;
    });

    await drafts.publishDraft(ADMIN, "project-http", ADDRESS, reviewed());

    expect(store.currentAt("owner-user/summarizer")?.whatIsChanged).toBe(
      "Shorter summaries"
    );
    expect(store.drafts.get("owner-user/summarizer")?.whatIsChanged).toBe(
      "Saved during the publish"
    );
  });

  it("promotes the reviewed snapshot, not the Project's current Pipeline", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);
    const snapshot = deployStore.drafts.get("owner-user/summarizer")?.pipeline;
    Object.assign(scenario.project, {
      pipeline: { ...pipelineFixture(), outputs: {} },
    });
    vi.setSystemTime(new Date("2026-03-01T00:00:00.000Z"));

    await drafts.publishDraft(ADMIN, "project-http", ADDRESS, reviewed());

    const stored = deployStore.currentAt("owner-user/summarizer");
    expect(stored?.pipeline).toEqual(snapshot);
    expect(stored).toMatchObject({
      strictInputs: true,
      whatIsChanged: "Shorter summaries",
      deployedAt: new Date("2026-03-01T00:00:00.000Z"),
      deployedBy: { _id: "admin-user" },
      draftedBy: { _id: "owner-user" },
      draftedAt: HTTP_TEST_TIME,
    });
  });

  it("writes the live copy and removes the Draft", async () => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);

    await drafts.publishDraft(OWNER, "project-http", ADDRESS, reviewed());

    const live = JSON.parse(
      deployStore.live.get("deploy:owner-user:summarizer") ?? "null"
    );
    expect(live).toMatchObject({
      slug: "summarizer",
      deployedBy: { _id: "owner-user" },
      project: { _id: "project-http" },
    });
    expect(deployStore.drafts.size).toBe(0);
  });

  it("finds no Draft of another Project", async () => {
    deployStore.drafts.set("owner-user/summarizer", foreignPlain());

    const result = drafts.publishDraft(OWNER, "project-http", ADDRESS, {
      draftedAt: HTTP_TEST_TIME.toISOString(),
    });

    await expect(result).rejects.toBeInstanceOf(errors.NotFoundError);
    expect(deployStore.stored.size).toBe(0);
  });
});

describe("publishing a Draft of an Archived Project", () => {
  it.each([OWNER, ADMIN])("is refused to $_id", async (user) => {
    await drafts.prepareDraft(OWNER, "project-http", BODY);
    Object.assign(scenario.project, {
      archive: { createdBy: { _id: "owner-user" }, createdAt: new Date() },
    });

    const result = drafts.publishDraft(
      user,
      "project-http",
      ADDRESS,
      reviewed()
    );

    await expect(result).rejects.toThrow(
      "This project is archived: unarchive it to deploy it or publish a draft"
    );
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
    expect(deployStore.drafts.size).toBe(1);
  });
});

describe("discarding a Draft", () => {
  it("leaves the live Deploy at the address", async () => {
    const { DeployRequest } = await import("models/deploy-request");
    await deploys.freeze(
      projectFixture(),
      toInstance(BODY, DeployRequest),
      OWNER
    );
    await drafts.prepareDraft(OWNER, "project-http", BODY);

    await drafts.discardDraft(OWNER, "project-http", ADDRESS);

    expect(deployStore.drafts.size).toBe(0);
    expect(deployStore.live.has("deploy:owner-user:summarizer")).toBe(true);
    expect(deployStore.currentAt("owner-user/summarizer")).toBeDefined();
  });
});

describe("the Draft and Deploy copies", () => {
  it("keeps no scope a request still sends: the Project holds it (ADR 0034)", async () => {
    await drafts.prepareDraft(OWNER, "project-http", {
      ...BODY,
      scope: { id: "scope_a", activated: true, maxConcurrent: 2 },
    });

    expect(deployStore.drafts.get("owner-user/summarizer")).not.toHaveProperty(
      "scope"
    );
  });

  it("drops a published Draft's attribution on a direct deploy", async () => {
    const { DeployRequest } = await import("models/deploy-request");
    await drafts.prepareDraft(OWNER, "project-http", BODY);
    await drafts.publishDraft(ADMIN, "project-http", ADDRESS, reviewed());

    await deploys.freeze(
      projectFixture(),
      toInstance(BODY, DeployRequest),
      OWNER
    );

    const stored = deployStore.currentAt("owner-user/summarizer");
    expect(stored).not.toHaveProperty("draftedBy");
    expect(stored).not.toHaveProperty("draftedAt");
    expect(stored?.deployedBy).toEqual({ _id: "owner-user" });
  });

  it("drafts an unprefixed address beside a prefixed one that joins alike with «_» (#778)", async () => {
    const { DeployRequest } = await import("models/deploy-request");
    await deploys.freeze(
      projectFixture(),
      toInstance(
        {
          prefix: "alice",
          slug: "report_live",
          whatIsChanged: "First version",
        },
        DeployRequest
      ),
      ADMIN
    );

    const result = drafts.prepareDraft(ADMIN, "project-http", {
      slug: "alice_report_live",
      whatIsChanged: "Unprefixed copy",
    });

    await expect(result).resolves.toMatchObject({ slug: "alice_report_live" });
    expect(deployStore.drafts.has("alice_report_live")).toBe(true);
    expect(deployStore.currentAt("alice/report_live")).toBeDefined();
  });

  it("removes only the Project's own Draft", async () => {
    deployStore.drafts.set("owner-user/summarizer", foreignPlain());

    const removed = await deployStore.removeDraft(ADDRESS, "project-http");

    expect(removed).toBe(false);
    expect(deployStore.drafts.size).toBe(1);
  });
});

describe("publishing a Draft of a Project with Test Cases", () => {
  const STARTED = new Date("2026-01-02T04:00:00.000Z");

  // a full run of the Draft as prepared, with one case per status
  function testRun(status: string, ...statuses: string[]) {
    return {
      _id: "01J00000000000000000000RUN",
      project: "project-http",
      target: "draft:owner-user/summarizer",
      full: true,
      status,
      startedAt: STARTED,
      draft: {
        prefix: "owner-user",
        slug: "summarizer",
        draftedAt: HTTP_TEST_TIME,
      },
      results: statuses.map((result, index) => ({
        case: `case-${index}`,
        name: `Case ${index}`,
        status: result,
      })),
    };
  }

  async function prepared(...runs: object[]) {
    storeTestCases(httpDoubles.testCases.countDocuments, {
      project: "project-http",
      updatedAt: HTTP_TEST_TIME,
    });
    await drafts.prepareDraft(OWNER, "project-http", BODY);
    return storeTestRuns(httpDoubles.testRuns, ...runs);
  }

  it.each([
    { name: "not run", runs: [], reason: "The tests were not run" },
    {
      name: "failed",
      runs: [testRun("failed", "failed")],
      reason: "1 test case failed",
    },
    {
      name: "running",
      runs: [testRun("running", "running")],
      reason: "The tests are running",
    },
  ])(
    "refuses one whose tests are $name, writing nothing",
    async ({ runs, reason }) => {
      const kept = await prepared(...runs);

      const result = drafts.publishDraft(
        OWNER,
        "project-http",
        ADDRESS,
        reviewed()
      );

      await expect(result).rejects.toBeInstanceOf(errors.DataError);
      await expect(result).rejects.toThrow(reason);
      expect(deployStore.stored.size).toBe(0);
      expect(deployStore.live.size).toBe(0);
      expect(deployStore.drafts.size).toBe(1);
      expect(kept.size).toBe(runs.length);
    }
  );

  it("publishes a passed one and keeps what the tests said on the version", async () => {
    await prepared(testRun("passed", "passed", "passed"));

    const deploy = await drafts.publishDraft(
      OWNER,
      "project-http",
      ADDRESS,
      reviewed()
    );

    expect(deploy.tests).toEqual({
      status: "passed",
      ranAt: STARTED,
      passed: 2,
      total: 2,
    });
    expect(deployStore.currentAt("owner-user/summarizer")?.tests).toEqual(
      toPlain(deploy.tests as object)
    );
    expect(deployStore.drafts.size).toBe(0);
  });

  it("marks no override when an admin asks for one the tests don't need", async () => {
    await prepared(testRun("passed", "passed"));

    const deploy = await drafts.publishDraft(ADMIN, "project-http", ADDRESS, {
      ...reviewed(),
      override: true,
    });

    expect(deploy.tests).not.toHaveProperty("override");
  });
});
