import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { EXECUTION_TIME } from "../../fixtures/launch";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
import { HIDDEN_STRING } from "consts/core";
import { toInstance, toPlain } from "utils/transform";
import { DataError, ForbiddenError } from "types/errors";
import { Deploy } from "models/deploy";
import type { LaunchCalledVia } from "models/launch";
import { DeployRequest } from "models/deploy-request";
import { Environment } from "models/environment";
import { Project, ProjectArchive } from "models/project";
import { ProjectScope } from "models/project-scope";
import { User } from "models/user";
import * as deploys from "packages/deploy";
import { encrypt } from "packages/environment/crypt-environment";
import { ConflictError } from "types/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("utils/string", () => ({ sid: () => "fixed-launch" }));

const ADDRESS = { prefix: "owner-user", slug: "summarizer" };
const LAUNCHER = new User({ _id: "launcher-user" });
// the required input of `pipelineFixture`
const REQUEST = { inputs: { enabled: true } };

// a stored (encrypted) Environment with a Secret and a Visible Variable
function environmentFixture() {
  const environment = toInstance(
    { variables: { API_KEY: "secret-value", MODE: "fast" }, visible: ["MODE"] },
    Environment
  );
  encrypt(environment);
  return environment;
}

function projectFixture() {
  return toInstance(
    {
      _id: "project-1",
      title: "Summarizer",
      createdBy: { _id: "owner-user", email: "owner@example.com" },
      team: { _id: "team-a" },
      pipeline: pipelineFixture(),
      launchRequest: launchRequestFixture(),
      environment: toPlain(environmentFixture()),
    },
    Project
  );
}

function configFixture(changes: object = {}) {
  return toInstance(
    { ...ADDRESS, whatIsChanged: "First version of the API", ...changes },
    DeployRequest
  );
}

function insertedLaunch() {
  return doubles.insertOne.mock.calls[0][0] as Record<string, unknown>;
}

// a Deploy as frozen before #393: its Project names no owner
function ownerlessDeploy(slug: string, project: string) {
  const plain = {
    prefix: "owner-user",
    slug,
    project: { _id: project, title: "Old" },
    pipeline: pipelineFixture(),
  };
  const _id = seedVersion(plain);
  deployStore.live.set(
    `deploy:owner-user:${slug}`,
    JSON.stringify({ ...plain, _id })
  );
}

beforeEach(() => {
  resetExecutionDoubles();
  deployStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  deployStore.projects.set("project-1", {
    _id: "project-1",
    createdBy: { _id: "owner-user" },
  });
});

describe("freezing a Project into a Deploy", () => {
  it("keeps the Project's owner in both copies and marks the Project", async () => {
    await deploys.freeze(projectFixture(), configFixture());

    const stored = deployStore.currentAt("owner-user/summarizer");
    const live = JSON.parse(
      deployStore.live.get("deploy:owner-user:summarizer")
    );
    expect(stored).toMatchObject({
      _id: "000000000000000000000001",
      version: 1,
      prefix: "owner-user",
      slug: "summarizer",
      deployedAt: EXECUTION_TIME,
      project: {
        _id: "project-1",
        title: "Summarizer",
        createdBy: { _id: "owner-user" },
      },
    });
    expect(live.project).toEqual({
      _id: "project-1",
      title: "Summarizer",
      createdBy: { _id: "owner-user" },
    });
    expect(deployStore.projects.get("project-1").deploy).toEqual(ADDRESS);
  });

  it("adds version 2 and makes it current when the same Project freezes again", async () => {
    await deploys.freeze(projectFixture(), configFixture());

    await deploys.freeze(
      projectFixture(),
      configFixture({ whatIsChanged: "Second version" })
    );

    expect(deployStore.versionsAt("owner-user/summarizer")).toMatchObject([
      { version: 1, whatIsChanged: "First version of the API" },
      { version: 2, whatIsChanged: "Second version" },
    ]);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      _id: "000000000000000000000002",
      whatIsChanged: "Second version",
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer"))
    ).toMatchObject({ _id: "000000000000000000000002", version: 2 });
  });

  it("refuses a Project with Test Cases, writing nothing", async () => {
    doubles.countTestCases.mockResolvedValue(1);

    const result = deploys.freeze(projectFixture(), configFixture());

    await expect(result).rejects.toThrow(
      new DataError(
        "This project has tests: save a draft and run them, then publish it"
      )
    );
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
    expect(deployStore.projects.get("project-1")).not.toHaveProperty("deploy");
  });

  it("refuses an address another Project's Deploy holds", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const other = projectFixture();
    other._id = "project-2";

    const result = deploys.freeze(
      other,
      configFixture({ whatIsChanged: "Taken over" })
    );

    await expect(result).rejects.toThrow(
      new ConflictError("This Deploy address is used by another Project")
    );
    expect(deployStore.versionsAt("owner-user/summarizer")).toHaveLength(1);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      project: { _id: "project-1" },
      whatIsChanged: "First version of the API",
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:summarizer")).project
        ._id
    ).toBe("project-1");
  });

  it("counts a Deploy with no Project as taken", async () => {
    seedVersion({ prefix: "owner-user", slug: "summarizer" });

    const result = deploys.freeze(projectFixture(), configFixture());

    await expect(result).rejects.toBeInstanceOf(ConflictError);
    expect(deployStore.live.has("deploy:owner-user:summarizer")).toBe(false);
  });

  it("lets another prefix use the same slug", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const other = projectFixture();
    other._id = "project-2";

    await deploys.freeze(other, configFixture({ prefix: "other-user" }));

    expect(deployStore.currentAt("other-user/summarizer")).toMatchObject({
      project: { _id: "project-2" },
    });
  });

  it("keeps apart addresses whose prefix and slug join alike with «_» (#778)", async () => {
    const other = projectFixture();
    other._id = "project-2";
    await deploys.freeze(
      other,
      configFixture({ prefix: "owner", slug: "user_summarizer" })
    );

    await deploys.freeze(projectFixture(), configFixture());

    expect(deployStore.currentAt("owner/user_summarizer")).toMatchObject({
      project: { _id: "project-2" },
    });
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      project: { _id: "project-1" },
    });
  });
});

describe("launching a Deploy", () => {
  it("copies the Project's owner onto the Launch and merges only the inputs", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    const launch = await deploys.launch(
      deploy,
      { inputs: { enabled: true, text: "from caller" } },
      LAUNCHER,
      { comment: "API call", via: "api", notify: false }
    );

    expect(launch._id).toBe("fixed-launch");
    expect(insertedLaunch()).toMatchObject({
      launchedBy: { _id: "launcher-user" },
      project: {
        _id: "project-1",
        title: "Summarizer",
        createdBy: { _id: "owner-user" },
      },
      launchRequest: {
        inputs: { enabled: true, count: 0, text: "from caller" },
        nodes: launchRequestFixture().nodes,
      },
      options: { notify: false },
      comment: "API call",
      calledVia: "api",
    });
    expect(await liveState.exists("fixed-launch")).toBe(true);
  });

  it("runs a Launch in its Project's Scope as it is now, and sets the Scope's limit", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);
    doubles.projectScope.mockImplementation(async (project: string) =>
      project === "project-1"
        ? new ProjectScope({ id: "scope_api", maxConcurrent: 4 })
        : null
    );

    await deploys.launch(deploy, REQUEST, LAUNCHER, {
      comment: "API call",
      via: "api",
      notify: false,
    });

    expect(insertedLaunch()).toMatchObject({
      scope: { id: "scope_api", activated: true, maxConcurrent: 4 },
    });
    expect(doubles.plans.run).toHaveBeenCalledOnce();
    expect(await liveState.scopeLimit("scope_api")).toBe(4);
  });

  it.each([
    { kind: "a Draft test", via: "draft" as const },
    { kind: "a Test Run's Launch", via: "test" as const },
  ])(
    "runs $kind in its Project's Scope, naming no Deploy and leaving the Scope's limit",
    async ({ via }) => {
      await deploys.freeze(projectFixture(), configFixture());
      const deploy = await deploys.get(ADDRESS);
      doubles.projectScope.mockResolvedValue(
        new ProjectScope({ id: "scope_api", maxConcurrent: 4 })
      );

      await deploys.launch(deploy, REQUEST, LAUNCHER, {
        comment: "Draft test",
        via,
        notify: false,
      });

      expect(insertedLaunch()).toMatchObject({
        calledVia: via,
        scope: { id: "scope_api", maxConcurrent: 4 },
      });
      expect(insertedLaunch()).not.toHaveProperty("deploy");
      expect(await liveState.scopeLimit("scope_api")).toBeNull();
    }
  );

  it("runs a Launch of a Project without a Scope at once", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    await deploys.launch(deploy, REQUEST, LAUNCHER, {
      comment: "API call",
      via: "api",
      notify: false,
    });

    expect(insertedLaunch()["scope"]).toBeUndefined();
    expect(doubles.plans.run).not.toHaveBeenCalled();
  });

  it("launches a Child Launch one level below its parent", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    await deploys.launch(deploy, REQUEST, LAUNCHER, {
      comment: "Child",
      via: "child",
      notify: true,
      parent: {
        launch: {
          _id: "parent-launch",
          depth: 1,
          project: new Project({ _id: "project-parent" }),
          callers: ["project-root:call_parent"],
        },
        node: "call_summarizer",
      },
      id: "child-launch",
    });

    expect(insertedLaunch()).toMatchObject({
      _id: "child-launch",
      parent: "parent-launch",
      parentNode: "call_summarizer",
      callers: ["project-root:call_parent", "project-parent:call_summarizer"],
      depth: 2,
      calledVia: "child",
      project: { createdBy: { _id: "owner-user" } },
    });
  });

  it("starts the callers of a top-level parent's Child Launch", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    await deploys.launch(deploy, REQUEST, LAUNCHER, {
      comment: "Child",
      via: "child",
      notify: false,
      parent: {
        launch: {
          _id: "parent-launch",
          depth: 0,
          project: new Project({ _id: "project-parent" }),
        },
        node: "call_summarizer",
      },
      id: "child-launch",
    });

    expect(insertedLaunch()).toMatchObject({
      depth: 1,
      callers: ["project-parent:call_summarizer"],
    });
  });

  it("records no callers for an API call", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    await deploys.launch(deploy, REQUEST, LAUNCHER, {
      comment: "API call",
      via: "api",
      notify: false,
      id: "api-launch",
    });

    expect(insertedLaunch().callers).toBeUndefined();
    expect(insertedLaunch().parentNode).toBeUndefined();
  });

  it("launches a Deploy frozen without a launch request", async () => {
    const project = projectFixture();
    project.launchRequest = undefined;
    await deploys.freeze(project, configFixture());
    const deploy = await deploys.get(ADDRESS);

    await deploys.launch(
      deploy,
      { inputs: { enabled: false, text: "x" } },
      LAUNCHER,
      {
        comment: "API call",
        via: "api",
        notify: false,
      }
    );

    expect(insertedLaunch()).toMatchObject({
      launchRequest: { inputs: { enabled: false, text: "x" }, nodes: {} },
    });
  });

  it.each([
    { name: "inputs that aren't an object", request: { inputs: "text" } },
    { name: "inputs that are a list", request: { inputs: [1, 2] } },
  ])("refuses $name", async ({ request }) => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    const result = deploys.launch(deploy, request, LAUNCHER, {
      comment: "API call",
      via: "api",
      notify: false,
    });

    await expect(result).rejects.toBeInstanceOf(DataError);
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    { name: "missing", inputs: {} },
    { name: "undefined", inputs: { enabled: undefined } },
    { name: "null", inputs: { enabled: null } },
  ])(
    "refuses a $name required input despite its default and canvas value",
    async ({ inputs }) => {
      await deploys.freeze(projectFixture(), configFixture());
      const deploy = await deploys.get(ADDRESS);

      const result = deploys.launch(deploy, { inputs }, LAUNCHER, {
        comment: "API call",
        via: "api",
        notify: false,
      });

      await expect(result).rejects.toMatchObject({
        message: "Missing required inputs: enabled",
        details: { missing: ["enabled"] },
      });
      expect(doubles.insertOne).not.toHaveBeenCalled();
    }
  );

  it("names every missing required input at once", async () => {
    const project = projectFixture();
    project.pipeline.inputs.get("text").required = true;
    await deploys.freeze(project, configFixture());
    const deploy = await deploys.get(ADDRESS);

    const result = deploys.deployLaunchRequest(deploy, { inputs: null });

    await expect(result).rejects.toThrow(
      "Missing required inputs: enabled, text"
    );
  });

  it("takes false, 0 and an empty string as values of required inputs", async () => {
    const project = projectFixture();
    for (const [, input] of project.pipeline.inputs) {
      input.required = true;
    }
    await deploys.freeze(project, configFixture());
    const deploy = await deploys.get(ADDRESS);

    const request = await deploys.deployLaunchRequest(deploy, {
      inputs: { enabled: false, count: 0, text: "" },
    });

    expect(Object.fromEntries(request.inputs)).toEqual({
      enabled: false,
      count: 0,
      text: "",
    });
  });

  it("fills a required input of a Deploy frozen before callers had to send it", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);
    delete deploy.strictInputs;

    const request = await deploys.deployLaunchRequest(deploy, {});

    expect(request.inputs.get("enabled")).toBe(false);
  });
});

describe("the sockets of a Deploy", () => {
  it.each([
    { strictInputs: true, expected: undefined },
    { strictInputs: undefined, expected: true },
  ])(
    "give a required input the default $expected when strictInputs is $strictInputs",
    async ({ strictInputs, expected }) => {
      await deploys.freeze(projectFixture(), configFixture());
      const deploy = await deploys.get(ADDRESS);
      deploy.strictInputs = strictInputs;

      const { inputs } = deploys.deploySockets(deploy);

      expect(inputs.get("enabled")).toMatchObject({ required: true });
      expect(inputs.get("enabled").default).toBe(expected);
      expect(inputs.get("count").default).toBe(5);
    }
  );
});

describe("a Deploy of an Archived Project", () => {
  function archive() {
    deployStore.projects.set("project-1", {
      _id: "project-1",
      createdBy: { _id: "owner-user" },
      archive: { createdBy: { _id: "owner-user" }, createdAt: EXECUTION_TIME },
    });
  }

  async function frozen() {
    await deploys.freeze(projectFixture(), configFixture());
    return await deploys.get(ADDRESS);
  }

  function launch(
    deploy: Awaited<ReturnType<typeof frozen>>,
    via: LaunchCalledVia
  ) {
    return deploys.launch(deploy, REQUEST, LAUNCHER, {
      comment: "Call",
      via,
      notify: false,
    });
  }

  it.each(["api", "mcp", "child"] as const)(
    "refuses a call via %s, starting nothing",
    async (via) => {
      const deploy = await frozen();
      archive();

      const result = launch(deploy, via);

      await expect(result).rejects.toThrow(
        new ForbiddenError(
          "Deploy summarizer can't be called: its project is archived"
        )
      );
      expect(doubles.insertOne).not.toHaveBeenCalled();
    }
  );

  it.each(["draft", "test"] as const)(
    "still runs the Project's own %s launch",
    async (via) => {
      const deploy = await frozen();
      archive();

      await launch(deploy, via);

      expect(insertedLaunch()).toMatchObject({ calledVia: via });
    }
  );

  it("is callable again once the Project is unarchived", async () => {
    const deploy = await frozen();
    archive();
    deployStore.projects.set("project-1", { _id: "project-1" });

    await launch(deploy, "api");

    expect(insertedLaunch()).toMatchObject({ calledVia: "api" });
  });

  it.each([
    { name: "no Project", project: undefined },
    { name: "a Project that is gone", project: { _id: "project-gone" } },
  ])("is callable with $name", async ({ project }) => {
    const deploy = toInstance({ slug: "summarizer", project }, Deploy);
    archive();

    const result = deploys.checkCallable(deploy);

    await expect(result).resolves.toBeUndefined();
  });

  it("is left out of the callable ones, the rest kept in order", async () => {
    const list = [
      { slug: "first", project: { _id: "project-2" } },
      { slug: "archived", project: { _id: "project-1" } },
      { slug: "orphan" },
      { slug: "last", project: { _id: "project-2" } },
    ].map((plain) => toInstance(plain, Deploy));
    archive();

    const result = await deploys.callable(list);

    expect(result.map(({ slug }) => slug)).toEqual(["first", "orphan", "last"]);
  });

  it("can't be frozen anew", async () => {
    const project = projectFixture();
    project.archive = toInstance(
      { createdBy: { _id: "owner-user" }, createdAt: EXECUTION_TIME },
      ProjectArchive
    );

    const result = deploys.freeze(project, configFixture());

    await expect(result).rejects.toThrow(
      new ForbiddenError(
        "This project is archived: unarchive it to deploy it or publish a draft"
      )
    );
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
  });
});

describe("finding, viewing and removing a Deploy", () => {
  it("throws DataError for a missing Deploy and finds none", async () => {
    const found = await deploys.find(ADDRESS);

    expect(found).toBeNull();
    await expect(deploys.get(ADDRESS)).rejects.toThrow(
      "Deploy summarizer is not found"
    );
  });

  it("shows Secret Variables as placeholders and no owner", async () => {
    await deploys.freeze(projectFixture(), configFixture());
    const deploy = await deploys.get(ADDRESS);

    const shown = toPlain(deploys.view(deploy)) as {
      environment: { variables: object };
      project: object;
    };

    expect(shown.environment.variables).toEqual({
      API_KEY: HIDDEN_STRING,
      MODE: "fast",
    });
    expect(shown.project).toEqual({ _id: "project-1", title: "Summarizer" });
    expect(deploy.project.createdBy._id).toBe("owner-user");
  });

  it("removes the live copy, every version and the address, and reports a Deploy that was never there", async () => {
    await deploys.freeze(projectFixture(), configFixture());

    const removed = await deploys.remove(ADDRESS);
    const again = await deploys.remove(ADDRESS);

    expect(removed).toBe(true);
    expect(again).toBe(false);
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.addresses.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
  });

  it("leaves the unprefixed Deploy whose slug joins prefix and slug with «_»", async () => {
    await deploys.freeze(
      projectFixture(),
      configFixture({ prefix: undefined, slug: "owner-user_summarizer" })
    );

    const removed = await deploys.remove(ADDRESS);

    expect(removed).toBe(false);
    expect(deployStore.addresses.has("owner-user_summarizer")).toBe(true);
  });
});

describe("backfilling Deploy owners", () => {
  it("copies the Project's owner into both copies and skips a gone Project", async () => {
    ownerlessDeploy("kept", "project-1");
    ownerlessDeploy("orphan", "project-gone");

    const result = await deploys.backfillOwners();

    expect(result).toEqual({
      filled: ["owner-user/kept"],
      skipped: ["owner-user/orphan"],
    });
    expect(deployStore.currentAt("owner-user/kept").project.createdBy).toEqual({
      _id: "owner-user",
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:kept")).project
    ).toEqual({
      _id: "project-1",
      title: "Old",
      createdBy: { _id: "owner-user" },
    });
    expect(
      deployStore.currentAt("owner-user/orphan").project.createdBy
    ).toBeUndefined();
  });

  it("keeps a live copy redeployed with its owner since", async () => {
    ownerlessDeploy("kept", "project-1");
    const redeployed = JSON.stringify({
      slug: "kept",
      project: { _id: "project-1", createdBy: { _id: "owner-user" } },
      pipeline: { version: 2 },
    });
    deployStore.live.set("deploy:owner-user:kept", redeployed);

    await deploys.backfillOwners();

    expect(deployStore.live.get("deploy:owner-user:kept")).toBe(redeployed);
    expect(deployStore.currentAt("owner-user/kept").project.createdBy).toEqual({
      _id: "owner-user",
    });
  });

  it("writes nothing on a dry run", async () => {
    ownerlessDeploy("kept", "project-1");

    const result = await deploys.backfillOwners({ dryRun: true });

    expect(result.filled).toEqual(["owner-user/kept"]);
    expect(
      deployStore.currentAt("owner-user/kept").project.createdBy
    ).toBeUndefined();
  });

  it("lets a launch from a backfilled Deploy carry the owner", async () => {
    ownerlessDeploy("kept", "project-1");
    await deploys.backfillOwners();
    const deploy = await deploys.get({ prefix: "owner-user", slug: "kept" });

    await deploys.launch(deploy, {}, LAUNCHER, {
      comment: "API call",
      via: "api",
      notify: false,
    });

    expect(insertedLaunch()).toMatchObject({
      project: { _id: "project-1", createdBy: { _id: "owner-user" } },
    });
  });
});

describe("resyncing Deploy owners", () => {
  // a Deploy whose stored copy names the migrated owner and whose live copy
  // still names the old login
  function migratedDeploy(slug: string, live: object | null) {
    const plain = {
      prefix: "jane",
      slug,
      project: {
        _id: "project-1",
        title: "Kept",
        createdBy: { _id: "a1b2c3d4e5" },
      },
      pipeline: pipelineFixture(),
    };
    seedVersion(plain);
    if (live) {
      deployStore.live.set(`deploy:jane:${slug}`, JSON.stringify(live));
    }
  }

  const STALE = {
    slug: "kept",
    pipeline: { version: 3 },
    project: { _id: "project-1", title: "Kept", createdBy: { _id: "jane" } },
  };

  it("copies the stored owner onto the live copy and keeps the rest of it", async () => {
    migratedDeploy("kept", STALE);

    const synced = await deploys.resyncOwners();

    expect(synced).toEqual(["jane/kept"]);
    expect(JSON.parse(deployStore.live.get("deploy:jane:kept"))).toEqual({
      slug: "kept",
      pipeline: { version: 3 },
      project: {
        _id: "project-1",
        title: "Kept",
        createdBy: { _id: "a1b2c3d4e5" },
      },
    });
  });

  it("writes nothing on a dry run but reports the same Deploys", async () => {
    migratedDeploy("kept", STALE);

    const synced = await deploys.resyncOwners({ dryRun: true });

    expect(synced).toEqual(["jane/kept"]);
    expect(JSON.parse(deployStore.live.get("deploy:jane:kept"))).toEqual(STALE);
  });

  it("changes nothing when run again", async () => {
    migratedDeploy("kept", STALE);
    await deploys.resyncOwners();
    const written = deployStore.live.get("deploy:jane:kept");

    const synced = await deploys.resyncOwners();

    expect(synced).toEqual([]);
    expect(deployStore.live.get("deploy:jane:kept")).toBe(written);
  });

  it("skips a Deploy without a live copy and one that already names its owner", async () => {
    migratedDeploy("stored-only", null);
    migratedDeploy("current", {
      ...STALE,
      slug: "current",
      project: { _id: "project-1", createdBy: { _id: "a1b2c3d4e5" } },
    });
    const current = deployStore.live.get("deploy:jane:current");

    const synced = await deploys.resyncOwners();

    expect(synced).toEqual([]);
    expect(deployStore.live.has("deploy:jane:stored-only")).toBe(false);
    expect(deployStore.live.get("deploy:jane:current")).toBe(current);
  });

  it("ignores a stored Deploy whose Project has no owner", async () => {
    ownerlessDeploy("old", "project-1");
    const before = deployStore.live.get("deploy:owner-user:old");

    const synced = await deploys.resyncOwners();

    expect(synced).toEqual([]);
    expect(deployStore.live.get("deploy:owner-user:old")).toBe(before);
  });
});
