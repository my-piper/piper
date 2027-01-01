import {
  doubles,
  history,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { deployStore } from "../../helpers/deploy-store";
import { EXECUTION_TIME } from "../../fixtures/launch";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
import { toInstance } from "utils/transform";
import { DataError } from "types/errors";
import { DeployDraft } from "models/deploy-draft";
import { Project } from "models/project";
import { ProjectScope } from "models/project-scope";
import { TestCase } from "models/test-case";
import { User } from "models/user";
import { launchTestCase } from "packages/launches/origins";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LAUNCHER = new User({ _id: "launcher-user" });

function project() {
  return toInstance(
    {
      _id: "project-1",
      title: "Summarizer",
      createdBy: { _id: "owner-user" },
      pipeline: pipelineFixture(),
      launchRequest: { ...launchRequestFixture(), inclusive: { nodes: [] } },
      environment: { variables: { MODE: "canvas" } },
    },
    Project
  );
}

function draft() {
  return toInstance(
    {
      _id: "owner-user/summarizer",
      prefix: "owner-user",
      slug: "summarizer",
      strictInputs: true,
      pipeline: pipelineFixture(),
      launchRequest: launchRequestFixture(),
      environment: { variables: { MODE: "draft" } },
      project: {
        _id: "project-1",
        title: "Summarizer",
        createdBy: { _id: "owner-user" },
      },
    },
    DeployDraft
  );
}

function testCase(inputs: object) {
  return toInstance({ _id: "case-1", name: "Short text", inputs }, TestCase);
}

beforeEach(() => {
  resetExecutionDoubles();
  deployStore.clear();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  doubles.projectScope.mockResolvedValue(
    new ProjectScope({ id: "scope_api", maxConcurrent: 4 })
  );
});

describe("launching a Test Case", () => {
  it.each([
    {
      kind: "the saved Project",
      target: () => ({ project: project() }),
      comment: 'Test case "Short text"',
      mode: "canvas",
      // exactly the case's inputs, none of the canvas
      inputs: { enabled: true },
    },
    {
      kind: "a Draft",
      target: () => ({ draft: draft() }),
      comment: 'Test case "Short text" on the draft owner-user/summarizer',
      mode: "draft",
      // over the Draft's own, as a call of its Deploy
      inputs: { ...launchRequestFixture().inputs, enabled: true },
    },
  ])(
    "on $kind runs in the Project's Scope, naming no Deploy",
    async ({ target, comment, mode, inputs }) => {
      await launchTestCase(
        LAUNCHER,
        target(),
        testCase({ enabled: true }),
        "launch-1"
      );

      const [stored] = history.stored();
      const live = await liveState.get("launch-1");
      expect(stored).toMatchObject({
        _id: "launch-1",
        launchedBy: { _id: "launcher-user" },
        project: {
          _id: "project-1",
          title: "Summarizer",
          createdBy: { _id: "owner-user" },
        },
        calledVia: "test",
        scope: { id: "scope_api", activated: true, maxConcurrent: 4 },
        options: { notify: false },
        comment,
      });
      expect(stored).not.toHaveProperty("deploy");
      expect(stored["launchRequest"]).toEqual({
        inputs,
        nodes: launchRequestFixture().nodes,
      });
      expect(live.environment.variables.get("MODE")).toBe(mode);
      expect(doubles.projectScope).toHaveBeenCalledWith("project-1");
      // a test never sets the Scope's limit (ADR 0032)
      expect(await liveState.scopeLimit("scope_api")).toBeNull();
    }
  );

  it("on a Draft must send the required inputs (ADR 0037)", async () => {
    const launch = launchTestCase(
      LAUNCHER,
      { draft: draft() },
      testCase({}),
      "launch-1"
    );

    await expect(launch).rejects.toThrow(DataError);
    expect(history.stored()).toEqual([]);
  });

  it("runs on a Draft of an Archived Project (ADR 0042)", async () => {
    deployStore.projects.set("project-1", {
      _id: "project-1",
      archive: { createdBy: { _id: "owner-user" }, createdAt: EXECUTION_TIME },
    });

    await launchTestCase(
      LAUNCHER,
      { draft: draft() },
      testCase({ enabled: true }),
      "launch-1"
    );

    expect(history.stored()).toHaveLength(1);
  });
});
