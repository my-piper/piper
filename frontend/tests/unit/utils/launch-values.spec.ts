import { Project } from "src/models/project";
import {
  effectiveValue,
  InputValue,
  LaunchValues,
  storedValue,
} from "src/utils/launch-values";
import { toPlain } from "src/utils/models";
import { projectA, projectWith } from "../../fixtures/models";
import { smallGraphWithImageTransformer } from "../../fixtures/plain";

function valuesOf(project: Project) {
  return new LaunchValues(project.pipeline, project.launchRequest);
}

function storedInputs(project: Project, node: string) {
  const inputs = project.launchRequest.nodes.get(node)?.inputs;
  return inputs ? Object.fromEntries(inputs) : undefined;
}

describe("Launch Request values", () => {
  describe("effectiveValue", () => {
    const cases: [string, InputValue, InputValue, InputValue][] = [
      ["a stored value", "custom", "default", "custom"],
      ["a stored 0", 0, 5, 0],
      ["a stored false", false, true, false],
      ["a stored empty string", "", "default", ""],
      ["the default for a missing value", undefined, "default", "default"],
      ["the default for null", null, 5, 5],
      ["nothing without either", undefined, undefined, undefined],
    ];

    for (const [name, stored, fallback, expected] of cases) {
      it(`gives ${name}`, () => {
        const value = effectiveValue(stored, fallback);

        expect(value).toBe(expected);
      });
    }
  });

  describe("storedValue", () => {
    const cases: [string, string, InputValue, InputValue, InputValue][] = [
      ["keeps a string", "string", "Birds", "Cats", "Birds"],
      [
        "drops a string equal to the default",
        "string",
        "Cats",
        "Cats",
        undefined,
      ],
      [
        "keeps an empty string over a non-empty default",
        "string",
        "",
        "Cats",
        "",
      ],
      [
        "drops an empty string without a default",
        "string",
        "",
        undefined,
        undefined,
      ],
      [
        "drops an empty string equal to the default",
        "string",
        "",
        "",
        undefined,
      ],
      ["drops null", "string", null, undefined, undefined],
      ["keeps 0 over another default", "integer", 0, 5, 0],
      ["drops 0 equal to the default", "integer", 0, 0, undefined],
      ["drops an emptied number", "float", "", 0.5, undefined],
      ["drops NaN", "float", Number.NaN, 0.5, undefined],
      ["keeps false over a true default", "boolean", false, true, false],
      ["keeps false without a default", "boolean", false, undefined, false],
      ["drops false equal to the default", "boolean", false, false, undefined],
      ["stores a boolean as true or false", "boolean", "yes", false, true],
      ["drops empty json", "json", "", undefined, undefined],
      ["keeps an image url", "image", "a.png", undefined, "a.png"],
    ];

    for (const [name, type, value, fallback, expected] of cases) {
      it(name, () => {
        const stored = storedValue(type, value, fallback);

        expect(stored).toBe(expected);
      });
    }
  });

  describe("Node inputs", () => {
    it("gives the stored value over the default, and the default without one", () => {
      const values = valuesOf(projectA());

      const temperature = values.nodeInput("node_one", "temperature");
      const prompt = values.nodeInput("node_one", "prompt");

      expect(temperature).toBe(0);
      expect(prompt).toBeUndefined();
    });

    it("gives every input of a Node", () => {
      const values = valuesOf(projectA());

      const inputs = values.nodeInputs("node_two");

      expect(Object.fromEntries(inputs)).toEqual({
        text: undefined,
        flag: true,
        count: 3,
        label: "custom",
      });
    });

    it("stores a value that differs from the default", () => {
      const project = projectA();

      valuesOf(project).setNodeInput("node_two", "count", 7);

      expect(storedInputs(project, "node_two")).toEqual({
        flag: true,
        count: 7,
        label: "custom",
      });
      expect(valuesOf(project).nodeInput("node_two", "count")).toBe(7);
    });

    it("drops a value set back to the default", () => {
      const project = projectA();

      valuesOf(project).setNodeInput("node_one", "temperature", 0.5);

      expect(storedInputs(project, "node_one")).toEqual({});
      expect(valuesOf(project).nodeInput("node_one", "temperature")).toBe(0.5);
    });

    it("drops an emptied value, so the default applies", () => {
      const project = projectA();
      const values = valuesOf(project);

      values.setNodeInputs(
        "node_two",
        new Map<string, InputValue>([
          ["label", ""],
          ["count", null],
          ["flag", false],
        ]),
      );

      expect(storedInputs(project, "node_two")).toEqual({});
      expect(values.nodeInput("node_two", "label")).toBe("");
      expect(values.nodeInput("node_two", "count")).toBe(0);
      expect(values.nodeInput("node_two", "flag")).toBe(false);
    });

    it("creates the Node's entry on its first value", () => {
      const project = projectA();
      project.launchRequest.nodes.delete("node_one");

      valuesOf(project).setNodeInput("node_one", "prompt", "Write a poem");

      expect(toPlain(project.launchRequest.nodes.get("node_one"))).toEqual({
        inputs: { prompt: "Write a poem" },
      });
    });

    it("replaces the inputs map, so views bound to it read it again", () => {
      const project = projectA();
      const before = project.launchRequest.nodes.get("node_two").inputs;

      valuesOf(project).setNodeInput("node_two", "count", 7);

      expect(project.launchRequest.nodes.get("node_two").inputs).not.toBe(
        before,
      );
      expect(before.get("count")).toBe(3);
    });

    it("ignores inputs the Node doesn't have", () => {
      const project = projectA();

      valuesOf(project).setNodeInput("node_two", "ghost", "boo");
      valuesOf(project).setNodeInput("ghost", "text", "boo");

      expect(storedInputs(project, "node_two")).toEqual({
        flag: true,
        count: 3,
        label: "custom",
      });
      expect(project.launchRequest.nodes.has("ghost")).toBe(false);
    });

    it("resets a Node's inputs to their defaults", () => {
      const project = projectA();
      const values = valuesOf(project);

      values.resetNodeInputs("node_two");

      expect(storedInputs(project, "node_two")).toEqual({});
      expect(values.nodeInput("node_two", "count")).toBe(0);
      expect(
        project.launchRequest.nodes.get("node_two").outputs.get("result"),
      ).toBe('{"data":{"answer":"42"}}');
    });
  });

  describe("canvas widget values", () => {
    // The Node card's widgets emit `null` for an emptied text field or a
    // blank choice, and the typed value otherwise; the canvas passes it to
    // `setNodeInput` as it comes.
    const cases: [string, string, InputValue, object][] = [
      [
        "an emptied text field drops the override",
        "label",
        null,
        { flag: true, count: 3 },
      ],
      [
        "a number back at the default drops the override",
        "count",
        0,
        { flag: true, label: "custom" },
      ],
      [
        "a toggle to the default drops the override",
        "flag",
        false,
        { count: 3, label: "custom" },
      ],
      [
        "a typed number is stored",
        "count",
        9,
        { flag: true, count: 9, label: "custom" },
      ],
      [
        "an empty string equal to the default is dropped",
        "label",
        "",
        { flag: true, count: 3 },
      ],
    ];

    for (const [name, input, value, expected] of cases) {
      it(name, () => {
        const project = projectA();

        valuesOf(project).setNodeInput("node_two", input, value);

        expect(storedInputs(project, "node_two")).toEqual(expected);
      });
    }

    it("stores an empty string over a non-empty default", () => {
      const project = projectA();
      project.pipeline.nodes.get("node_two").inputs.get("label").default =
        "default label";
      const values = valuesOf(project);

      values.setNodeInput("node_two", "label", "");

      expect(storedInputs(project, "node_two")["label"]).toBe("");
      expect(values.nodeInput("node_two", "label")).toBe("");
    });
  });

  describe("Pipeline Inputs", () => {
    it("gives the stored value, else the default", () => {
      const project = projectA();
      project.pipeline.inputs.get("topic").default = "Dogs";
      const values = valuesOf(project);

      const stored = values.pipelineInput("topic");
      project.launchRequest.inputs.delete("topic");
      const fallback = values.pipelineInput("topic");

      expect(stored).toBe("Cats");
      expect(fallback).toBe("Dogs");
    });

    it("stores a value and drops one equal to the default", () => {
      const project = projectA();
      project.pipeline.inputs.get("topic").default = "Dogs";
      const values = valuesOf(project);

      values.setPipelineInput("topic", "Birds");
      const birds = project.launchRequest.inputs.get("topic");
      values.setPipelineInput("topic", "Dogs");

      expect(birds).toBe("Birds");
      expect(project.launchRequest.inputs.has("topic")).toBe(false);
      expect(values.pipelineInput("topic")).toBe("Dogs");
    });

    it("stores an empty string over a non-empty default", () => {
      const project = projectA();
      project.pipeline.inputs.get("topic").default = "Dogs";
      const values = valuesOf(project);

      values.setPipelineInput("topic", "");

      expect(project.launchRequest.inputs.get("topic")).toBe("");
      expect(values.pipelineInput("topic")).toBe("");
    });

    it("drops an empty string without a default, so nothing is set", () => {
      const project = projectA();
      const values = valuesOf(project);

      values.setPipelineInput("topic", "");

      expect(project.launchRequest.inputs.has("topic")).toBe(false);
      expect(values.pipelineInput("topic")).toBeUndefined();
    });

    it("leaves other launch inputs untouched", () => {
      const project = projectA();
      const before = toPlain(project.launchRequest).inputs as object;

      valuesOf(project).setPipelineInput("topic", "Birds");

      expect(toPlain(project.launchRequest).inputs).toEqual({
        ...before,
        topic: "Birds",
      });
    });
  });

  describe("Node outputs", () => {
    it("caches an output and carries it along the Node's Flows", () => {
      const project = projectA();

      valuesOf(project).setNodeOutput("node_one", "text", "Once upon a time");

      expect(
        project.launchRequest.nodes.get("node_one").outputs.get("text"),
      ).toBe("Once upon a time");
      expect(storedInputs(project, "node_two")["text"]).toBe(
        "Once upon a time",
      );
    });

    it("replaces a Node's outputs and carries them through a transformer", () => {
      const project = projectWith(smallGraphWithImageTransformer(1));

      valuesOf(project).setNodeOutputs(
        "node_two",
        new Map([["images", "a.png|b.png"]]),
      );

      expect(
        Object.fromEntries(project.launchRequest.nodes.get("node_two").outputs),
      ).toEqual({ images: "a.png|b.png" });
      expect(storedInputs(project, "node_four")).toEqual({ image: "b.png" });
    });

    it("carries an empty output as it comes", () => {
      const project = projectA();

      valuesOf(project).setNodeOutput("node_one", "text", "");

      expect(storedInputs(project, "node_two")["text"]).toBe("");
    });
  });
});
