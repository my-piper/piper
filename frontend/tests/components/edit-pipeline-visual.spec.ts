import { getDebugNode } from "@angular/core";
import { openDialog, readHint } from "../helpers/taiga";
import { diff, patch } from "jsondiffpatch/with-text-diffs";
import { cloneDeep } from "lodash";
import * as YAML from "yaml";
import { EditPipelineVisualComponent } from "src/app/edit-pipeline-visual/edit-pipeline-visual.component";
import { NodeFlow } from "src/models/node-flow";
import { NodeInput } from "src/models/node";
import { Layout, LayoutGroup, PipelineInput } from "src/models/pipeline";
import { Project, ProjectAccess } from "src/models/project";
import { toInstance, toPlain } from "src/utils/models";
import { frameAround, groupMembers } from "src/utils/groups";
import { inputOffset, nodeBox } from "src/utils/node-layout";
import { projectA, projectWith } from "../fixtures/models";
import {
  patchResponsePlain,
  smallGraphPipeline,
  viewerAccessPlain,
} from "../fixtures/plain";
import {
  EDITOR_URL,
  inputPin,
  mouse,
  nodeElement,
  outputPin,
  renderEditor,
} from "../helpers/editor";
import { expectConsoleError } from "../helpers/console";

/** Debounce chain of ProjectManager.markDirty → PATCH (1000 + 3000 ms). */
const AUTOSAVE = 4000;
const UI_DELAY = 250;

/** Draws a wire from `source` and drops it on a node input. */
function connect(
  editor: EditPipelineVisualComponent,
  source: { node: string; output: string } | { input: string },
  to: string,
  input: string,
) {
  if ("node" in source) {
    editor.startNodeFlow(source.node, source.output);
  } else {
    editor.startInputFlow(source.input);
  }
  editor.addFlow(to, input);
}

function flowsBetween(project: Project, from: string, to: string) {
  return [...project.pipeline.flows.values()].filter(
    (f) => f.from === from && f.to === to,
  );
}

/** Graph with node_three exposing extra typed ports for connection rules. */
function connectionProject(): Project {
  const pipeline = smallGraphPipeline() as {
    nodes: Record<string, unknown>;
  };
  pipeline.nodes["node_three"] = {
    _id: "node_three",
    title: "Typed ports",
    version: 1,
    execution: "rapid",
    arrange: { x: 900, y: 240 },
    inputs: {
      words: { order: 1, title: "Words", type: "string", featured: true },
      amount: { order: 2, title: "Amount", type: "integer", featured: true },
      picture: { order: 3, title: "Picture", type: "image", featured: true },
      pictures: {
        order: 4,
        title: "Pictures",
        type: "image[]",
        featured: true,
      },
      doc: {
        order: 5,
        title: "Doc",
        type: "json",
        featured: true,
        schema: { id: "answer" },
      },
      other: {
        order: 6,
        title: "Other doc",
        type: "json",
        featured: true,
        schema: { id: "other" },
      },
    },
    outputs: {
      cover: { title: "Cover", type: "image" },
      answer: { title: "Answer", type: "json", schema: "answer" },
    },
  };
  return projectWith(pipeline);
}

describe("EditPipelineVisualComponent", () => {
  describe("rendering", () => {
    it("renders nodes, pipeline inputs and outputs from the project", async () => {
      vi.useFakeTimers();
      const { element, controller } = await renderEditor();

      const titles = Array.from(element.querySelectorAll("app-node h2")).map(
        (h) => h.textContent.trim(),
      );

      expect(titles).toEqual(["Generate text", "Make JSON"]);
      expect(element.querySelectorAll("app-pipeline-input").length).toBe(1);
      expect(element.querySelectorAll("app-pipeline-output").length).toBe(1);
      controller.verify();
    });

    it("offers editing controls on an editable canvas", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      const add = element.querySelector(".actions a[tuiIconButton]");

      expect(add).not.toBeNull();
    });

    it("hides editing controls on a read-only canvas", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor({ editable: false });

      const add = element.querySelector(".actions a[tuiIconButton]");
      const buttons = element.querySelectorAll("button.edit, button.delete");

      expect(add).toBeNull();
      expect(buttons.length).toBe(0);
    });

    it("opens a project read-only, without runs, for a viewer of its Team", async () => {
      vi.useFakeTimers();
      const project = projectA();
      project.access = toInstance(viewerAccessPlain(), ProjectAccess);

      const { element } = await renderEditor({ project, editable: true });

      expect(element.querySelector(".actions a[tuiIconButton]")).toBeNull();
      expect(
        element.querySelectorAll("button.edit, button.delete, button.run")
          .length,
      ).toBe(0);
    });

    it("marks the Auto start nodes in their header", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor({ editable: false });

      const marks = ["node_one", "node_two"].map((id) => {
        const mark = nodeElement(element, id).querySelector(
          '[data-testid="node-auto-start"]',
        );
        return (
          mark && [mark.getAttribute("aria-label"), mark.getAttribute("title")]
        );
      });

      expect(marks).toEqual([["Auto start", "Auto start"], null]);
    });

    it("runs every node from a plain play button", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      const icons = ["node_one", "node_two"].map((id) =>
        element
          .querySelector(
            `[data-testid="node-${id}"] .item-actions > button.run`,
          )
          .getAttribute("data-icon-start"),
      );

      expect(icons).toEqual(["play", "play"]);
    });

    it("opens the add-node drawer for an empty project", async () => {
      vi.useFakeTimers();
      const project = projectWith({
        ...smallGraphPipeline(),
        start: { nodes: [] },
        inputs: {},
        outputs: {},
        flows: {},
        nodes: {},
      });
      const { router } = await renderEditor({ project });

      await vi.advanceTimersByTimeAsync(500);

      expect(router.url).toBe(`${EDITOR_URL}/(left:add-node)`);
    });
  });

  describe("connecting ports through the canvas", () => {
    it("connects a scalar output to a matching input and marks the project dirty", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const one = nodeElement(element, "node_one");
      const three = nodeElement(element, "node_three");

      mouse(outputPin(one, "Text"), "mousedown");
      detectChanges();
      mouse(inputPin(three, "Words"), "mouseup");
      detectChanges();

      const flows = flowsBetween(project, "node_one", "node_three");
      expect(flows.length).toBe(1);
      expect(flows[0]).toEqual(
        expect.objectContaining({ output: "text", input: "words" }),
      );
      expect(flows[0].transformer).toBeUndefined();
      expect(manager.status()).toBe("dirty");
    });

    it("rejects a scalar connection between different types", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const before = toPlain(project.pipeline);

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      mouse(inputPin(nodeElement(element, "node_three"), "Amount"), "mouseup");
      detectChanges();

      expect(toPlain(project.pipeline)).toEqual(before);
      expect(manager.status()).toBeNull();
    });

    it("draws a pending wire to the canvas point under the pointer when zoomed", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      project.pipeline.layout ??= toInstance({ left: 0, top: 0 }, Layout);
      project.pipeline.layout.zoom = 2;
      const { element, detectChanges } = await renderEditor({ project });
      const pane = element.querySelector<HTMLElement>(".pane");

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      const { left, top } = pane.getBoundingClientRect();
      mouse(document, "mousemove", { x: left + 600, y: top + 300 });
      detectChanges();
      const wire = element.querySelector("path.pending").getAttribute("d");
      mouse(document, "mouseup");

      // 600 × 300 screen px from the pane's corner at 200% = 300 × 150.
      expect(wire).toMatch(/ 300,150$/);
    });

    it("cancels a pending connection when the mouse is released elsewhere", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges, editor } = await renderEditor({
        project,
      });
      const flowsBefore = project.pipeline.flows.size;

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      mouse(document, "mouseup");
      detectChanges();
      mouse(inputPin(nodeElement(element, "node_three"), "Words"), "mouseup");

      expect(editor.state()).toBe("default");
      expect(editor.flow()).toBeNull();
      expect(project.pipeline.flows.size).toBe(flowsBefore);
    });

    it("adds a JSON transformer when a JSON output feeds a scalar input", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor } = await renderEditor({ project });

      connect(
        editor,
        { node: "node_two", output: "result" },
        "node_three",
        "amount",
      );

      const [flow] = flowsBetween(project, "node_two", "node_three");
      expect(flow.transformer.type).toBe("json");
    });

    it("connects JSON ports only when their schemas match", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor } = await renderEditor({ project });

      connect(
        editor,
        { node: "node_three", output: "answer" },
        "node_three",
        "other",
      );
      connect(
        editor,
        { node: "node_three", output: "answer" },
        "node_three",
        "doc",
      );

      const flows = flowsBetween(project, "node_three", "node_three");
      expect(flows.map((f) => f.input)).toEqual(["doc"]);
      expect(flows[0].transformer).toBeUndefined();
    });

    it("adds an array transformer between image and image[] ports", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor } = await renderEditor({ project });

      connect(
        editor,
        { node: "node_two", output: "images" },
        "node_three",
        "picture",
      );
      connect(
        editor,
        { node: "node_two", output: "images" },
        "node_three",
        "pictures",
      );
      connect(
        editor,
        { node: "node_three", output: "cover" },
        "node_three",
        "words",
      );

      const flows = flowsBetween(project, "node_two", "node_three");
      const byInput = new Map(flows.map((f) => [f.input, f]));
      expect(byInput.get("picture").transformer).toEqual(
        expect.objectContaining({ type: "array", index: 0 }),
      );
      expect(byInput.get("pictures").transformer).toBeUndefined();
      expect(flowsBetween(project, "node_three", "node_three")).toEqual([]);
    });

    it("connects a pipeline input only to an input of the same type", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor } = await renderEditor({ project });
      const flows = project.pipeline.inputs.get("topic").flows;

      connect(editor, { input: "topic" }, "node_three", "amount");
      connect(editor, { input: "topic" }, "node_three", "words");

      const targets = [...flows.values()].map((f) => `${f.to}.${f.input}`);
      expect(targets).toEqual(["node_one.prompt", "node_three.words"]);
    });

    it("generates distinct flow keys for repeated connections", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor } = await renderEditor({ project });

      connect(
        editor,
        { node: "node_one", output: "text" },
        "node_three",
        "words",
      );
      connect(
        editor,
        { node: "node_one", output: "text" },
        "node_three",
        "words",
      );

      const keys = [...project.pipeline.flows.keys()];
      expect(new Set(keys).size).toBe(keys.length);
      expect(flowsBetween(project, "node_one", "node_three").length).toBe(2);
    });
  });

  describe("adding and removing graph elements", () => {
    it("adds a dropped catalog node, making it the first start node", async () => {
      vi.useFakeTimers();
      const project = projectWith({
        ...smallGraphPipeline(),
        start: { nodes: [] },
      });
      const { editor, controller } = await renderEditor({ project });

      editor.addNode(120, 80, { node: "catalog_node" });
      controller.expectOne("/api/nodes/catalog_node").flush({
        _id: "catalog_node",
        title: "Catalog",
        arrange: { x: 0, y: 0 },
        inputs: {},
        outputs: {},
      });
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      const added = [...project.pipeline.nodes.keys()].filter((k) =>
        k.startsWith("catalog_node_"),
      );
      expect(added.length).toBe(1);
      expect(project.pipeline.nodes.get(added[0]).arrange).toEqual(
        expect.objectContaining({ x: 120, y: 80 }),
      );
      expect(project.pipeline.start.nodes).toEqual(added);
    });

    it("keeps existing start nodes and gives each added node a unique id", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, controller } = await renderEditor({ project });
      const catalog = {
        _id: "catalog_node",
        title: "C",
        arrange: { x: 0, y: 0 },
        inputs: {},
        outputs: {},
      };

      editor.addNode(0, 0, { node: "catalog_node" });
      controller.expectOne("/api/nodes/catalog_node").flush(catalog);
      editor.addNode(10, 10, { node: "catalog_node" });
      controller.expectOne("/api/nodes/catalog_node").flush(catalog);
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(project.pipeline.start.nodes).toEqual(["node_one"]);
      expect(project.pipeline.nodes.size).toBe(4);
    });

    it("shows a visible error when the node cannot be loaded", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 404");
      const project = projectA();
      const { editor, controller, detectChanges } = await renderEditor({
        project,
      });

      editor.addNode(0, 0, { node: "missing" });
      controller
        .expectOne("/api/nodes/missing")
        .flush("Node not found", { status: 404, statusText: "Not Found" });
      detectChanges();

      expect(project.pipeline.nodes.size).toBe(2);
      expect(openDialog()).not.toBeNull();
    });

    it("removes a node through its menu and sanitation drops dangling references", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, manager, detectChanges } = await renderEditor({
        project,
      });

      editor.removeNode("node_one");
      detectChanges();
      await vi.advanceTimersByTimeAsync(1000);

      expect(project.pipeline.nodes.has("node_one")).toBe(false);
      expect(project.pipeline.start.nodes).toEqual([]);
      expect(project.pipeline.flows.size).toBe(0);
      expect(project.pipeline.inputs.has("topic")).toBe(false);
      expect(project.launchRequest.nodes.has("node_one")).toBe(false);
      expect(project.launchRequest.inputs.has("topic")).toBe(false);
      expect(project.pipeline.outputs.has("result")).toBe(true);
      expect(manager.status()).toBe("dirty");
    });

    it("drops a pipeline input from the selection with its last flow", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor } = await renderEditor({ project });
      editor.toggleSelection("input:topic");
      editor.toggleSelection("node:node_two");

      editor.removeInputFlow("topic", "topic_to_prompt");

      expect([...editor.selection()]).toEqual(["node:node_two"]);
    });

    it("removes flows, pipeline inputs and outputs and marks dirty", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, manager } = await renderEditor({ project });

      editor.removeFlow("one_to_two");
      editor.removeInputFlow("topic", "topic_to_prompt");
      editor.removeOutput("result");

      expect(project.pipeline.flows.size).toBe(0);
      expect(project.pipeline.inputs.has("topic")).toBe(false);
      expect(project.pipeline.outputs.size).toBe(0);
      expect(manager.status()).toBe("dirty");
    });

    it("takes a node input out as a pipeline input with its explicit falsy default", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor } = await renderEditor({ project });
      const node = project.pipeline.nodes.get("node_two");

      editor.takeOutPipelineInput({
        input: { id: "flag", input: node.inputs.get("flag") },
        node: { id: "node_two", node },
      });

      const input = project.pipeline.inputs.get("flag");
      expect(input).toBeInstanceOf(PipelineInput);
      expect(input.default).toBe(false);
      expect(input.type).toBe("boolean");
      expect([...input.flows.values()]).toEqual([
        expect.objectContaining({ to: "node_two", input: "flag" }),
      ]);
      expect(input.arrange).toEqual(
        expect.objectContaining({
          x: node.arrange.x - 100,
          y: node.arrange.y,
        }),
      );
    });

    it("takes the same input out twice under distinct ids", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor } = await renderEditor({ project });
      const node = project.pipeline.nodes.get("node_two");
      const event = {
        input: { id: "count", input: node.inputs.get("count") },
        node: { id: "node_two", node },
      };

      editor.takeOutPipelineInput(event);
      editor.takeOutPipelineInput(event);

      const ids = [...project.pipeline.inputs.keys()].filter((k) =>
        k.startsWith("count"),
      );
      expect(ids.length).toBe(2);
      expect(project.pipeline.inputs.get(ids[0])).not.toBe(
        project.pipeline.inputs.get(ids[1]),
      );
    });

    it("takes a node output out as a pipeline output", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor } = await renderEditor({ project });
      const node = project.pipeline.nodes.get("node_one");

      editor.takeOutPipelineOutput({
        output: { id: "text", output: node.outputs.get("text") },
        node: { id: "node_one", node },
      });

      const output = project.pipeline.outputs.get("text");
      expect(output.type).toBe("string");
      expect([...output.flows.values()]).toEqual([
        expect.objectContaining({ from: "node_one", output: "text" }),
      ]);
    });

    it("takes out a pipeline input without storing its default as a value", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor } = await renderEditor({ project });
      const node = project.pipeline.nodes.get("node_two");

      for (const id of ["flag", "count", "label"]) {
        editor.takeOutPipelineInput({
          input: { id, input: node.inputs.get(id) },
          node: { id: "node_two", node },
        });
      }

      expect(project.pipeline.inputs.get("flag").default).toBe(false);
      expect(project.pipeline.inputs.get("count").default).toBe(0);
      expect(project.pipeline.inputs.get("label").default).toBe("");
      expect(project.launchRequest.inputs.has("flag")).toBe(false);
      expect(project.launchRequest.inputs.has("count")).toBe(false);
      expect(project.launchRequest.inputs.has("label")).toBe(false);
    });

    it("shows a taken-out pipeline input's default on its card", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });
      const node = project.pipeline.nodes.get("node_one");

      editor.takeOutPipelineInput({
        input: { id: "temperature", input: node.inputs.get("temperature") },
        node: { id: "node_one", node },
      });
      detectChanges();

      const field = element.querySelector<HTMLInputElement>(
        '.input[data-pick="input:temperature"] app-edit-pipeline-input input',
      );
      expect(project.launchRequest.inputs.has("temperature")).toBe(false);
      expect(field.value).toBe("0.5");
    });

    it("stores a manually set node output on that node and carries it along its flow", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor } = await renderEditor({ project });
      const twoBefore = toPlain(
        project.launchRequest.nodes.get("node_two"),
      ) as {
        inputs: object;
        outputs: object;
      };

      editor.setNodeOutput("node_one", "text", "");

      expect(
        project.launchRequest.nodes.get("node_one").outputs.get("text"),
      ).toBe("");
      expect(toPlain(project.launchRequest.nodes.get("node_two"))).toEqual({
        inputs: { ...twoBefore.inputs, text: "" },
        outputs: twoBefore.outputs,
      });
    });
  });

  describe("inline edit and delete buttons", () => {
    function nodeBox(element: HTMLElement, id: string) {
      return element.querySelector(`.node[data-node="${id}"]`) as HTMLElement;
    }

    function inputBox(element: HTMLElement, id: string) {
      return element.querySelector(
        `.input[data-pick="input:${id}"]`,
      ) as HTMLElement;
    }

    function outputBox(element: HTMLElement, id: string) {
      return element.querySelector(
        `.output[data-pick="output:${id}"]`,
      ) as HTMLElement;
    }

    async function click(target: Element, detectChanges: () => void) {
      (target as HTMLElement).click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();
    }

    function dialogButton(label: string) {
      return Array.from(openDialog().querySelectorAll("button")).find(
        (b) => b.textContent.trim() === label,
      );
    }

    function scriptNodeProject() {
      const pipeline = smallGraphPipeline() as {
        nodes: Record<string, Record<string, unknown>>;
      };
      pipeline.nodes["node_one"]["source"] = "script";
      return projectWith(pipeline);
    }

    it("offers Edit on script nodes only to a non-editor owner", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor({ project: scriptNodeProject() });

      const one = nodeBox(element, "node_one");
      const two = nodeBox(element, "node_two");

      expect(one.querySelector("button.edit")).not.toBeNull();
      expect(two.querySelector("button.edit")).toBeNull();
      expect(one.querySelector("button.delete")).not.toBeNull();
      expect(two.querySelector("button.delete")).not.toBeNull();
    });

    it("puts Run, Edit and Delete in one row on the node", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor({ project: scriptNodeProject() });

      const row = nodeBox(element, "node_one").querySelectorAll(
        ":scope > .item-actions > [tuiIconButton]",
      );

      const kinds = ["run", "app", "edit", "delete"];
      expect(
        Array.from(row, (b) => kinds.find((k) => b.classList.contains(k))),
      ).toEqual(["run", "edit", "delete"]);
    });

    it("opens the node's script editor from Edit", async () => {
      vi.useFakeTimers();
      const { element, router, detectChanges } = await renderEditor({
        project: scriptNodeProject(),
      });

      await click(
        nodeBox(element, "node_one").querySelector("button.edit"),
        detectChanges,
      );

      expect(router.url).toBe(`${EDITOR_URL}/nodes/node_one/edit/script`);
    });

    it("deletes a node only after the confirmation", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });

      await click(
        nodeBox(element, "node_one").querySelector("button.delete"),
        detectChanges,
      );
      const asked = project.pipeline.nodes.has("node_one");
      await click(dialogButton("Delete"), detectChanges);

      expect(asked).toBe(true);
      expect(project.pipeline.nodes.has("node_one")).toBe(false);
      expect(element.querySelector('[data-testid="node-node_one"]')).toBeNull();
    });

    it("shows a node changed in place by another editor once the project is marked dirty", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const title = () =>
        nodeElement(element, "node_one")
          .querySelector('[data-testid="node-title"]')
          .textContent.trim();

      project.pipeline.nodes.get("node_one").title = "Renamed";
      manager.markDirty();
      detectChanges();

      expect(title()).toBe("Renamed");
    });

    it("shows a node title with markup as text in the confirmation", async () => {
      vi.useFakeTimers();
      const pipeline = smallGraphPipeline() as {
        nodes: Record<string, Record<string, unknown>>;
      };
      pipeline.nodes["node_one"]["title"] = "<b>bold</b> & co";
      const { element, detectChanges } = await renderEditor({
        project: projectWith(pipeline),
      });

      await click(
        nodeBox(element, "node_one").querySelector("button.delete"),
        detectChanges,
      );

      expect(openDialog().querySelector("b")).toBeNull();
      expect(openDialog().textContent).toContain("«<b>bold</b> & co»");
    });

    it("keeps the node when the ghost Cancel of the confirmation is chosen", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });

      await click(
        nodeBox(element, "node_one").querySelector("button.delete"),
        detectChanges,
      );
      const appearances = ["Delete", "Cancel"].map((label) =>
        dialogButton(label).getAttribute("data-appearance"),
      );
      await click(dialogButton("Cancel"), detectChanges);

      expect(appearances).toEqual(["primary-destructive", "flat-grayscale"]);
      expect(project.pipeline.nodes.has("node_one")).toBe(true);
      expect(manager.status()).not.toBe("dirty");
    });

    it("gives a pipeline input Delete but no Edit", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      const input = inputBox(element, "topic");

      expect(input.querySelector("button.delete")).not.toBeNull();
      expect(input.querySelector("button.edit")).toBeNull();
    });

    it("turns a pipeline input's Required off and on, with a hint for each state", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });
      const box = () => inputBox(element, "topic");
      const toggle = () =>
        box().querySelector<HTMLElement>("[data-testid=input-required]");
      const shown = async () => ({
        required: project.pipeline.inputs.get("topic").required,
        pressed: toggle().getAttribute("aria-pressed"),
        title: box().querySelector(".title").textContent.trim(),
        hint: await readHint(toggle(), detectChanges, (hint) =>
          hint.textContent.trim(),
        ),
      });
      const before = await shown();

      await click(toggle(), detectChanges);
      const off = await shown();
      await click(toggle(), detectChanges);
      const on = await shown();

      expect(before).toEqual({
        required: true,
        pressed: "true",
        title: "Topic",
        hint: "Required: callers of the Deploy must send this input. Click to make it optional.",
      });
      expect(off).toEqual({
        required: false,
        pressed: "false",
        title: "Topic",
        hint: "Optional. Click to make it required.",
      });
      expect(on).toEqual(before);
    });

    it("marks a required input on a read-only canvas without a button", async () => {
      vi.useFakeTimers();
      const { element, detectChanges } = await renderEditor({
        editable: false,
      });
      const mark = inputBox(element, "topic").querySelector<HTMLElement>(
        "[data-testid=input-required]",
      );

      const hint = await readHint(mark, detectChanges, (shown) =>
        shown.textContent.trim(),
      );

      expect(mark.closest("button")).toBeNull();
      expect(mark.getAttribute("aria-label")).toBe("Required");
      expect(hint).toBe(
        "Required: callers of the Deploy must send this input.",
      );
    });

    it("leaves an optional input unmarked on a read-only canvas", async () => {
      vi.useFakeTimers();
      const project = projectA();
      project.pipeline.inputs.get("topic").required = false;

      const { element } = await renderEditor({ project, editable: false });

      const box = inputBox(element, "topic");
      expect(box).not.toBeNull();
      expect(box.querySelector("[data-testid=input-required]")).toBeNull();
    });

    it("deletes a pipeline input after the confirmation", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });

      await click(
        inputBox(element, "topic").querySelector("button.delete"),
        detectChanges,
      );
      await click(dialogButton("Delete"), detectChanges);

      expect(project.pipeline.inputs.has("topic")).toBe(false);
    });

    it("deletes a pipeline output after the confirmation", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });

      await click(
        outputBox(element, "result").querySelector("button.delete"),
        detectChanges,
      );
      await click(dialogButton("Delete"), detectChanges);

      expect(project.pipeline.outputs.has("result")).toBe(false);
    });

    it("puts the Delete of a pipeline input in its title row", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      const button = inputBox(element, "topic").querySelector("button.delete");

      expect(button.parentElement.matches("app-pipeline-input > .head")).toBe(
        true,
      );
    });

    it("turns a pipeline output into the Launch Thumbnail and back", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });
      const toggle = () =>
        outputBox(element, "result").querySelector<HTMLElement>(
          "button[data-testid=output-thumbnail]",
        );
      const shown = async () => ({
        thumbnail: !!project.pipeline.outputs.get("result").launchThumbnail,
        pressed: toggle().getAttribute("aria-pressed"),
        hint: await readHint(toggle(), detectChanges, (hint) =>
          hint.textContent.trim(),
        ),
      });
      const before = await shown();

      await click(toggle(), detectChanges);
      const on = await shown();
      await click(toggle(), detectChanges);
      const off = await shown();

      expect(before).toEqual({
        thumbnail: false,
        pressed: "false",
        hint: "Use as launch thumbnail",
      });
      expect(on).toEqual({
        thumbnail: true,
        pressed: "true",
        hint: "Stop using as launch thumbnail",
      });
      expect(off).toEqual(before);
    });

    it("marks the Launch Thumbnail on a read-only canvas without a button", async () => {
      vi.useFakeTimers();
      const project = projectA();
      project.pipeline.outputs.get("result").launchThumbnail = true;

      const { element } = await renderEditor({ project, editable: false });

      const mark = outputBox(element, "result").querySelector(
        "[data-testid=output-thumbnail]",
      );
      expect(mark.closest("button")).toBeNull();
      expect(mark.getAttribute("aria-label")).toBe("Launch thumbnail");
    });

    it("leaves any other output unmarked on a read-only canvas", async () => {
      vi.useFakeTimers();

      const { element } = await renderEditor({ editable: false });

      const box = outputBox(element, "result");
      expect(box).not.toBeNull();
      expect(box.querySelector("[data-testid=output-thumbnail]")).toBeNull();
    });

    it("puts the Delete of a pipeline output inside its box", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      const button = outputBox(element, "result").querySelector(
        "button.delete",
      );

      expect(button.parentElement.tagName).toBe("APP-PIPELINE-OUTPUT");
    });

    it("keeps a pipeline output when its confirmation is cancelled", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });

      await click(
        outputBox(element, "result").querySelector("button.delete"),
        detectChanges,
      );
      const asked = openDialog() !== null;
      await click(dialogButton("Cancel"), detectChanges);

      expect(asked).toBe(true);
      expect(project.pipeline.outputs.has("result")).toBe(true);
    });

    it("deletes a node flow only after a confirmation naming both ends", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });

      await click(flowDelete(element, "node"), detectChanges);
      const text = openDialog().textContent;
      const asked = project.pipeline.flows.has("one_to_two");
      await click(dialogButton("Delete"), detectChanges);

      expect(text).toContain(
        "Delete connection «Generate text.text» → «Make JSON.text»?",
      );
      expect(text).not.toContain("transformer");
      expect(asked).toBe(true);
      expect(project.pipeline.flows.has("one_to_two")).toBe(false);
    });

    it("keeps a node flow when its confirmation is cancelled", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });

      await click(flowDelete(element, "node"), detectChanges);
      await click(dialogButton("Cancel"), detectChanges);

      expect(project.pipeline.flows.has("one_to_two")).toBe(true);
      expect(manager.status()).not.toBe("dirty");
    });

    it("warns that a flow's transformer is deleted with it", async () => {
      vi.useFakeTimers();
      const pipeline = smallGraphPipeline() as {
        flows: Record<string, Record<string, unknown>>;
        nodes: Record<string, Record<string, unknown>>;
      };
      pipeline.flows["one_to_two"]["transformer"] = {
        type: "array",
        index: 0,
        path: "",
      };
      pipeline.nodes["node_one"]["title"] = "<b>bold</b>";
      const { element, detectChanges } = await renderEditor({
        project: projectWith(pipeline),
      });

      await click(flowDelete(element, "node"), detectChanges);

      expect(openDialog().querySelector("b")).toBeNull();
      expect(openDialog().textContent).toContain(
        "«<b>bold</b>.text» → «Make JSON.text»? Its transformer is deleted too.",
      );
    });

    it("deletes a pipeline input flow only after the confirmation", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges } = await renderEditor({ project });

      await click(flowDelete(element, "input"), detectChanges);
      const text = openDialog().textContent;
      const asked = project.pipeline.inputs.has("topic");
      await click(dialogButton("Delete"), detectChanges);

      expect(text).toContain(
        "Delete connection from pipeline input «topic» → «Generate text.prompt»?",
      );
      expect(asked).toBe(true);
      expect(project.pipeline.inputs.has("topic")).toBe(false);
    });

    /** The fixture's flows: its input → node flow is drawn before the node → node one. */
    function flowDelete(element: HTMLElement, kind: "input" | "node") {
      const buttons = element.querySelectorAll<HTMLElement>(
        ".flow > button.delete",
      );
      expect(buttons.length).toBe(2);
      return buttons[kind === "input" ? 0 : 1];
    }
  });

  describe("moving and zooming", () => {
    it("moves a node by dragging it on the canvas grid", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const node = nodeElement(element, "node_one").closest(
        ".node",
      ) as HTMLElement;
      const title = node.querySelector("h2");
      const start = title.getBoundingClientRect();

      mouse(title, "mousedown", { x: start.left + 5, y: start.top + 5 });
      await vi.advanceTimersByTimeAsync(100);
      mouse(document, "mousemove", { x: start.left + 48, y: start.top + 64 });
      mouse(document, "mouseup", { x: start.left + 48, y: start.top + 64 });
      detectChanges();
      await vi.advanceTimersByTimeAsync(100);

      const { x, y } = project.pipeline.nodes.get("node_one").arrange;
      expect(x % 10).toBe(0);
      expect(y % 10).toBe(0);
      expect(x).toBeGreaterThan(200);
      expect(y).toBeGreaterThan(40);
      expect(node.style.left).toBe(`${x}px`);
      expect(manager.status()).toBe("dirty");
    });

    it("does not move nodes in a read-only scheme", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, manager } = await renderEditor({
        project,
        editable: false,
        runs: false,
      });
      const title = nodeElement(element, "node_one").querySelector("h2");
      const before = { ...project.pipeline.nodes.get("node_one").arrange };

      mouse(title, "mousedown", { x: 10, y: 10 });
      await vi.advanceTimersByTimeAsync(100);
      mouse(document, "mousemove", { x: 300, y: 300 });
      mouse(document, "mouseup", { x: 300, y: 300 });
      await vi.advanceTimersByTimeAsync(100);

      expect({ ...project.pipeline.nodes.get("node_one").arrange }).toEqual(
        before,
      );
      expect(manager.status()).toBeNull();
    });

    it("stores ctrl+wheel zoom in the pipeline layout", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, manager } = await renderEditor({ project });
      const pane = element.querySelector(".pane") as HTMLElement;

      pane.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, bubbles: true }),
      );

      // e^(20 × 0.01) ≈ 1.221
      expect(project.pipeline.layout.zoom).toBe(1.221);
      expect(pane.style.transform).toBe("scale(1.221)");
      expect(manager.status()).toBe("dirty");
    });

    it("zooms from the toolbar and shows the zoom level", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, fixture } = await renderEditor({ project });
      const button = (id: string) =>
        element.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement;

      button("zoom-in").click();
      fixture.detectChanges();
      const zoomedIn = project.pipeline.layout.zoom;
      const label = button("zoom-reset").textContent.trim();
      button("zoom-reset").click();
      fixture.detectChanges();

      expect(zoomedIn).toBe(1.2);
      expect(label).toBe("120%");
      expect(project.pipeline.layout.zoom).toBe(1);
      expect(button("zoom-reset").textContent.trim()).toBe("100%");
    });
  });

  describe("selection and drawers", () => {
    function shiftPointer(
      target: Element,
      type: "pointerdown" | "pointermove" | "pointerup",
      {
        x,
        y,
      }: {
        x: number;
        y: number;
      },
    ) {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          button: 0,
          shiftKey: true,
          pointerType: "mouse",
          pointerId: 1,
        }),
      );
    }

    function nodeBox(element: HTMLElement, id: string) {
      return element.querySelector(`.node[data-node="${id}"]`) as HTMLElement;
    }

    it("selects nodes touched by a Shift + drag marquee", async () => {
      vi.useFakeTimers();
      const { element, detectChanges, router } = await renderEditor();
      const grid = element.querySelector(".pane > svg rect");
      const one = nodeBox(element, "node_one").getBoundingClientRect();
      const two = nodeBox(element, "node_two").getBoundingClientRect();
      const from = {
        x: Math.min(one.left, two.left) - 5,
        y: Math.min(one.top, two.top) - 5,
      };
      const to = {
        x: Math.max(one.right, two.right) + 5,
        y: Math.max(one.bottom, two.bottom) + 5,
      };

      shiftPointer(grid, "pointerdown", from);
      shiftPointer(grid, "pointermove", to);
      shiftPointer(grid, "pointerup", to);
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(nodeBox(element, "node_one").classList).toContain("picked");
      expect(nodeBox(element, "node_two").classList).toContain("picked");
      expect(router.url).toBe(EDITOR_URL);
    });

    it("toggles a node with Shift + click without opening its drawer", async () => {
      vi.useFakeTimers();
      const { element, detectChanges, router } = await renderEditor();
      const title = nodeElement(element, "node_two").querySelector("h2");
      const click = () =>
        title.dispatchEvent(
          new MouseEvent("click", { bubbles: true, shiftKey: true }),
        );

      await click();
      detectChanges();
      const picked = nodeBox(element, "node_two").classList.contains("picked");
      await click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(picked).toBe(true);
      expect(nodeBox(element, "node_two").classList).not.toContain("picked");
      expect(router.url).toBe(EDITOR_URL);
    });

    it("moves selected nodes together and clears the selection on Escape", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const { nodes } = project.pipeline;
      const shiftClick = (id: string) =>
        nodeElement(element, id)
          .querySelector("h2")
          .dispatchEvent(
            new MouseEvent("click", { bubbles: true, shiftKey: true }),
          );
      shiftClick("node_one");
      shiftClick("node_two");
      detectChanges();
      const before = {
        one: { ...nodes.get("node_one").arrange },
        two: { ...nodes.get("node_two").arrange },
      };
      const title = nodeElement(element, "node_one").querySelector("h2");
      const start = title.getBoundingClientRect();

      mouse(title, "mousedown", { x: start.left + 5, y: start.top + 5 });
      await vi.advanceTimersByTimeAsync(100);
      mouse(document, "mousemove", { x: start.left + 48, y: start.top + 64 });
      mouse(document, "mouseup", { x: start.left + 48, y: start.top + 64 });
      detectChanges();
      await vi.advanceTimersByTimeAsync(100);
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      detectChanges();

      const one = nodes.get("node_one").arrange;
      const two = nodes.get("node_two").arrange;
      expect(one.x - before.one.x).not.toBe(0);
      expect(two.x - before.two.x).toBe(one.x - before.one.x);
      expect(two.y - before.two.y).toBe(one.y - before.one.y);
      expect(nodeBox(element, "node_two").style.left).toBe(`${two.x}px`);
      expect(nodeBox(element, "node_one").classList).not.toContain("picked");
      expect(manager.status()).toBe("dirty");
    });

    it("opens the node drawer when a node is clicked", async () => {
      vi.useFakeTimers();
      const { element, router } = await renderEditor();

      nodeElement(element, "node_two").querySelector("h2").click();
      await vi.advanceTimersByTimeAsync(0);

      expect(router.url).toBe(`${EDITOR_URL}/(right:nodes/node_two)`);
    });

    it("clears the selection when a node is clicked without a modifier", async () => {
      vi.useFakeTimers();
      const { element, detectChanges, router } = await renderEditor();
      nodeElement(element, "node_one")
        .querySelector("h2")
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, shiftKey: true }),
        );
      detectChanges();
      const pickedBefore = nodeBox(element, "node_one").classList.contains(
        "picked",
      );

      nodeElement(element, "node_two").querySelector("h2").click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(pickedBefore).toBe(true);
      expect(nodeBox(element, "node_one").classList).not.toContain("picked");
      expect(router.url).toBe(`${EDITOR_URL}/(right:nodes/node_two)`);
    });

    it("clears the selection and closes the drawer when the empty canvas is clicked", async () => {
      vi.useFakeTimers();
      const { element, detectChanges, router } = await renderEditor();
      nodeElement(element, "node_two").querySelector("h2").click();
      await vi.advanceTimersByTimeAsync(0);
      nodeElement(element, "node_one")
        .querySelector("h2")
        .dispatchEvent(
          new MouseEvent("click", { bubbles: true, shiftKey: true }),
        );
      detectChanges();
      const opened = router.url;
      const pickedBefore = nodeBox(element, "node_one").classList.contains(
        "picked",
      );

      (element.querySelector(".pane > svg rect") as SVGElement).dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(opened).toBe(`${EDITOR_URL}/(right:nodes/node_two)`);
      expect(pickedBefore).toBe(true);
      expect(nodeBox(element, "node_one").classList).not.toContain("picked");
      expect(router.url).toBe(EDITOR_URL);
    });

    it("keeps the drawer open when a non-empty canvas element is clicked", async () => {
      vi.useFakeTimers();
      const { element, detectChanges, router } = await renderEditor();
      nodeElement(element, "node_two").querySelector("h2").click();
      await vi.advanceTimersByTimeAsync(0);

      element
        .querySelector("app-pipeline-input")
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(router.url).toBe(`${EDITOR_URL}/(right:nodes/node_two)`);
    });

    it("takes an input out of a node through its port menu", async () => {
      vi.useFakeTimers();
      const { element, editor, detectChanges } = await renderEditor();
      const before = editor.pipeline().inputs.size;
      const port = nodeElement(element, "node_two").querySelector(
        "ul.inputs button.port, ul.widgets button.port",
      ) as HTMLElement;

      port.click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      Array.from(document.querySelectorAll("tui-data-list button"))
        .find((b) => b.textContent.trim() === "Take out")
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(editor.pipeline().inputs.size).toBe(before + 1);
      expect(
        getDebugNode(
          nodeElement(element, "node_two").closest("app-node"),
        )?.componentInstance.openMenu(),
      ).toBeNull();
    });

    it("does not select a node when one of its buttons is clicked", async () => {
      vi.useFakeTimers();
      const { element, router, detectChanges } = await renderEditor();
      const port = nodeElement(element, "node_two").querySelector(
        "ul.inputs button.port, ul.widgets button.port",
      ) as HTMLElement;

      port.click();
      await vi.advanceTimersByTimeAsync(0);
      const url = router.url;
      // the click opens the port's menu; close it, or its iframe outlives the spec
      port.click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(0);

      expect(url).toBe(EDITOR_URL);
    });
  });

  describe("persistence", () => {
    it("saves a canvas connection as a PATCH whose delta rebuilds the edit", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const baseline = cloneDeep(toPlain(project.pipeline));
      const { element, detectChanges, controller } = await renderEditor({
        project,
      });

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      mouse(inputPin(nodeElement(element, "node_three"), "Words"), "mouseup");
      await vi.advanceTimersByTimeAsync(AUTOSAVE);
      const request = controller.expectOne(
        "/api/projects/project_aaaa/patch/rev_a_1",
      );
      const body = request.request.body as {
        pipeline: object;
      };
      request.flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      const rebuilt = patch(cloneDeep(baseline), body.pipeline as never);
      const added = toInstance(rebuilt as object, NodeFlow as never);
      expect(request.request.method).toBe("PATCH");
      expect(Object.keys(body)).toEqual(["pipeline"]);
      expect(rebuilt).toEqual(toPlain(project.pipeline));
      expect(
        diff(baseline, rebuilt) as unknown as {
          flows: object;
        },
      ).toEqual(expect.objectContaining({ flows: expect.any(Object) }));
      expect(added).toBeDefined();
      expect(project.revision).toBe("rev_a_2");
      controller.verify();
    });
  });

  describe("canvas hint", () => {
    it("shows the pan and zoom hint on hover", async () => {
      vi.useFakeTimers();
      const { detectChanges, element } = await renderEditor();
      const toggle = element.querySelector<HTMLElement>(
        "[data-testid=canvas-hint-toggle]",
      );

      const shown = await readHint(
        toggle,
        detectChanges,
        (hint) => hint.textContent,
      );

      expect(shown).toContain("Drag empty space");
    });

    it("names every canvas icon button", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();
      const label = (selector: string) =>
        element.querySelector(selector)?.getAttribute("aria-label");
      const node = nodeElement(element, "node_one");

      const labels = {
        zoomOut: label("[data-testid=zoom-out]"),
        zoomIn: label("[data-testid=zoom-in]"),
        reset: label("[data-testid=zoom-reset]"),
        fit: label("[data-testid=zoom-fit]"),
        shortcuts: label("[data-testid=canvas-hint-toggle]"),
        addNode: label("[data-testid=add-node]"),
        run: node.parentElement
          .querySelector("[data-testid=node-run]")
          ?.getAttribute("aria-label"),
        deleteNode: node.parentElement
          .querySelector(".item-actions .delete")
          ?.getAttribute("aria-label"),
        deleteFlow: label(".flow .delete"),
        deleteInput: label("app-pipeline-input .delete"),
        deleteOutput: label("app-pipeline-output .delete"),
      };
      const unlabelled = Array.from(
        element.querySelectorAll("[tuiIconButton]"),
      ).filter((b) => !b.getAttribute("aria-label") && !b.textContent.trim());

      expect(labels).toEqual({
        zoomOut: "Zoom out (Ctrl/⌘ + minus)",
        zoomIn: "Zoom in (Ctrl/⌘ + plus)",
        reset: "Reset zoom (Ctrl/⌘ + 0)",
        fit: "Fit to screen (Shift + 1)",
        shortcuts: "Keyboard shortcuts (?)",
        addNode: "Add node",
        run: "Run this node",
        deleteNode: "Delete node",
        deleteFlow: "Delete flow",
        deleteInput: "Delete pipeline input",
        deleteOutput: "Delete pipeline output",
      });
      expect(unlabelled).toEqual([]);
    });

    it("names the minimap toggle by what it does next", async () => {
      vi.useFakeTimers();
      const { detectChanges, element } = await renderEditor();
      const toggle = element.querySelector<HTMLElement>(
        "[data-testid=minimap-toggle]",
      );
      const before = toggle.getAttribute("aria-label");

      toggle.click();
      detectChanges();

      expect([before, toggle.getAttribute("aria-label")]).toEqual([
        "Hide minimap",
        "Show minimap",
      ]);
      toggle.click();
      detectChanges();
    });

    it("shows a button's hint on hover", async () => {
      vi.useFakeTimers();
      const { detectChanges, element } = await renderEditor();
      const button = element.querySelector<HTMLElement>(
        "[data-testid=zoom-fit]",
      );

      const shown = await readHint(
        button,
        detectChanges,
        (hint) => hint.textContent,
      );

      expect(shown).toContain("Fit to screen (Shift + 1)");
    });
  });

  describe("keyboard shortcuts", () => {
    function press(
      target: EventTarget,
      key: string,
      modifiers: KeyboardEventInit = {},
    ) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...modifiers,
      });
      target.dispatchEvent(event);
      return event;
    }

    async function settle(detectChanges: () => void) {
      detectChanges();
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();
    }

    async function confirmDelete(detectChanges: () => void) {
      Array.from(openDialog().querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Delete")
        .click();
      await settle(detectChanges);
    }

    it("selects every node, input and output with Ctrl + A", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element } = await renderEditor({ project });
      const { nodes, inputs, outputs } = project.pipeline;

      const event = press(element, "a", { ctrlKey: true });

      expect(event.defaultPrevented).toBe(true);
      expect(editor.selection().size).toBe(
        nodes.size + (inputs?.size ?? 0) + (outputs?.size ?? 0),
      );
      expect(editor.selection().has("node:node_one")).toBe(true);
    });

    it("deletes the whole selection after one confirmation", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      press(element, "a", { metaKey: true });

      press(element, "Delete");
      await settle(detectChanges);
      const asked = openDialog().textContent;
      await confirmDelete(detectChanges);

      expect(asked).toContain("selected items");
      expect(project.pipeline.nodes.size).toBe(0);
      expect(project.pipeline.inputs?.size ?? 0).toBe(0);
      expect(project.pipeline.outputs?.size ?? 0).toBe(0);
      expect(manager.status()).toBe("dirty");
      expect(
        element.querySelectorAll("app-node, app-pipeline-input, .pane path"),
      ).toHaveLength(0);
    });

    it("asks the item's own question when one item is selected", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });
      editor.toggleSelection("input:topic");

      press(element, "Backspace");
      await settle(detectChanges);
      const asked = openDialog().textContent;
      await confirmDelete(detectChanges);

      expect(asked).toContain("pipeline input");
      expect(project.pipeline.inputs.has("topic")).toBe(false);
    });

    it("asks a node's own question for a single selected node", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });
      editor.toggleSelection("node:node_two");

      press(element, "Delete");
      await settle(detectChanges);
      const asked = openDialog().textContent;
      await confirmDelete(detectChanges);

      expect(asked).toContain("Delete node");
      expect(project.pipeline.nodes.has("node_two")).toBe(false);
    });

    it("does nothing on Delete with an empty selection", async () => {
      vi.useFakeTimers();
      const { element, detectChanges } = await renderEditor();

      const event = press(element, "Delete");
      await settle(detectChanges);

      expect(event.defaultPrevented).toBe(false);
      expect(openDialog()).toBeNull();
    });

    it("leaves keys typed into a field alone", async () => {
      vi.useFakeTimers();
      const { editor, element } = await renderEditor();
      const field = document.createElement("input");
      element.append(field);

      const event = press(field, "a", { ctrlKey: true });

      expect(event.defaultPrevented).toBe(false);
      expect(editor.selection().size).toBe(0);
      field.remove();
    });

    it("ignores presses outside the canvas", async () => {
      vi.useFakeTimers();
      const { editor } = await renderEditor();
      const outside = document.createElement("div");
      document.body.append(outside);

      press(outside, "a", { ctrlKey: true });

      expect(editor.selection().size).toBe(0);
      outside.remove();
    });

    it("does not select or delete in the read-only scheme", async () => {
      vi.useFakeTimers();
      const { editor, element } = await renderEditor({
        editable: false,
        runs: false,
      });

      const selectAll = press(element, "a", { ctrlKey: true });
      const launch = press(element, "Enter", { ctrlKey: true });

      expect(selectAll.defaultPrevented).toBe(false);
      expect(launch.defaultPrevented).toBe(false);
      expect(editor.selection().size).toBe(0);
    });

    it("launches with Ctrl + Enter unless a launch is under way", async () => {
      vi.useFakeTimers();
      const { editor, element } = await renderEditor();
      const run = vi.spyOn(editor, "run").mockImplementation(() => {});

      press(element, "Enter", { ctrlKey: true });
      editor.launching.set(true);
      press(element, "Enter", { ctrlKey: true });

      expect(run).toHaveBeenCalledTimes(1);
    });

    it("opens the shortcut list with ?", async () => {
      vi.useFakeTimers();
      const { editor, element, detectChanges } = await renderEditor();

      press(element, "?", { shiftKey: true });
      await settle(detectChanges);

      expect(editor.shortcutsOpen()).toBe(true);
      expect(openDialog().textContent).toContain("Ctrl/⌘ + Enter");
    });
  });
  describe("node search", () => {
    const CATALOG = [
      { _id: "upscale", title: "Upscale image" },
      { _id: "echo", title: "Echo" },
      { _id: "speaker", title: "Speaker" },
    ];

    function grid(element: HTMLElement) {
      return element.querySelector(".pane > svg rect");
    }

    function searchField() {
      return document.querySelector<HTMLInputElement>(
        '[data-testid="node-search-field"]',
      );
    }

    function press(key: string, init: KeyboardEventInit = {}) {
      searchField().dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, ...init }),
      );
    }

    function type(text: string) {
      const field = searchField();
      field.value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function activeItem() {
      return document.querySelector(".node-search .item.active")?.textContent;
    }

    /** The canvas point under client coordinates, as the editor places nodes. */
    function canvasPoint(element: HTMLElement, x: number, y: number) {
      const rect = element.querySelector(".pane").getBoundingClientRect();
      return { x: Math.round(x - rect.left), y: Math.round(y - rect.top) };
    }

    function catalogNode(_id: string, inputs: object = {}) {
      return { _id, title: _id, arrange: { x: 0, y: 0 }, inputs, outputs: {} };
    }

    function addedIds(project: Project, prefix: string) {
      return [...project.pipeline.nodes.keys()].filter((k) =>
        k.startsWith(`${prefix}_`),
      );
    }

    it("opens on a double-click on empty canvas and adds the best match there", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, controller, detectChanges } = await renderEditor({
        project,
      });
      const box = grid(element).getBoundingClientRect();
      const [x, y] = [box.left + 300, box.top + 400];

      grid(element).dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true, clientX: x, clientY: y }),
      );
      detectChanges();
      const list = controller.expectOne((r) => r.url === "/api/nodes");
      list.flush(CATALOG);
      // the catalog resource takes the response on the next microtask
      await vi.advanceTimersByTimeAsync(0);
      detectChanges();
      const focused = document.activeElement === searchField();
      type("ech");
      detectChanges();
      press("Enter");
      detectChanges();
      controller.expectOne("/api/nodes/echo").flush(catalogNode("echo"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();

      const [id] = addedIds(project, "echo");
      expect(list.request.params.get("accepts")).toBeNull();
      expect(focused).toBe(true);
      expect(project.pipeline.nodes.get(id).arrange).toEqual(
        expect.objectContaining(canvasPoint(element, x, y)),
      );
      expect(searchField()).toBeNull();
    });

    it("stays closed on a double-click on a node", async () => {
      vi.useFakeTimers();
      const { element, controller, detectChanges } = await renderEditor();

      nodeElement(element, "node_one").dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true }),
      );
      detectChanges();

      expect(searchField()).toBeNull();
      expect(controller.match((r) => r.url === "/api/nodes").length).toBe(0);
    });

    it("moves with the arrows, keeps open with Shift + Enter and closes with Esc", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, controller, detectChanges } = await renderEditor({
        project,
      });

      grid(element).dispatchEvent(
        new MouseEvent("dblclick", {
          bubbles: true,
          clientX: 500,
          clientY: 300,
        }),
      );
      detectChanges();
      controller.expectOne((r) => r.url === "/api/nodes").flush(CATALOG);
      // the catalog resource takes the response on the next microtask
      await vi.advanceTimersByTimeAsync(0);
      detectChanges();
      type("e");
      detectChanges();
      const first = activeItem();
      // the search is OnPush: a key press renders on the next change detection
      press("ArrowDown");
      detectChanges();
      const second = activeItem();
      press("ArrowUp");
      press("ArrowUp");
      detectChanges();
      const wrapped = activeItem();
      press("Enter", { shiftKey: true });
      detectChanges();
      controller.expectOne("/api/nodes/upscale").flush(catalogNode("upscale"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();
      const keptOpen = searchField() !== null;
      press("Escape");
      detectChanges();

      expect(
        [first, second, wrapped].map((t) => t.trim().split(/\s+/)[0]),
      ).toEqual(["Echo", "Speaker", "Upscale"]);
      expect(keptOpen).toBe(true);
      expect(addedIds(project, "upscale").length).toBe(1);
      expect(searchField()).toBeNull();
    });

    it("searches nodes accepting a wire dropped on empty canvas and connects the pick", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, controller, detectChanges } = await renderEditor({
        project,
      });
      const box = grid(element).getBoundingClientRect();
      const [x, y] = [box.left + 200, box.top + 600];

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      mouse(grid(element), "mouseup", { x, y });
      detectChanges();
      const list = controller.expectOne((r) => r.url === "/api/nodes");
      list.flush(CATALOG);
      // the catalog resource takes the response on the next microtask
      await vi.advanceTimersByTimeAsync(0);
      detectChanges();
      const accepts = document.querySelector(
        '[data-testid="node-search-accepts"]',
      ).textContent;
      type("speak");
      detectChanges();
      press("Enter");
      controller.expectOne("/api/nodes/speaker").flush(
        catalogNode("speaker", {
          voice: { title: "Voice", type: "audio" },
          note: { title: "Note", type: "string" },
          words: { title: "Words", type: "string", featured: true },
        }),
      );
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();

      const [id] = addedIds(project, "speaker");
      const point = canvasPoint(element, x, y);
      expect(list.request.params.get("accepts")).toBe("string");
      expect(accepts).toContain("string");
      expect(project.pipeline.nodes.get(id).arrange).toEqual(
        // The connected `words` socket (a widget row) lands on the drop point.
        expect.objectContaining({
          x: point.x,
          y: point.y - inputOffset(project.pipeline.nodes.get(id), "words"),
        }),
      );
      expect(flowsBetween(project, "node_one", id)).toEqual([
        expect.objectContaining({ output: "text", input: "words" }),
      ]);
    });

    it("adds the node unconnected when none of its inputs fits", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, controller, detectChanges } = await renderEditor({
        project,
      });

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      mouse(grid(element), "mouseup", { x: 600, y: 600 });
      detectChanges();
      controller.expectOne((r) => r.url === "/api/nodes").flush(CATALOG);
      // the catalog resource takes the response on the next microtask
      await vi.advanceTimersByTimeAsync(0);
      detectChanges();
      type("echo");
      detectChanges();
      press("Enter");
      controller.expectOne("/api/nodes/echo").flush(catalogNode("echo"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      const [id] = addedIds(project, "echo");
      expect(id).toBeDefined();
      expect(flowsBetween(project, "node_one", id)).toEqual([]);
    });
  });
  describe("copy, paste and duplicate", () => {
    function clipboardEvent(type: "copy" | "paste", text?: string) {
      const data = new DataTransfer();
      if (text !== undefined) {
        data.setData("text/plain", text);
      }
      return new ClipboardEvent(type, {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
    }

    function copied(target: EventTarget) {
      const event = clipboardEvent("copy");
      target.dispatchEvent(event);
      return {
        prevented: event.defaultPrevented,
        text: event.clipboardData.getData("text/plain"),
      };
    }

    function addedFlows(project: Project, before: Set<string>) {
      return [...project.pipeline.flows.entries()].filter(
        ([key]) => !before.has(key),
      );
    }

    it("copies the selected nodes and pastes them with new ids and their flow", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element, manager, detectChanges } = await renderEditor({
        project,
      });
      const flowsBefore = new Set(project.pipeline.flows.keys());
      const nodesBefore = new Set(project.pipeline.nodes.keys());
      editor.toggleSelection("node:node_one");
      editor.toggleSelection("node:node_two");

      const copy = copied(element);
      const paste = clipboardEvent("paste", copy.text);
      element.dispatchEvent(paste);
      detectChanges();

      const pasted = [...project.pipeline.nodes.keys()].filter(
        (id) => !nodesBefore.has(id),
      );
      const [[, flow]] = addedFlows(project, flowsBefore);
      const one = project.pipeline.nodes.get("node_one").arrange;
      expect(copy.prevented).toBe(true);
      expect(copy.text).toContain("piper/canvas-clip");
      expect(paste.defaultPrevented).toBe(true);
      expect(pasted.length).toBe(2);
      expect(pasted.every((id) => /^\w+_[0-9a-f]{10}$/.test(id))).toBe(true);
      expect(pasted).toContain(flow.from);
      expect(pasted).toContain(flow.to);
      expect(
        Math.min(
          ...pasted.map((id) => project.pipeline.nodes.get(id).arrange.x),
        ),
      ).toBe(
        Math.min(one.x, project.pipeline.nodes.get("node_two").arrange.x) + 40,
      );
      expect([...editor.selection()]).toEqual(pasted.map((id) => `node:${id}`));
      expect(manager.status()).toBe("dirty");
    });

    it("leaves copy alone without selected nodes or in a field", async () => {
      vi.useFakeTimers();
      const { editor, element } = await renderEditor();
      const empty = copied(element);
      editor.toggleSelection("node:node_one");
      const field = document.createElement("input");
      element.appendChild(field);

      const inField = copied(field);

      expect([empty, inField]).toEqual([
        { prevented: false, text: "" },
        { prevented: false, text: "" },
      ]);
    });

    it("neither copies nor pastes nodes outside the project editor", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element } = await renderEditor({
        project,
        editable: false,
        runs: false,
      });
      editor.toggleSelection("node:node_one");
      const nodes = project.pipeline.nodes.size;

      const copy = copied(element);
      const paste = clipboardEvent(
        "paste",
        '{"piper/canvas-clip":1,"nodes":[["x",{"_id":"x"}]]}',
      );
      element.dispatchEvent(paste);

      expect(copy).toEqual({ prevented: false, text: "" });
      expect(paste.defaultPrevented).toBe(false);
      expect(project.pipeline.nodes.size).toBe(nodes);
    });

    it("saves a Node pasted as YAML and makes it the first start node", async () => {
      vi.useFakeTimers();
      const project = projectWith({
        ...smallGraphPipeline(),
        start: { nodes: [] },
      });
      const baseline = cloneDeep(toPlain(project.pipeline));
      const yaml = YAML.stringify({
        _id: "pasted",
        title: "Pasted",
        arrange: { x: 0, y: 0 },
        inputs: {},
        outputs: {},
      });
      const item = new ClipboardItem({ "text/plain": "" });
      vi.spyOn(item, "getType").mockResolvedValue({
        text: () => Promise.resolve(yaml),
      } as Blob);
      vi.spyOn(navigator.clipboard, "read").mockResolvedValue([item]);
      const { element, controller } = await renderEditor({ project });

      element.dispatchEvent(clipboardEvent("paste", yaml));
      await vi.advanceTimersByTimeAsync(AUTOSAVE);
      const request = controller.expectOne(
        "/api/projects/project_aaaa/patch/rev_a_1",
      );
      const body = request.request.body as { pipeline: object };
      request.flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      const rebuilt = patch(cloneDeep(baseline), body.pipeline as never) as {
        nodes: Record<string, { title: string }>;
        start: { nodes: string[] };
      };
      const [id] = [...project.pipeline.nodes.keys()].filter((k) =>
        k.startsWith("pasted_"),
      );
      expect(request.request.method).toBe("PATCH");
      expect(rebuilt.nodes[id]).toEqual(
        expect.objectContaining({ title: "Pasted" }),
      );
      expect(rebuilt.start.nodes).toEqual([id]);
      expect(nodeElement(element, id)).toBeTruthy();
      controller.verify();
    });

    it("duplicates the selection with Ctrl + D, 40px off the originals", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });
      const one = project.pipeline.nodes.get("node_one").arrange;
      editor.toggleSelection("node:node_one");

      const event = new KeyboardEvent("keydown", {
        key: "d",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      element.dispatchEvent(event);
      detectChanges();

      const [id] = [...editor.selection()].map((k) => k.slice("node:".length));
      expect(event.defaultPrevented).toBe(true);
      expect(id).not.toBe("node_one");
      expect(project.pipeline.nodes.get(id).arrange).toEqual(
        expect.objectContaining({ x: one.x + 40, y: one.y + 40 }),
      );
    });
  });
  describe("inline widgets", () => {
    function widget(element: HTMLElement, input: string) {
      return nodeElement(element, "node_three").querySelector<HTMLInputElement>(
        `[data-testid="widget-${input}"]`,
      );
    }

    function stepButton(element: HTMLElement, label: string) {
      return nodeElement(element, "node_three").querySelector<HTMLElement>(
        `button[aria-label="${label}"]`,
      );
    }

    function requested(project: Project, input: string) {
      return project.launchRequest.nodes.get("node_three")?.inputs?.get(input);
    }

    it("steps a number widget and writes the value like the drawer", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });

      stepButton(element, "Increase Amount").click();
      detectChanges();
      stepButton(element, "Increase Amount").click();
      detectChanges();
      stepButton(element, "Decrease Amount").click();
      detectChanges();

      expect(requested(project, "amount")).toBe(1);
      expect(widget(element, "amount").value).toBe("1");
      expect(manager.status()).toBe("dirty");
    });

    it("takes typed numbers, clears to the default and ignores junk", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges } = await renderEditor({ project });
      const field = () => widget(element, "amount");
      const type = (text: string) => {
        field().value = text;
        field().dispatchEvent(new Event("change"));
        detectChanges();
      };

      type("42");
      const typed = requested(project, "amount");
      type("forty");
      const kept = [requested(project, "amount"), field().value];
      type("");

      expect(typed).toBe(42);
      expect(kept).toEqual([42, "42"]);
      expect(requested(project, "amount")).toBeUndefined();
    });

    /** node_three with a choice, a switch and a multi-line text added. */
    function widgetProject() {
      const project = connectionProject();
      const node = project.pipeline.nodes.get("node_three");
      const add = (id: string, plain: object) =>
        node.inputs.set(id, toInstance(plain, NodeInput));
      add("mode", {
        order: 7,
        title: "Mode",
        type: "string",
        featured: true,
        enum: ["fast", "best"],
      });
      add("hires", {
        order: 8,
        title: "Hires",
        type: "boolean",
        featured: true,
      });
      add("notes", {
        order: 9,
        title: "Notes",
        type: "string",
        featured: true,
        multiline: true,
        required: true,
      });
      node.build();
      return project;
    }

    it("edits text, choice and switch widgets", async () => {
      vi.useFakeTimers();
      const project = widgetProject();
      const { element, detectChanges } = await renderEditor({ project });
      const words = widget(element, "words");
      const mode = widget(element, "mode") as unknown as HTMLSelectElement;
      const notes = widget(element, "notes") as unknown as HTMLTextAreaElement;

      words.value = "hello";
      words.dispatchEvent(new Event("change"));
      mode.selectedIndex = 2;
      mode.dispatchEvent(new Event("change"));
      notes.value = "line one\nline two";
      notes.dispatchEvent(new Event("change"));
      widget(element, "hires").click();
      detectChanges();

      expect(requested(project, "words")).toBe("hello");
      expect(requested(project, "mode")).toBe("best");
      expect(requested(project, "notes")).toBe("line one\nline two");
      expect(requested(project, "hires")).toBe(true);
      expect(widget(element, "hires").getAttribute("aria-checked")).toBe(
        "true",
      );
    });

    /** `widgetProject` with other options for its choice. */
    function choiceProject(plain: object) {
      const project = widgetProject();
      const node = project.pipeline.nodes.get("node_three");
      Object.assign(node.inputs.get("mode"), plain);
      node.build();
      return project;
    }

    it("shows the labels and groups of a choice and saves only its value", async () => {
      vi.useFakeTimers();
      const project = choiceProject({
        enum: ["raw", "png|PNG", "1:1 <Square>", "4:3|Photo <Wide>"],
      });
      const { element, detectChanges } = await renderEditor({ project });
      const mode = widget(element, "mode") as unknown as HTMLSelectElement;
      const labels = [...mode.options].map(({ text }) => text);
      const groups = [...mode.querySelectorAll("optgroup")].map(
        ({ label }) => label,
      );
      const saved: unknown[] = [];

      for (const index of [1, 2, 3, 4]) {
        mode.selectedIndex = index;
        mode.dispatchEvent(new Event("change"));
        detectChanges();
        saved.push(requested(project, "mode"));
      }

      expect(labels).toEqual(["—", "raw", "PNG", "1:1", "Photo"]);
      expect(groups).toEqual(["Square", "Wide"]);
      expect(saved).toEqual(["raw", "png", "1:1", "4:3"]);
      expect(mode.selectedIndex).toBe(4);
    });

    it("keeps the type of a number choice", async () => {
      vi.useFakeTimers();
      const project = choiceProject({ type: "integer", enum: [5, 10] });
      const { element, detectChanges } = await renderEditor({ project });
      const mode = widget(element, "mode") as unknown as HTMLSelectElement;

      mode.selectedIndex = 2;
      mode.dispatchEvent(new Event("change"));
      detectChanges();

      expect(requested(project, "mode")).toBe(10);
      expect(mode.selectedIndex).toBe(2);
    });

    it("shows a value stored as the whole option as selected", async () => {
      vi.useFakeTimers();
      const project = choiceProject({
        enum: ["raw", "png|PNG"],
        default: "png|PNG",
      });

      const { element } = await renderEditor({ project });

      const mode = widget(element, "mode") as unknown as HTMLSelectElement;
      expect(mode.selectedOptions[0].text).toBe("PNG");
    });

    it("selects no option of an unset choice, an empty one included", async () => {
      vi.useFakeTimers();
      const project = choiceProject({ enum: ["|None", "raw"] });

      const { element } = await renderEditor({ project });

      const mode = widget(element, "mode") as unknown as HTMLSelectElement;
      expect(mode.selectedOptions[0].text).toBe("—");
    });

    it("suggests values with their labels in a freeform choice", async () => {
      vi.useFakeTimers();
      const project = choiceProject({
        enum: ["raw", "png|PNG"],
        default: "png|PNG",
        freeform: true,
      });

      const { element } = await renderEditor({ project });

      const mode = widget(element, "mode");
      const options = [...mode.parentElement.querySelectorAll("option")];
      expect(options.map(({ value, text }) => [value, text])).toEqual([
        ["raw", "raw"],
        ["png", "PNG"],
      ]);
      expect(mode.value).toBe("png");
    });

    it("clears a choice and a text back to their defaults", async () => {
      vi.useFakeTimers();
      const project = widgetProject();
      const { element, detectChanges } = await renderEditor({ project });
      const mode = () =>
        widget(element, "mode") as unknown as HTMLSelectElement;
      mode().selectedIndex = 1;
      mode().dispatchEvent(new Event("change"));
      detectChanges();

      mode().selectedIndex = 0;
      mode().dispatchEvent(new Event("change"));
      widget(element, "words").value = "";
      widget(element, "words").dispatchEvent(new Event("change"));
      detectChanges();

      expect(requested(project, "mode")).toBeUndefined();
      expect(requested(project, "words")).toBeUndefined();
    });

    it("marks a required widget left empty and gives multi-line text three rows", async () => {
      vi.useFakeTimers();
      const project = widgetProject();
      const { element } = await renderEditor({ project });

      const notes = widget(element, "notes").closest("li") as HTMLElement;

      expect(notes.querySelector(".area.missing")).not.toBeNull();
      expect(notes.style.height).toBe("66px");
      expect(widget(element, "words").closest(".missing")).toBeNull();
    });

    it("gives way to a wire: the row names its source", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });
      const before = widget(element, "words");

      connect(
        editor,
        { node: "node_one", output: "text" },
        "node_three",
        "words",
      );
      detectChanges();

      const wired = nodeElement(element, "node_three").querySelector(
        '[data-testid="wired-words"]',
      );
      expect(before).not.toBeNull();
      expect(widget(element, "words")).toBeNull();
      expect(wired?.textContent).toContain("← Generate text");
    });

    it("names a pipeline input as the source and drops the missing mark", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      const node = nodeElement(element, "node_one");
      const wired = node.querySelector('[data-testid="wired-prompt"]');

      expect(wired?.textContent).toContain("← Topic");
      expect(node.querySelector(".missing")).toBeNull();
    });

    it("shows widgets read-only outside the editor", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element } = await renderEditor({
        project,
        editable: false,
        runs: false,
      });

      expect(widget(element, "amount").readOnly).toBe(true);
      expect(stepButton(element, "Increase Amount")).toBeNull();
    });

    it("puts a widget input's wire end on its socket", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });

      connect(
        editor,
        { node: "node_one", output: "text" },
        "node_three",
        "words",
      );
      detectChanges();

      const node = project.pipeline.nodes.get("node_three");
      const wire = Array.from(
        element.querySelectorAll(".pane > svg path:not(.param):not(.pending)"),
      )
        .map((p) => p.getAttribute("d"))
        .find((d) =>
          d.endsWith(
            `${node.arrange.x},${node.arrange.y + inputOffset(node, "words")}`,
          ),
        );
      expect(wire).toBeDefined();
    });
  });
  describe("collapsed nodes", () => {
    function toggle(element: HTMLElement, id: string) {
      return nodeElement(element, id).querySelector<HTMLButtonElement>(
        '[data-testid="node-collapse"]',
      );
    }

    it("keeps the Auto start mark on a collapsed node", async () => {
      vi.useFakeTimers();
      const { element, detectChanges } = await renderEditor();

      toggle(element, "node_one").click();
      detectChanges();

      const mark = nodeElement(element, "node_one").querySelector(
        '[data-testid="node-auto-start"]',
      );
      expect(mark).not.toBeNull();
    });

    it("collapses a node to its title bar and expands it again", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const node = project.pipeline.nodes.get("node_three");

      toggle(element, "node_three").click();
      detectChanges();
      const collapsed = {
        stored: node.arrange.collapsed,
        ports: nodeElement(element, "node_three").querySelector(".ports"),
        count: nodeElement(element, "node_three")
          .querySelector('[data-testid="node-title"]')
          ?.getAttribute("title"),
        label: toggle(element, "node_three").getAttribute("aria-label"),
      };
      toggle(element, "node_three").click();
      detectChanges();

      expect(collapsed).toEqual({
        stored: true,
        ports: null,
        count: "Typed ports · 6 in · 2 out",
        label: "Expand node",
      });
      expect(node.arrange.collapsed).toBeUndefined();
      expect(
        nodeElement(element, "node_three").querySelector(".ports"),
      ).not.toBeNull();
      expect(manager.status()).toBe("dirty");
    });

    it("ends a collapsed node's wires on its title bar", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const node = project.pipeline.nodes.get("node_two");
      node.arrange.collapsed = true;
      const { element } = await renderEditor({ project });

      const { x, y } = node.arrange;
      const ends = Array.from(
        element.querySelectorAll(".pane > svg path:not(.param):not(.pending)"),
      )
        .map((p) => p.getAttribute("d"))
        .filter((d) => d.endsWith(`${x},${y + 14}`));

      expect(ends.length).toBe(1);
    });

    it("joins a wire dropped on a collapsed node to its first free fitting input", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      project.pipeline.nodes.get("node_three").arrange.collapsed = true;
      const { element, detectChanges } = await renderEditor({ project });

      mouse(outputPin(nodeElement(element, "node_one"), "Text"), "mousedown");
      detectChanges();
      mouse(
        nodeElement(element, "node_three").querySelector(
          '[data-testid="collapsed-input"]',
        ),
        "mouseup",
      );
      detectChanges();

      expect(flowsBetween(project, "node_one", "node_three")).toEqual([
        expect.objectContaining({ output: "text", input: "words" }),
      ]);
    });

    it("shows a collapsed node on a read-only canvas without letting it expand", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      project.pipeline.nodes.get("node_three").arrange.collapsed = true;
      const { element } = await renderEditor({ project, editable: false });

      expect(toggle(element, "node_three").disabled).toBe(true);
      expect(toggle(element, "node_two")).toBeNull();
    });
  });
  describe("resizing nodes", () => {
    function corner(element: HTMLElement, id: string) {
      return nodeElement(element, id).querySelector<HTMLElement>(
        '[data-testid="node-resize-corner"]',
      );
    }

    function pointer(target: Element, type: string, clientX: number) {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          button: 0,
          pointerId: 1,
        }),
      );
    }

    it("drags the bottom-right grip to a snapped width alone and saves it on release (#840)", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const node = project.pipeline.nodes.get("node_one");
      const { x, y } = node.arrange;
      const handle = corner(element, "node_one");

      pointer(handle, "pointerdown", 100);
      pointer(handle, "pointermove", 197);
      detectChanges();
      const during = {
        tip: nodeElement(element, "node_one").querySelector(
          '[data-testid="node-resize-tip"]',
        )?.textContent,
        status: manager.status(),
        live: node.arrange.w,
        liveStyle: nodeElement(element, "node_one").style.width,
      };
      pointer(handle, "pointerup", 197);
      detectChanges();

      expect(during).toEqual({
        tip: "320",
        status: null,
        live: 320,
        liveStyle: "320px",
      });
      expect(node.arrange).toMatchObject({ w: 320, x, y });
      expect(nodeElement(element, "node_one").style.width).toBe("320px");
      expect(manager.status()).toBe("dirty");
    });

    it("starts the node's wires at its new right edge", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const node = project.pipeline.nodes.get("node_one");
      node.arrange.w = 400;
      const { element } = await renderEditor({ project });

      const starts = Array.from(
        element.querySelectorAll(".pane > svg path:not(.param):not(.pending)"),
      )
        .map((p) => p.getAttribute("d"))
        .filter((d) => d.startsWith(`M ${node.arrange.x + 400},`));

      expect(starts.length).toBeGreaterThan(0);
    });

    it("keeps a saved width when a DOM resize event bubbles out of the node", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const node = project.pipeline.nodes.get("node_one");
      node.arrange.w = 400;
      const { element, detectChanges } = await renderEditor({ project });

      nodeElement(element, "node_one")
        .querySelector(".head")
        .dispatchEvent(new Event("resize", { bubbles: true }));
      detectChanges();

      expect(node.arrange.w).toBe(400);
    });

    it("goes back to the default width on a double-click", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      const node = project.pipeline.nodes.get("node_one");
      node.arrange.w = 400;
      const { element, detectChanges } = await renderEditor({ project });

      corner(element, "node_one").dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true }),
      );
      detectChanges();

      expect(node.arrange.w).toBeUndefined();
      expect(nodeElement(element, "node_one").style.width).toBe("220px");
    });

    it("shows the width on a read-only canvas without a grip", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      project.pipeline.nodes.get("node_one").arrange.w = 300;
      const { element } = await renderEditor({ project, editable: false });

      expect(corner(element, "node_one")).toBeNull();
      expect(nodeElement(element, "node_one").style.width).toBe("300px");
    });

    it("has no grip on a collapsed node", async () => {
      vi.useFakeTimers();
      const project = connectionProject();
      project.pipeline.nodes.get("node_one").arrange.collapsed = true;

      const { element } = await renderEditor({ project });

      expect(corner(element, "node_one")).toBeNull();
    });
  });
  describe("resizing multi-line widgets (#670)", () => {
    /** node_three with two multi-line texts, `notes` above `draft`. */
    function textProject() {
      const project = connectionProject();
      const node = project.pipeline.nodes.get("node_three");
      for (const [id, order] of [
        ["notes", 7],
        ["draft", 8],
      ] as const) {
        node.inputs.set(
          id,
          toInstance(
            {
              order,
              title: id,
              type: "string",
              featured: true,
              multiline: true,
            },
            NodeInput,
          ),
        );
      }
      node.build();
      return project;
    }

    function grip(element: HTMLElement, input: string) {
      return nodeElement(element, "node_three").querySelector<HTMLElement>(
        `[data-testid="widget-resize-${input}"]`,
      );
    }

    function row(element: HTMLElement, input: string) {
      return nodeElement(element, "node_three")
        .querySelector(`[data-testid="input-port-${input}"]`)
        .closest<HTMLElement>("li.widget");
    }

    function pointer(target: Element, type: string, clientY: number) {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: 0,
          clientY,
          button: 0,
          pointerId: 1,
        }),
      );
    }

    function wireEnd(element: HTMLElement, project: Project, input: string) {
      const node = project.pipeline.nodes.get("node_three");
      const end = `${node.arrange.x},${node.arrange.y + inputOffset(node, input)}`;
      return Array.from(
        element.querySelectorAll(".pane > svg path:not(.param):not(.pending)"),
      ).some((p) => p.getAttribute("d").endsWith(end));
    }

    it("drags a widget taller in whole rows, moving the wires below, and saves on release", async () => {
      vi.useFakeTimers();
      const project = textProject();
      const { editor, element, detectChanges, manager } = await renderEditor({
        project,
      });
      connect(
        editor,
        { node: "node_one", output: "text" },
        "node_three",
        "draft",
      );
      detectChanges();
      const edits = manager.edits();
      const node = project.pipeline.nodes.get("node_three");
      const draftBefore = inputOffset(node, "draft");

      pointer(grip(element, "notes"), "pointerdown", 100);
      pointer(grip(element, "notes"), "pointermove", 146);
      detectChanges();
      const during = {
        rows: node.arrange.rows,
        height: row(element, "notes").style.height,
        tip: nodeElement(element, "node_three").querySelector(
          '[data-testid="widget-resize-tip-notes"]',
        )?.textContent,
        saved: manager.edits() > edits,
        wireFollows: wireEnd(element, project, "draft"),
      };
      pointer(grip(element, "notes"), "pointerup", 146);
      detectChanges();

      expect(during).toEqual({
        rows: { notes: 5 },
        height: "110px",
        tip: "110",
        saved: false,
        wireFollows: true,
      });
      expect(inputOffset(node, "draft") - draftBefore).toBe(2 * 22);
      expect(row(element, "notes").style.height).toBe("110px");
      expect(manager.edits()).toBeGreaterThan(edits);
    });

    it("keeps a widget between 3 and 30 rows", async () => {
      vi.useFakeTimers();
      const project = textProject();
      const { element, detectChanges } = await renderEditor({ project });
      const node = project.pipeline.nodes.get("node_three");

      pointer(grip(element, "notes"), "pointerdown", 100);
      pointer(grip(element, "notes"), "pointermove", 0);
      pointer(grip(element, "notes"), "pointerup", 0);
      detectChanges();
      const shrunk = node.arrange.rows;
      pointer(grip(element, "notes"), "pointerdown", 100);
      pointer(grip(element, "notes"), "pointermove", 2000);
      pointer(grip(element, "notes"), "pointerup", 2000);
      detectChanges();

      expect(shrunk).toBeUndefined();
      expect(node.arrange.rows).toEqual({ notes: 30 });
    });

    it("goes back to three rows on a double-click and drops the stored rows", async () => {
      vi.useFakeTimers();
      const project = textProject();
      const node = project.pipeline.nodes.get("node_three");
      node.arrange.rows = { notes: 6 };
      const { element, detectChanges } = await renderEditor({ project });
      const before = row(element, "notes").style.height;

      grip(element, "notes").dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true }),
      );
      detectChanges();

      expect(before).toBe("132px");
      expect(node.arrange.rows).toBeUndefined();
      expect(row(element, "notes").style.height).toBe("66px");
    });

    it("offers the grip on multi-line texts only, wired or not", async () => {
      vi.useFakeTimers();
      const project = textProject();
      const node = project.pipeline.nodes.get("node_three");
      node.arrange.rows = { draft: 4 };
      const { editor, element, detectChanges } = await renderEditor({
        project,
      });

      connect(
        editor,
        { node: "node_one", output: "text" },
        "node_three",
        "draft",
      );
      detectChanges();

      expect(grip(element, "notes")).not.toBeNull();
      expect(grip(element, "words")).toBeNull();
      expect(grip(element, "amount")).toBeNull();
      expect(
        nodeElement(element, "node_three").querySelector(
          '[data-testid="wired-draft"]',
        ),
      ).not.toBeNull();
      expect(grip(element, "draft")).not.toBeNull();
      expect(row(element, "draft").style.height).toBe("88px");
    });

    it("shows stored rows on a read-only canvas without a grip", async () => {
      vi.useFakeTimers();
      const project = textProject();
      project.pipeline.nodes.get("node_three").arrange.rows = { notes: 6 };
      const { element } = await renderEditor({ project, editable: false });

      expect(grip(element, "notes")).toBeNull();
      expect(row(element, "notes").style.height).toBe("132px");
    });
  });
  describe("resizing inputs and outputs", () => {
    function box(element: HTMLElement, pick: string): HTMLElement {
      return element.querySelector<HTMLElement>(
        `[data-pick="${pick}"] > :first-child`,
      );
    }

    function handle(element: HTMLElement, pick: string): HTMLElement {
      return box(element, pick).querySelector<HTMLElement>(".resize-corner");
    }

    function pointer(target: Element, type: string, clientX: number) {
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          button: 0,
          pointerId: 1,
        }),
      );
    }

    it("drags an output's bottom-right grip to a snapped width, and resets it on a double-click (#844)", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const output = project.pipeline.outputs.get("result");
      output.arrange.w = 200;
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const grip = handle(element, "output:result");

      pointer(grip, "pointerdown", 100);
      pointer(grip, "pointermove", 160);
      detectChanges();
      const during = box(element, "output:result").querySelector(
        '[data-testid="output-resize-tip"]',
      )?.textContent;
      pointer(grip, "pointerup", 160);
      detectChanges();
      const dragged = output.arrange.w;
      grip.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      detectChanges();

      expect(during).toBe("260");
      expect(dragged).toBe(260);
      expect(output.arrange.w).toBeUndefined();
      expect(box(element, "output:result").style.width).toBe("");
      expect(manager.status()).toBe("dirty");
    });

    it("keeps the output's place while its grip is dragged", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const output = project.pipeline.outputs.get("result").arrange;
      const before = [output.x, output.y];
      const { element, detectChanges } = await renderEditor({ project });
      const grip = handle(element, "output:result");

      pointer(grip, "pointerdown", 300);
      pointer(grip, "pointermove", 400);
      pointer(grip, "pointerup", 400);
      detectChanges();

      expect([output.x, output.y]).toEqual(before);
    });

    it("goes back to the size of the content on a double-click", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const input = project.pipeline.inputs.get("topic");
      const output = project.pipeline.outputs.get("result");
      input.arrange.w = 400;
      output.arrange.w = 400;
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });

      for (const pick of ["input:topic", "output:result"]) {
        handle(element, pick).dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true }),
        );
      }
      detectChanges();

      expect([input.arrange.w, output.arrange.w]).toEqual([
        undefined,
        undefined,
      ]);
      expect(box(element, "input:topic").style.width).toBe("");
      expect(box(element, "output:result").style.width).toBe("");
      expect(manager.status()).toBe("dirty");
    });

    it("does not pick the input when its grip is pressed", async () => {
      vi.useFakeTimers();
      const { element, detectChanges } = await renderEditor();
      const grip = handle(element, "input:topic");

      grip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      grip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      detectChanges();

      expect(
        element
          .querySelector('[data-pick="input:topic"]')
          .classList.contains("picked"),
      ).toBe(false);
    });

    it("shows saved widths on a read-only canvas without grips", async () => {
      vi.useFakeTimers();
      const project = projectA();
      project.pipeline.inputs.get("topic").arrange.w = 320;
      project.pipeline.outputs.get("result").arrange.w = 240;
      const { element } = await renderEditor({ project, editable: false });

      expect(handle(element, "input:topic")).toBeNull();
      expect(handle(element, "output:result")).toBeNull();
      expect(box(element, "input:topic").style.width).toBe("320px");
      expect(box(element, "output:result").style.width).toBe("240px");
    });

    describe("a JSON input's corner (#629)", () => {
      function jsonProject() {
        const project = projectA();
        const input = project.pipeline.inputs.get("topic");
        input.type = "json";
        return { project, input };
      }

      function corner(element: HTMLElement): HTMLElement {
        return box(element, "input:topic").querySelector<HTMLElement>(
          ".resize-corner",
        );
      }

      function editor(element: HTMLElement): HTMLElement {
        return box(element, "input:topic").querySelector<HTMLElement>(
          ".editor",
        );
      }

      function pointerAt(
        target: Element,
        type: string,
        clientX: number,
        clientY: number,
      ) {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 0,
            pointerId: 1,
          }),
        );
      }

      it("drags the width and the editor height, and saves both on release", async () => {
        vi.useFakeTimers();
        const { project, input } = jsonProject();
        input.arrange.w = 320;
        input.arrange.h = 200;
        const { element, detectChanges, manager } = await renderEditor({
          project,
        });
        const handle = corner(element);

        pointerAt(handle, "pointerdown", 500, 500);
        pointerAt(handle, "pointermove", 580, 600);
        detectChanges();
        const during = {
          tip: box(element, "input:topic").querySelector(
            '[data-testid="input-resize-tip"]',
          )?.textContent,
          status: manager.status(),
        };
        pointerAt(handle, "pointerup", 580, 600);
        detectChanges();

        expect(during).toEqual({ tip: "400 × 300", status: null });
        expect([input.arrange.w, input.arrange.h]).toEqual([400, 300]);
        expect(box(element, "input:topic").style.width).toBe("400px");
        expect(editor(element).style.height).toBe("300px");
        expect(manager.status()).toBe("dirty");
      });

      it("goes back to the size of the content on a double-click", async () => {
        vi.useFakeTimers();
        const { project, input } = jsonProject();
        input.arrange.w = 400;
        input.arrange.h = 500;
        const { element, detectChanges, manager } = await renderEditor({
          project,
        });

        corner(element).dispatchEvent(
          new MouseEvent("dblclick", { bubbles: true }),
        );
        detectChanges();

        expect([input.arrange.w, input.arrange.h]).toEqual([
          undefined,
          undefined,
        ]);
        expect(editor(element).style.height).toBe("80px");
        expect(manager.status()).toBe("dirty");
      });

      it("keeps the top-left corner in place: the port follows the grip (#839)", async () => {
        vi.useFakeTimers();
        const { project, input } = jsonProject();
        input.arrange.w = 320;
        input.arrange.h = 200;
        const { x, y } = input.arrange;
        const { element, detectChanges } = await renderEditor({ project });
        const handle = corner(element);

        pointerAt(handle, "pointerdown", 500, 500);
        pointerAt(handle, "pointermove", 580, 600);
        const during = [input.arrange.x, input.arrange.y];
        pointerAt(handle, "pointermove", 540, 540);
        pointerAt(handle, "pointerup", 540, 540);
        detectChanges();

        expect(during).toEqual([x + 80, y + 50]);
        expect([input.arrange.x, input.arrange.y]).toEqual([x + 40, y + 20]);
      });

      for (const type of ["string", "integer", "boolean", "image"] as const) {
        it(`sets only the width of a one-line ${type} input (#839)`, async () => {
          vi.useFakeTimers();
          const project = projectA();
          const input = project.pipeline.inputs.get("topic");
          input.type = type;
          input.arrange.w = 320;
          const { x, y } = input.arrange;
          // "Cats" is no image: its preview would fail to load, and log that
          project.launchRequest.inputs.delete("topic");
          const { element, detectChanges } = await renderEditor({ project });
          const handle = corner(element);

          pointerAt(handle, "pointerdown", 500, 500);
          pointerAt(handle, "pointermove", 580, 600);
          detectChanges();
          const tip = box(element, "input:topic").querySelector(
            '[data-testid="input-resize-tip"]',
          )?.textContent;
          pointerAt(handle, "pointerup", 580, 600);
          detectChanges();

          expect(tip).toBe("400");
          expect(input.arrange).toMatchObject({ w: 400, x: x + 80, y });
          expect(input.arrange.h).toBeUndefined();
        });
      }

      it("shows a saved height on a read-only canvas without a corner", async () => {
        vi.useFakeTimers();
        const { project, input } = jsonProject();
        input.arrange.h = 400;
        const { element } = await renderEditor({ project, editable: false });

        expect(corner(element)).toBeNull();
        expect(editor(element).style.height).toBe("400px");
      });
    });
    describe("a multiline or string[] input's corner (#669)", () => {
      function sizedEditor(element: HTMLElement): HTMLElement {
        return box(element, "input:topic").querySelector<HTMLElement>(
          "[data-editor]",
        );
      }

      function corner(element: HTMLElement): HTMLElement {
        return box(element, "input:topic").querySelector<HTMLElement>(
          ".resize-corner",
        );
      }

      function pointerAt(
        target: Element,
        type: string,
        clientX: number,
        clientY: number,
      ) {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button: 0,
            pointerId: 1,
          }),
        );
      }

      it("sets only the width of a multiline input with choices, a one-line field", async () => {
        vi.useFakeTimers();
        const project = projectA();
        const input = project.pipeline.inputs.get("topic");
        Object.assign(input, {
          type: "string",
          multiline: true,
          freeform: true,
          enum: ["cats", "dogs"],
        });
        input.arrange.w = 320;
        const { element, detectChanges } = await renderEditor({ project });
        const handle = corner(element);

        pointerAt(handle, "pointerdown", 500, 500);
        pointerAt(handle, "pointermove", 580, 600);
        pointerAt(handle, "pointerup", 580, 600);
        detectChanges();

        expect([input.arrange.w, input.arrange.h]).toEqual([400, undefined]);
      });

      for (const kind of [
        { type: "string", multiline: true },
        { type: "string[]", multiline: false },
      ] as const) {
        const name = kind.multiline ? "a multiline text" : kind.type;

        it(`drags the width and the height of ${name}, and saves both`, async () => {
          vi.useFakeTimers();
          const project = projectA();
          const input = project.pipeline.inputs.get("topic");
          Object.assign(input, kind);
          input.arrange.w = 320;
          input.arrange.h = 200;
          const { element, detectChanges, manager } = await renderEditor({
            project,
          });
          const handle = corner(element);

          pointerAt(handle, "pointerdown", 500, 500);
          pointerAt(handle, "pointermove", 580, 600);
          pointerAt(handle, "pointerup", 580, 600);
          detectChanges();

          expect([input.arrange.w, input.arrange.h]).toEqual([400, 300]);
          expect(box(element, "input:topic").style.width).toBe("400px");
          expect(sizedEditor(element).style.height).toBe("300px");
          expect(manager.status()).toBe("dirty");
        });

        it(`keeps ${name} at its content height until it is sized`, async () => {
          vi.useFakeTimers();
          const project = projectA();
          Object.assign(project.pipeline.inputs.get("topic"), kind);
          const { element } = await renderEditor({ project });

          expect(sizedEditor(element).style.height).toBe("");
        });

        it(`shows the saved height of ${name} read-only without a corner`, async () => {
          vi.useFakeTimers();
          const project = projectA();
          const input = project.pipeline.inputs.get("topic");
          Object.assign(input, kind);
          input.arrange.h = 400;
          const { element } = await renderEditor({ project, editable: false });

          expect(corner(element)).toBeNull();
          expect(sizedEditor(element).style.height).toBe("400px");
        });
      }
    });
  });
  describe("groups", () => {
    function groupedProject() {
      const project = projectA();
      const one = project.pipeline.nodes.get("node_one").arrange;
      project.pipeline.layout ??= toInstance(
        { left: 0, top: 0, zoom: 1 },
        Layout,
      );
      project.pipeline.layout.groups = new Map([
        [
          "prepare",
          toInstance(
            {
              title: "Prepare",
              color: "blue",
              x: one.x - 20,
              y: one.y - 40,
              w: 300,
              h: 200,
            },
            LayoutGroup,
          ),
        ],
        [
          "empty",
          toInstance(
            { title: "Later", x: -2000, y: -2000, w: 200, h: 120 },
            LayoutGroup,
          ),
        ],
      ]);
      return project;
    }

    it("draws each group as a frame with its title, colour and node count", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor({ project: groupedProject() });

      const prepare = element.querySelector<HTMLElement>(
        '[data-testid="group-prepare"]',
      );
      const later = element.querySelector<HTMLElement>(
        '[data-testid="group-empty"]',
      );

      expect(prepare.querySelector(".group-title").textContent).toBe("Prepare");
      expect(prepare.dataset["color"]).toBe("blue");
      expect(prepare.querySelector(".group-count").textContent).toBe("1 node");
      expect(prepare.style.width).toBe("300px");
      expect(later.dataset["color"]).toBe("gray");
      expect(later.querySelector(".group-count").textContent).toBe("0 nodes");
    });

    function drag(
      target: Element,
      from: { x: number; y: number },
      to: { x: number; y: number },
    ) {
      const fire = (type: string, at: { x: number; y: number }) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: at.x,
            clientY: at.y,
            button: 0,
            pointerId: 1,
          }),
        );
      fire("pointerdown", from);
      fire("pointermove", to);
      fire("pointerup", to);
    }

    it("groups the selected nodes with Ctrl + G around their boxes", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { editor, element, detectChanges, manager } = await renderEditor({
        project,
      });
      editor.toggleSelection("node:node_one");
      editor.toggleSelection("node:node_two");
      detectChanges();
      const button = element.querySelector('[data-testid="group-selection"]');

      element.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "g",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      detectChanges();

      const [group] = [...project.pipeline.layout.groups.values()];
      const one = project.pipeline.nodes.get("node_one").arrange;
      expect(button).not.toBeNull();
      expect(group.title).toBe("Group");
      expect([group.x, group.y]).toEqual([
        Math.max(0, one.x - 24),
        Math.max(0, one.y - 52),
      ]);
      expect(groupMembers(project.pipeline, group).sort()).toEqual([
        "node_one",
        "node_two",
      ]);
      expect(element.querySelectorAll(".pane > .group").length).toBe(1);
      expect(manager.status()).toBe("dirty");
    });

    it("offers Group only while nodes are selected", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      expect(
        element.querySelector('[data-testid="group-selection"]'),
      ).toBeNull();
    });

    it("moves a group and the nodes it holds by its bar", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const group = project.pipeline.layout.groups.get("prepare");
      const one = { ...project.pipeline.nodes.get("node_one").arrange };
      const two = { ...project.pipeline.nodes.get("node_two").arrange };
      const frame = { x: group.x, y: group.y };

      drag(
        element.querySelector('[data-testid="group-bar-prepare"]'),
        { x: 10, y: 10 },
        { x: 60, y: 40 },
      );
      detectChanges();

      expect([group.x, group.y]).toEqual([frame.x + 50, frame.y + 30]);
      expect(project.pipeline.nodes.get("node_one").arrange).toEqual(
        expect.objectContaining({ x: one.x + 50, y: one.y + 30 }),
      );
      expect(project.pipeline.nodes.get("node_two").arrange).toEqual(
        expect.objectContaining({ x: two.x, y: two.y }),
      );
      expect(manager.status()).toBe("dirty");
    });

    it("resizes a group by its corner, no smaller than 120 × 80", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({ project });
      const group = project.pipeline.layout.groups.get("prepare");
      const corner = () =>
        element.querySelector('[data-testid="group-resize-prepare"]');

      drag(corner(), { x: 0, y: 0 }, { x: 40, y: 20 });
      detectChanges();
      const grown = [group.w, group.h];
      drag(corner(), { x: 0, y: 0 }, { x: -1000, y: -1000 });
      detectChanges();

      expect(grown).toEqual([340, 220]);
      expect([group.w, group.h]).toEqual([120, 80]);
    });

    it("shows groups on a read-only canvas without moving or resizing them", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({
        project,
        editable: false,
      });
      const group = project.pipeline.layout.groups.get("prepare");
      const x = group.x;

      drag(
        element.querySelector('[data-testid="group-bar-prepare"]'),
        { x: 0, y: 0 },
        { x: 80, y: 0 },
      );
      detectChanges();

      expect(group.x).toBe(x);
      expect(
        element.querySelector('[data-testid="group-resize-prepare"]'),
      ).toBeNull();
    });

    async function chooseFromGroupMenu(
      element: HTMLElement,
      detectChanges: () => void,
      label: string,
    ) {
      element
        .querySelector<HTMLElement>('[data-testid="group-menu-prepare"]')
        .click();
      detectChanges();
      Array.from(
        document.querySelectorAll<HTMLElement>("tui-data-list [tuiOption]"),
      )
        .find((o) => o.textContent.trim() === label)
        .click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();
    }

    it("tints a group from its colour dot", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      // A closed palette stays in the DOM while it leaves: take the newest.
      const swatch = (color: string) =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            `[data-testid="group-color-${color}"]`,
          ),
        ).at(-1);

      element
        .querySelector<HTMLElement>('[data-testid="group-dot-prepare"]')
        .click();
      detectChanges();
      swatch("green").click();
      detectChanges();
      const green = project.pipeline.layout.groups.get("prepare").color;
      element
        .querySelector<HTMLElement>('[data-testid="group-dot-prepare"]')
        .click();
      detectChanges();
      swatch("gray").click();
      detectChanges();

      expect(green).toBe("green");
      expect(
        project.pipeline.layout.groups.get("prepare").color,
      ).toBeUndefined();
      expect(manager.status()).toBe("dirty");
    });

    it("renames a group from its title; Esc and a blank title keep it", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({ project });
      const group = project.pipeline.layout.groups.get("prepare");
      const field = () =>
        element.querySelector<HTMLInputElement>(
          '[data-testid="group-title-field-prepare"]',
        );
      const rename = () => {
        element
          .querySelector('[data-testid="group-title-prepare"]')
          .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        detectChanges();
      };
      const key = (k: string) =>
        field().dispatchEvent(
          new KeyboardEvent("keydown", { key: k, bubbles: true }),
        );

      rename();
      field().value = "Ignored";
      key("Escape");
      detectChanges();
      const afterEsc = group.title;
      rename();
      field().value = "   ";
      key("Enter");
      detectChanges();
      const afterBlank = group.title;
      rename();
      field().value = "Inputs";
      key("Enter");
      detectChanges();

      expect([afterEsc, afterBlank]).toEqual(["Prepare", "Prepare"]);
      expect(group.title).toBe("Inputs");
      expect(field()).toBeNull();
    });

    it("opens a new group's title for naming", async () => {
      vi.useFakeTimers();
      const { editor, element, detectChanges } = await renderEditor();
      editor.toggleSelection("node:node_one");
      detectChanges();

      editor.groupSelection();
      detectChanges();

      const field =
        element.querySelector<HTMLInputElement>(".group-title-field");
      expect(field?.value).toBe("Group");
      expect(document.activeElement).toBe(field);
    });

    it("fits a group to the nodes it holds", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({ project });
      const group = project.pipeline.layout.groups.get("prepare");
      const one = project.pipeline.nodes.get("node_one").arrange;

      await chooseFromGroupMenu(element, detectChanges, "Fit to nodes");

      expect([group.x, group.y]).toEqual([
        Math.max(0, one.x - 24),
        Math.max(0, one.y - 52),
      ]);
      expect(group.w).toBe(
        nodeElement(element, "node_one").offsetWidth +
          48 -
          Math.max(0, 24 - one.x),
      );
      expect({ x: group.x, y: group.y, w: group.w, h: group.h }).toEqual(
        frameAround([nodeBox(project.pipeline.nodes.get("node_one"))]),
      );
    });

    it("ungroups and keeps the nodes", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({ project });
      const nodes = project.pipeline.nodes.size;

      await chooseFromGroupMenu(element, detectChanges, "Ungroup");

      expect(project.pipeline.layout.groups.has("prepare")).toBe(false);
      expect(project.pipeline.nodes.size).toBe(nodes);
      expect(element.querySelector('[data-testid="group-prepare"]')).toBeNull();
    });

    it("deletes a group with its nodes after one confirmation", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({ project });

      await chooseFromGroupMenu(element, detectChanges, "Delete with nodes");
      const message = openDialog().textContent;
      Array.from(openDialog().querySelectorAll("button"))
        .find((b) => b.textContent.trim() === "Delete")
        .click();
      detectChanges();
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();

      expect(message).toContain("Delete group «Prepare» and its 1 nodes?");
      expect(project.pipeline.layout.groups.has("prepare")).toBe(false);
      expect(project.pipeline.nodes.has("node_one")).toBe(false);
      expect(project.pipeline.nodes.has("node_two")).toBe(true);
    });

    it("gives groups on a read-only canvas no colour, rename or menu", async () => {
      vi.useFakeTimers();
      const project = groupedProject();
      const { element, detectChanges } = await renderEditor({
        project,
        editable: false,
      });

      element
        .querySelector('[data-testid="group-title-prepare"]')
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      detectChanges();

      expect(
        element.querySelector('[data-testid="group-dot-prepare"]'),
      ).toBeNull();
      expect(
        element.querySelector('[data-testid="group-menu-prepare"]'),
      ).toBeNull();
      expect(
        element.querySelector('[data-testid="group-title-field-prepare"]'),
      ).toBeNull();
    });

    it("draws no frames for a pipeline without groups", async () => {
      vi.useFakeTimers();
      const { element } = await renderEditor();

      expect(element.querySelectorAll(".pane > .group").length).toBe(0);
    });
  });
  describe("minimap", () => {
    afterEach(() => localStorage.removeItem("canvas_minimap"));

    it("shows the minimap until it is turned off, and remembers that", async () => {
      vi.useFakeTimers();
      const { element, detectChanges } = await renderEditor();
      await vi.advanceTimersByTimeAsync(0);
      detectChanges();
      const shown = !!element.querySelector("app-canvas-minimap");

      element
        .querySelector<HTMLElement>('[data-testid="minimap-toggle"]')
        .click();
      detectChanges();

      expect(shown).toBe(true);
      expect(element.querySelector("app-canvas-minimap")).toBeNull();
      expect(localStorage.getItem("canvas_minimap")).toBe("false");
    });
  });
  describe("node colour", () => {
    // A closed palette stays in the DOM while it leaves: take the newest.
    const swatch = (color: string) =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          `[data-testid="node-color-${color}"]`,
        ),
      ).at(-1);

    it("tints a node from its colour dot and takes the tint off with gray", async () => {
      vi.useFakeTimers();
      const project = projectA();
      const { element, detectChanges, manager } = await renderEditor({
        project,
      });
      const node = project.pipeline.nodes.get("node_one");
      const dot = () =>
        element.querySelector<HTMLElement>('[data-testid="node-dot-node_one"]');

      dot().click();
      detectChanges();
      swatch("green").click();
      detectChanges();
      const tinted = {
        stored: node.arrange.color,
        shown: nodeElement(element, "node_one").getAttribute("data-color"),
        dot: dot().dataset["color"],
      };
      dot().click();
      detectChanges();
      swatch("gray").click();
      detectChanges();

      expect(tinted).toEqual({ stored: "green", shown: "green", dot: "green" });
      expect(node.arrange.color).toBeUndefined();
      expect(nodeElement(element, "node_one").hasAttribute("data-color")).toBe(
        false,
      );
      expect(manager.status()).toBe("dirty");
    });

    it("shows the tint on a read-only canvas without the dot", async () => {
      vi.useFakeTimers();
      const project = projectA();
      project.pipeline.nodes.get("node_one").arrange.color = "amber";
      const { element } = await renderEditor({ project, editable: false });

      expect(nodeElement(element, "node_one").getAttribute("data-color")).toBe(
        "amber",
      );
      expect(
        element.querySelector('[data-testid="node-dot-node_one"]'),
      ).toBeNull();
    });
  });
});
