import { RouterTestingHarness } from "@angular/router/testing";
import { NodeExecution } from "src/enums/node-execution";
import { Node } from "src/models/node";
import { NodeInLaunchComponent } from "src/app/node-in-launch/node-in-launch.component";
import { launch, projectA } from "../fixtures/models";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";
import { activeTab, tabLabels } from "../helpers/taiga";

const SECTIONS = ["inputs", "outputs", "state", "logs", "jobs"];

async function setup(change: (node: Node) => void = () => {}) {
  seedAuthorization(userPlain("owner"));
  const node = projectA().pipeline.nodes.get("node_one");
  change(node);
  configureAppTestingModule([
    {
      path: "node",
      component: NodeInLaunchComponent,
      resolve: {
        launch: () => launch(),
        node: () => ({ id: "node_one", node }),
      },
      children: SECTIONS.map((path) => ({
        path,
        component: OutletStubComponent,
      })),
    },
  ]);
  const harness = await RouterTestingHarness.create();
  return async (url: string) => {
    await harness.navigateByUrl(url);
    harness.detectChanges();
    return harness.fixture.nativeElement.querySelector(
      "app-node-in-launch nav.tabs",
    );
  };
}

describe("NodeInLaunchComponent", () => {
  it("lists the launch sections of the node", async () => {
    const open = await setup();

    const header = await open("/node/inputs");

    expect(tabLabels(header)).toEqual([
      "Inputs",
      "Outputs",
      "State",
      "Logs",
      "Jobs",
    ]);
    expect(activeTab(header)).toBe("Inputs");
  });

  it("shows the title of the node it opens", async () => {
    const open = await setup();

    const header = await open("/node/inputs");

    expect(
      header.closest("app-node-in-launch").querySelector("h2").textContent,
    ).toContain("Generate text");
  });

  it("marks the section the route opens", async () => {
    const open = await setup();

    const header = await open("/node/logs");

    expect(activeTab(header)).toBe("Logs");
  });

  it.each(["rapid", "regular", "deferred", "protracted"] as const)(
    "names the node's %s execution mode next to its title",
    async (mode) => {
      const open = await setup(
        (node) => (node.execution = mode as NodeExecution),
      );

      const header = await open("/node/inputs");

      const tag = header
        .closest("app-node-in-launch")
        .querySelector('[data-testid="node-execution"]');
      expect(tag.getAttribute("data-exec")).toBe(mode);
      expect(tag.textContent.trim().toLowerCase()).toBe(mode);
      expect(tag.querySelector(".exec-dot").classList).toContain(
        `exec-${mode}`,
      );
      expect(tag.getAttribute("title")).toMatch(/must finish within/);
    },
  );

  it("names rapid for a Deploy node, whatever its execution says", async () => {
    const open = await setup((node) => {
      node.execution = NodeExecution.protracted;
      node.source = "deploy";
    });

    const header = await open("/node/inputs");

    const tag = header
      .closest("app-node-in-launch")
      .querySelector('[data-testid="node-execution"]');
    expect(tag.getAttribute("data-exec")).toBe("rapid");
    expect(tag.getAttribute("title")).toMatch(
      /A Deploy node always runs as rapid\.$/,
    );
  });
});
