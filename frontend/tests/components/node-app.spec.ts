import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { cloneDeep } from "lodash";
import { patch } from "jsondiffpatch/with-text-diffs";
import { of } from "rxjs";
import { NodeAppComponent } from "src/app/node-app/node-app.component";
import { Project } from "src/models/project";
import { NodeInputs } from "src/types/node";
import { toPlain } from "src/utils/models";
import { projectA } from "../fixtures/models";
import { patchResponsePlain } from "../fixtures/plain";
import { provideTestConfig } from "../helpers/config";
import {
  AUTOSAVE_DELAY,
  expectPatch,
  UI_DELAY,
} from "../helpers/project-manager";
import { ProjectManager } from "src/services/project.manager";
import { bindRouteData } from "../helpers/component";

/** The API a Node app gets from `window.Piper.create()`. */
type PiperApi = {
  inputs: NodeInputs;
  save: (inputs: NodeInputs) => void;
};

type PiperWindow = Window & { Piper?: { create: () => PiperApi } };

/**
 * Renders NodeAppComponent for node_one of project A, whose launch request
 * stores `temperature: 0` over the default 0.5, with an inline app without
 * scripts. Call on a fake clock (`vi.useFakeTimers()`).
 */
async function setup(project: Project = projectA()) {
  const node = project.pipeline.nodes.get("node_one");
  node.app = "<div>App</div>";
  TestBed.configureTestingModule({
    imports: [NodeAppComponent],
    providers: [
      provideTestConfig(),
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: ActivatedRoute,
        useValue: { data: of({ project, node: { id: "node_one", node } }) },
      },
    ],
  });
  const manager = TestBed.inject(ProjectManager);
  manager.project = project;
  const controller = TestBed.inject(HttpTestingController);

  const fixture = TestBed.createComponent(NodeAppComponent);

  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  await vi.advanceTimersByTimeAsync(0);

  const piper = (window as PiperWindow).Piper.create();
  return { project, controller, piper };
}

describe("NodeAppComponent", () => {
  afterEach(() => {
    delete (window as PiperWindow).Piper;
  });

  it("passes a stored zero to the app instead of the default", async () => {
    vi.useFakeTimers();
    const { piper } = await setup();

    const { temperature } = piper.inputs;

    expect(temperature).toBe(0);
  });

  it("removes the override when the app resets an input to its default", async () => {
    vi.useFakeTimers();
    const { project, controller, piper } = await setup();
    const baseline = cloneDeep(toPlain(project.launchRequest));

    piper.save({ temperature: 0.5 });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    const request = expectPatch(controller, "project_aaaa", "rev_a_1");
    const body = request.request.body as { launchRequest: object };
    request.flush(patchResponsePlain("rev_a_2"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    const saved = patch(baseline, body.launchRequest as never) as {
      nodes: Record<string, unknown>;
    };
    expect(saved.nodes["node_one"]).toBeUndefined();
    expect(saved.nodes["node_two"]).toEqual(baseline["nodes"]["node_two"]);
    controller.verify();
  });
});
