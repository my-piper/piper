import "../../helpers/http-boundaries";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { pipelineFixture } from "../../fixtures/pipeline";
import { HIDDEN_STRING } from "consts/core";
import { toPlain } from "utils/transform";
import { User } from "models/user";
import { encryptSecret } from "packages/environment/crypt-environment";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = { prefix: "owner-user", slug: "summarizer" };
const OWNER = new User({ _id: "owner-user" });

type Snapshot = Record<string, unknown>;

let service: typeof import("packages/deploy/draft-changes");

beforeEach(async () => {
  httpScenario();
  deployStore.clear();
  vi.resetModules();
  service = await import("packages/deploy/draft-changes");
});

/** What a Deploy and a Draft both freeze, as stored. */
function snapshot(changes: Snapshot = {}): Snapshot & { slug: string } {
  return {
    ...ADDRESS,
    strictInputs: true,
    pipeline: pipelineFixture(),
    launchRequest: { inputs: { text: "Cats" }, nodes: {} },
    project: { _id: "project-http", createdBy: { _id: "owner-user" } },
    ...changes,
  };
}

function seedDraft(changes: Snapshot = {}) {
  deployStore.drafts.set("owner-user/summarizer", {
    ...snapshot(changes),
    _id: "owner-user/summarizer",
    whatIsChanged: "Shorter summaries",
    draftedBy: { _id: "owner-user" },
    draftedAt: "2026-01-02T00:00:00.000Z",
  });
}

function changes() {
  return service.getDraftChanges(OWNER, "project-http", ADDRESS);
}

/** Which parts are marked as changed. */
function changedParts({
  pipeline,
  launchRequest,
  environment,
}: Awaited<ReturnType<typeof changes>>) {
  return Object.entries({ pipeline, launchRequest, environment })
    .filter(([, part]) => part?.changed)
    .map(([name]) => name);
}

describe("the changes of a Draft", () => {
  it("compares it with the current version, not the newest one", async () => {
    seedVersion(snapshot({ launchRequest: { inputs: { text: "Dogs" } } }));
    seedVersion(snapshot(), { current: false });
    seedDraft();

    const result = await changes();

    expect(result.current?.version).toBe(1);
    expect(changedParts(result)).toEqual(["launchRequest"]);
    expect(result.launchRequest).toMatchObject({
      current: { inputs: { text: "Dogs" } },
      draft: { inputs: { text: "Cats" } },
    });
  });

  it("finds none in an equal snapshot, unset fields and empty Environments included", async () => {
    seedVersion(
      snapshot({ pipeline: { ...pipelineFixture(), description: null } })
    );
    seedDraft({ environment: { variables: {} } });

    const result = await changes();

    expect(changedParts(result)).toEqual([]);
    expect(result.layoutOnly).toBe(false);
  });

  it("returns only the Draft at an address with no Deploy", async () => {
    seedDraft();

    const result = await changes();

    expect(toPlain(result)).toEqual({
      draft: expect.objectContaining({ slug: "summarizer" }),
    });
    expect(result.draft.pipeline).toBeUndefined();
  });
});

describe("the layout", () => {
  it("is left out and named as the only difference", async () => {
    const pipeline = pipelineFixture();
    const { inputs, outputs, nodes } = pipeline;
    seedVersion(snapshot());
    seedDraft({
      pipeline: {
        ...pipeline,
        layout: {
          left: 10,
          top: 20,
          zoom: 2,
          groups: { g: { title: "Group", x: 0, y: 0, w: 1, h: 1 } },
        },
        inputs: {
          ...inputs,
          text: { ...inputs.text, arrange: { x: 1, y: 2 } },
        },
        outputs: { result: { ...outputs.result, arrange: { x: 3, y: 4 } } },
        nodes: {
          echo_node: {
            ...nodes.echo_node,
            arrange: { x: 9, y: 9, color: "red", collapsed: true },
            outputs: {
              result: {
                ...nodes.echo_node.outputs.result,
                arrange: { x: 5, y: 6 },
              },
            },
          },
        },
      },
    });

    const result = await changes();

    expect(changedParts(result)).toEqual([]);
    expect(result.layoutOnly).toBe(true);
    expect(JSON.stringify(result.pipeline)).not.toMatch(/arrange|layout/);
  });

  it("differs when only a group on the canvas is renamed", async () => {
    const grouped = (title: string) => ({
      pipeline: {
        ...pipelineFixture(),
        layout: { groups: { g: { title, x: 0, y: 0, w: 1, h: 1 } } },
      },
    });
    seedVersion(snapshot(grouped("Before")));
    seedDraft(grouped("After"));

    const result = await changes();

    expect(changedParts(result)).toEqual([]);
    expect(result.layoutOnly).toBe(true);
  });

  it("keeps a Node input that is called arrange", async () => {
    const pipeline = pipelineFixture();
    const node = pipeline.nodes.echo_node;
    seedVersion(snapshot());
    seedDraft({
      pipeline: {
        ...pipeline,
        nodes: {
          echo_node: {
            ...node,
            inputs: { ...node.inputs, arrange: { type: "string" } },
          },
        },
      },
    });

    const result = await changes();

    expect(changedParts(result)).toEqual(["pipeline"]);
    expect(result.pipeline?.draft).toHaveProperty(
      "nodes.echo_node.inputs.arrange"
    );
  });
});

describe("the order of keys", () => {
  it("follows the current version, new keys last, and is no change", async () => {
    seedVersion(snapshot({ launchRequest: { inputs: { a: 1, b: 2 } } }));
    seedDraft({ launchRequest: { inputs: { b: 2, a: 1 } } });
    const reordered = await changes();
    seedDraft({ launchRequest: { inputs: { c: 3, b: 2, a: 1 } } });

    const extended = await changes();

    expect(changedParts(reordered)).toEqual([]);
    expect(changedParts(extended)).toEqual(["launchRequest"]);
    expect(JSON.stringify(extended.launchRequest?.draft)).toBe(
      '{"inputs":{"a":1,"b":2,"c":3}}'
    );
  });

  it("still counts in a list", async () => {
    const start = (nodes: string[]) => ({
      pipeline: { ...pipelineFixture(), start: { nodes } },
    });
    seedVersion(snapshot(start(["a", "b"])));
    seedDraft(start(["b", "a"]));

    const result = await changes();

    expect(changedParts(result)).toEqual(["pipeline"]);
  });
});

describe("the Environment", () => {
  function environment(variables: Record<string, string>, visible?: string[]) {
    return {
      environment: {
        variables: Object.fromEntries(
          Object.entries(variables).map(([k, v]) => [k, encryptSecret(v)])
        ),
        ...(visible && { visible }),
      },
    };
  }

  it("names a changed secret and sends neither value", async () => {
    const before = environment({ API_KEY: "old-key", OTHER: "same" });
    const after = environment({ API_KEY: "new-key", OTHER: "same" });
    seedVersion(snapshot(before));
    seedDraft(after);

    const result = await changes();
    const sent = JSON.stringify(toPlain(result));

    expect(result.secrets).toEqual(["API_KEY"]);
    expect(changedParts(result)).toEqual(["environment"]);
    expect(result.environment?.draft).toEqual({
      variables: { API_KEY: HIDDEN_STRING, OTHER: HIDDEN_STRING },
    });
    for (const value of [
      "old-key",
      "new-key",
      before.environment.variables.API_KEY,
      after.environment.variables.API_KEY,
    ]) {
      expect(sent).not.toContain(value);
    }
  });

  it("shows the values of a Visible Variable", async () => {
    seedVersion(snapshot(environment({ API_URL: "old" }, ["API_URL"])));
    seedDraft(environment({ API_URL: "new" }, ["API_URL"]));

    const result = await changes();

    expect(result.secrets).toEqual([]);
    expect(result.environment).toMatchObject({
      changed: true,
      current: { variables: { API_URL: "old" } },
      draft: { variables: { API_URL: "new" } },
    });
  });
});

describe("the inputs callers must send", () => {
  it.each([
    { before: undefined, expected: ["enabled"] },
    { before: true, expected: [] },
  ])(
    "are $expected when the current version's strictInputs is $before",
    async ({ before, expected }) => {
      seedVersion(snapshot({ strictInputs: before }));
      seedDraft();

      const result = await changes();

      expect(result.requiredInputs).toEqual(expected);
    }
  );
});
