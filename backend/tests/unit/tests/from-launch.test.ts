import { liveState, liveStore } from "../../helpers/live-state";
import { Launch } from "models/launch";
import { Pipeline } from "models/pipeline";
import { Check } from "models/test-case";
import { User, UserRole } from "models/user";
import { fitProblems } from "packages/tests/fit";
import { DataError, ForbiddenError, NotFoundError } from "types/errors";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";
import { toInstance } from "utils/transform";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launches: { findOne: vi.fn() },
  projects: { findOne: vi.fn() },
  teams: { findOne: vi.fn() },
  pipelineSnapshots: { findOne: vi.fn() },
}));

vi.mock("app/mongo", () => ({ default: doubles }));
vi.mock("app/io", () => ({ notify: vi.fn() }));
vi.mock("app/queues", () => ({ queues: {} }));
vi.mock("app/storage", () => ({}));
vi.mock("app/redis", () => ({ default: {} }));

const { testCaseFromLaunch } = await import("packages/tests/from-launch");

const OWNER = new User({ _id: "owner-user" });
const LAUNCH_ID = "launch-1";

type IO = Record<string, { type: PipelineIOType; [field: string]: unknown }>;

function pipelineOf(inputs: IO, outputs: IO) {
  return {
    inputs,
    outputs,
    nodes: {
      node: { title: "Node", execution: "rapid", inputs: {}, outputs: {} },
    },
  };
}

function typed(types: Record<string, PipelineIOType>): IO {
  return Object.fromEntries(
    Object.entries(types).map(([key, type]) => [key, { type }])
  );
}

type Scenario = {
  /** The Project's pipeline now. */
  pipeline: ReturnType<typeof pipelineOf>;
  /** The pipeline the Launch ran, the Project's by default. */
  ran?: ReturnType<typeof pipelineOf>;
  inputs?: Record<string, Primitive | null>;
  /** Output values as the live state converts them: json as text. */
  outputs?: Record<string, Primitive>;
  stored?: object;
};

function storeProject(pipeline: object) {
  doubles.projects.findOne.mockResolvedValue({
    _id: "project-1",
    createdBy: { _id: "owner-user" },
    team: { _id: "team-1" },
    pipeline,
  });
}

function storeLaunch(changes: object = {}, inputs: object = {}) {
  const launch = {
    _id: LAUNCH_ID,
    launchedBy: { _id: "owner-user" },
    project: { _id: "project-1" },
    status: "done",
    launchRequest: { inputs },
    ...changes,
  };
  doubles.launches.findOne.mockResolvedValue(launch);
}

/** A Launch of the Project that has ended and still has its live state. */
async function liveLaunch({
  pipeline,
  ran = pipeline,
  inputs = {},
  outputs = {},
  stored = {},
}: Scenario) {
  storeProject(pipeline);
  storeLaunch(stored, inputs);
  const launch = toInstance(
    {
      _id: LAUNCH_ID,
      launchedAt: "2026-01-01T00:00:00.000Z",
      pipeline: ran,
      launchRequest: { inputs },
    },
    Launch
  );
  await liveState.create(launch, []);
  await liveState.nodeCompleted(
    launch,
    "node",
    { processed: true, pipelineOutputs: outputs },
    null
  );
}

function draft(user = OWNER) {
  return testCaseFromLaunch(user, LAUNCH_ID);
}

beforeEach(() => {
  liveStore.clear();
  doubles.teams.findOne.mockResolvedValue(null);
});

describe("the Checks of a drafted Test Case", () => {
  it.each<{ type: PipelineIOType; value: Primitive; expected: Primitive }>([
    { type: "string", value: "a cat", expected: "a cat" },
    { type: "boolean", value: false, expected: false },
    { type: "boolean", value: true, expected: true },
    { type: "integer", value: 0, expected: 0 },
    { type: "float", value: 0.5, expected: 0.5 },
    { type: "json", value: '{"a":1}', expected: '{"a":1}' },
    { type: "json", value: "[1,2]", expected: "[1,2]" },
    { type: "json", value: "7", expected: "7" },
    { type: "json", value: "0", expected: "0" },
    { type: "json", value: "false", expected: "false" },
    { type: "json", value: '"text"', expected: '"text"' },
  ])(
    "expects $type output $value to equal it",
    async ({ type, value, expected }) => {
      const pipeline = pipelineOf({}, typed({ result: type }));
      await liveLaunch({ pipeline, outputs: { result: value } });

      const { checks, inputs } = await draft();

      expect(checks).toEqual([
        new Check({ output: "result", kind: "equals", expected }),
      ]);
      expect(
        fitProblems(toInstance(pipeline, Pipeline), inputs, checks)
      ).toEqual([]);
    }
  );

  it.each<{ type: PipelineIOType }>([
    { type: "image" },
    { type: "image[]" },
    { type: "string[]" },
    { type: "audio" },
    { type: "video" },
    { type: "archive" },
  ])("asks only that the $type output is produced", async ({ type }) => {
    const pipeline = pipelineOf({}, typed({ result: type }));
    await liveLaunch({
      pipeline,
      outputs: { result: "https://files.test/a" },
    });

    const { checks } = await draft();

    expect(checks).toEqual([new Check({ output: "result", kind: "produced" })]);
  });

  it.each([
    { length: 10_000, kind: "equals" },
    { length: 10_001, kind: "produced" },
  ])(
    "drafts $kind for a text of $length characters",
    async ({ length, kind }) => {
      const pipeline = pipelineOf({}, typed({ result: "string" }));
      await liveLaunch({
        pipeline,
        outputs: { result: "a".repeat(length) },
      });

      const { checks } = await draft();

      expect(checks.map((check) => check.kind)).toEqual([kind]);
    }
  );

  it("checks no output without a value or gone from the pipeline", async () => {
    await liveLaunch({
      pipeline: pipelineOf(
        {},
        typed({ filled: "string", empty: "string", missing: "integer" })
      ),
      ran: pipelineOf(
        {},
        typed({
          filled: "string",
          empty: "string",
          missing: "integer",
          removed: "string",
        })
      ),
      outputs: { filled: "yes", empty: "", removed: "old" },
    });

    const { checks } = await draft();

    expect(checks.map((check) => check.output)).toEqual(["filled"]);
  });
});

describe("the inputs of a drafted Test Case", () => {
  it("keeps what the Launch was given and the pipeline still has", async () => {
    await liveLaunch({
      pipeline: pipelineOf(
        typed({
          flag: "boolean",
          count: "integer",
          text: "string",
          blank: "string",
          none: "string",
        }),
        {}
      ),
      inputs: {
        flag: false,
        count: 0,
        text: "hi",
        blank: "",
        none: null,
        removed: "old",
      },
    });

    const result = await draft();

    expect(result.project).toBe("project-1");
    expect(Object.fromEntries(result.inputs)).toEqual({
      flag: false,
      count: 0,
      text: "hi",
    });
  });
});

describe("drafting from an archived Launch", () => {
  it("reads the outputs from its archive", async () => {
    const pipeline = pipelineOf(
      typed({ text: "string" }),
      typed({ result: "json", flag: "boolean" })
    );
    storeProject(pipeline);
    storeLaunch(
      {
        launchedAt: new Date("2026-01-01T00:00:00.000Z"),
        pipelineHash: "hash",
        archived: { outputs: { result: '{"a":1}', flag: false } },
      },
      { text: "hi" }
    );
    doubles.pipelineSnapshots.findOne.mockResolvedValue({ pipeline });

    const { inputs, checks } = await draft();

    expect(Object.fromEntries(inputs)).toEqual({ text: "hi" });
    expect(checks).toEqual([
      new Check({ output: "result", kind: "equals", expected: '{"a":1}' }),
      new Check({ output: "flag", kind: "equals", expected: false }),
    ]);
  });
});

describe("which Launches give a draft", () => {
  const pipeline = pipelineOf({}, {});

  it.each(["done", "error", "interrupted"])(
    "drafts from a Launch that is %s",
    async (status) => {
      await liveLaunch({ pipeline, stored: { status } });

      const result = await draft();

      expect(result.checks).toEqual([]);
    }
  );

  it.each([
    {
      kind: "of no Project",
      stored: { project: undefined },
      message: "This launch belongs to no project",
    },
    {
      kind: "without a status",
      stored: { status: undefined },
      message: "This launch is still running",
    },
  ])("refuses a Launch $kind", async ({ stored, message }) => {
    await liveLaunch({ pipeline, stored });

    const drafting = draft();

    await expect(drafting).rejects.toThrow(new DataError(message));
  });

  function shareWithTeam(role: "members" | "viewers", user: string) {
    doubles.teams.findOne.mockImplementation(async (query) =>
      query[role] === user ? { _id: "team-1" } : null
    );
  }

  it("lets a Team member draft", async () => {
    await liveLaunch({ pipeline });
    shareWithTeam("members", "member-user");

    const result = await draft(new User({ _id: "member-user" }));

    expect(result.project).toBe("project-1");
  });

  it("refuses a Team viewer", async () => {
    await liveLaunch({ pipeline });
    shareWithTeam("viewers", "viewer-user");

    const drafting = draft(new User({ _id: "viewer-user" }));

    await expect(drafting).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("hides the Launch from another user", async () => {
    await liveLaunch({ pipeline });

    const drafting = draft(new User({ _id: "other-user" }));

    await expect(drafting).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lets an admin draft from anyone's Launch", async () => {
    await liveLaunch({ pipeline });

    const result = await draft(
      new User({ _id: "admin-user", roles: [UserRole.admin] })
    );

    expect(result.project).toBe("project-1");
  });
});

// the draft is meant to fit the Project's pipeline, so that it can be saved
describe("a draft after the pipeline or its defaults", () => {
  function problemsOf(
    pipeline: object,
    { inputs, checks }: Awaited<ReturnType<typeof draft>>
  ) {
    return fitProblems(toInstance(pipeline, Pipeline), inputs, checks);
  }

  it("fits when a required input was left to its default", async () => {
    const pipeline = pipelineOf(
      { prompt: { type: "string", required: true, default: "a cat" } },
      {}
    );
    await liveLaunch({ pipeline });

    const result = await draft();

    expect(problemsOf(pipeline, result)).toEqual([]);
  });

  it("takes the default the launch ran on, not the one set since", async () => {
    const withDefault = (value: string) =>
      pipelineOf(
        { prompt: { type: "string", required: true, default: value } },
        {}
      );
    await liveLaunch({
      pipeline: withDefault("a dog"),
      ran: withDefault("a cat"),
    });

    const result = await draft();

    expect(result.inputs).toEqual(new Map([["prompt", "a cat"]]));
  });

  it("drafts from a launch interrupted before its run is recorded", async () => {
    const pipeline = pipelineOf(typed({ prompt: "string" }), {});
    await liveLaunch({
      pipeline,
      inputs: { prompt: "a cat" },
      stored: { status: undefined },
    });
    await liveState.interrupt(LAUNCH_ID, "user");

    const result = await draft();

    expect(result.inputs).toEqual(new Map([["prompt", "a cat"]]));
  });

  it("compares a json output that is the empty text", async () => {
    const pipeline = pipelineOf({}, typed({ result: "json" }));
    await liveLaunch({ pipeline, outputs: { result: '""' } });

    const result = await draft();

    expect(result.checks).toEqual([
      new Check({ output: "result", kind: "equals", expected: '""' }),
    ]);
  });

  it("fits when an input changed its type", async () => {
    const pipeline = pipelineOf(typed({ count: "integer" }), {});
    await liveLaunch({
      pipeline,
      ran: pipelineOf(typed({ count: "string" }), {}),
      inputs: { count: "many" },
    });

    const result = await draft();

    expect(problemsOf(pipeline, result)).toEqual([]);
  });

  it("fits when an output changed its type", async () => {
    const pipeline = pipelineOf({}, typed({ result: "integer" }));
    await liveLaunch({
      pipeline,
      ran: pipelineOf({}, typed({ result: "string" })),
      outputs: { result: "many" },
    });

    const result = await draft();

    expect(problemsOf(pipeline, result)).toEqual([]);
  });
});
