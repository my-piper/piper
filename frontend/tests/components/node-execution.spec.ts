import { projectWith } from "../fixtures/models";
import { Plain, smallGraphPipeline } from "../fixtures/plain";
import { nodeElement, renderEditor } from "../helpers/editor";

const SOCKETS_URL = "/api/deploys/owner/summarizer/sockets";

/** smallGraph with node_one in `one` mode and node_two in `two`. */
function projectRunning(one: string | undefined, two: string | undefined) {
  const pipeline = smallGraphPipeline() as { nodes: Record<string, Plain> };
  pipeline.nodes["node_one"]["execution"] = one;
  pipeline.nodes["node_two"]["execution"] = two;
  return projectWith(pipeline);
}

/** smallGraph with node_two running a Deploy, its execution left protracted. */
function deployProject() {
  const pipeline = smallGraphPipeline() as { nodes: Record<string, Plain> };
  const { script: _script, ...node } = pipeline.nodes["node_two"];
  pipeline.nodes["node_two"] = {
    ...node,
    execution: "protracted",
    source: "deploy",
    deploy: { prefix: "owner", slug: "summarizer" },
  };
  return projectWith(pipeline);
}

function badgeOf(element: HTMLElement, id: string) {
  return nodeElement(element, id).querySelector(
    '[data-testid="node-execution"]',
  );
}

describe("execution badge on a canvas node", () => {
  it.each([
    ["rapid", "zap.svg", "Rapid: Quick, lightweight work"],
    ["deferred", "hourglass.svg", "Deferred: Slower work"],
    ["protracted", "timer.svg", "Protracted: Long-running work"],
  ])("marks a %s node with its icon and hint", async (mode, icon, hint) => {
    vi.useFakeTimers();
    const { element, controller } = await renderEditor({
      project: projectRunning(mode, "regular"),
    });

    const badge = badgeOf(element, "node_one");

    expect(badge.getAttribute("data-exec")).toBe(mode);
    expect(badge.getAttribute("style")).toContain(`/${icon}`);
    expect(badge.getAttribute("title")).toContain(hint);
    expect(badge.getAttribute("aria-label")).toBe(badge.getAttribute("title"));
    controller.verify();
  });

  it("leaves a regular node, or one with no execution, unmarked", async () => {
    vi.useFakeTimers();
    const { element, controller } = await renderEditor({
      project: projectRunning("regular", undefined),
    });

    expect(badgeOf(element, "node_one")).toBeNull();
    expect(badgeOf(element, "node_two")).toBeNull();
    controller.verify();
  });

  it("keeps the badge on a collapsed node", async () => {
    vi.useFakeTimers();
    const project = projectRunning("deferred", "regular");
    project.pipeline.nodes.get("node_one").arrange.collapsed = true;
    const { element, controller } = await renderEditor({ project });

    const badge = badgeOf(element, "node_one");

    expect(badge.getAttribute("data-exec")).toBe("deferred");
    controller.verify();
  });

  it("marks a Deploy node rapid, the mode it runs with", async () => {
    vi.useFakeTimers();
    const { controller, element, detectChanges } = await renderEditor({
      project: deployProject(),
    });

    controller.expectOne(SOCKETS_URL).flush({
      prefix: "owner",
      slug: "summarizer",
      title: "Summarizer",
      inputs: {},
      outputs: {},
    });
    detectChanges();

    const badge = badgeOf(element, "node_two");
    expect(badge.getAttribute("data-exec")).toBe("rapid");
    expect(badge.getAttribute("title")).toMatch(
      /^Rapid: .* A Deploy node always runs as rapid\.$/,
    );
    expect(nodeElement(element, "node_two").getAttribute("data-exec")).toBe(
      "rapid",
    );
    controller.verify();
  });
});
