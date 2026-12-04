import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  fakeAsync,
  flushMicrotasks,
  TestBed,
  tick,
} from "@angular/core/testing";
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
import { finish } from "../helpers/editor";
import {
  AUTOSAVE_DELAY,
  expectPatch,
  UI_DELAY,
} from "../helpers/project-manager";
import { ProjectManager } from "src/services/project.manager";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/** The API a Node app gets from `window.Piper.create()`. */
type PiperApi = {
  inputs: NodeInputs;
  save: (inputs: NodeInputs) => void;
};

type PiperWindow = Window & { Piper?: { create: () => PiperApi } };

/**
 * Renders NodeAppComponent for node_one of project A, whose launch request
 * stores `temperature: 0` over the default 0.5, with an inline app without
 * scripts. Call inside `fakeAsync`.
 */
function setup(project: Project = projectA()) {
  const node = project.pipeline.nodes.get("node_one");
  node.app = "<div>App</div>";
  TestBed.configureTestingModule({
    declarations: [NodeAppComponent],
    providers: [
      provideTestConfig(),
      provideRouter([]),
      provideHttpClient(withXhr()),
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
  fixture.detectChanges();
  flushMicrotasks();

  const piper = (window as PiperWindow).Piper.create();
  return { project, controller, piper };
}

describe("NodeAppComponent", () => {
  useZonelessChangeDetection();

  afterEach(() => {
    delete (window as PiperWindow).Piper;
  });

  it("passes a stored zero to the app instead of the default", fakeAsync(() => {
    const { piper } = setup();

    const { temperature } = piper.inputs;

    expect(temperature).toBe(0);
    finish();
  }));

  it("removes the override when the app resets an input to its default", fakeAsync(() => {
    const { project, controller, piper } = setup();
    const baseline = cloneDeep(toPlain(project.launchRequest));

    piper.save({ temperature: 0.5 });
    tick(AUTOSAVE_DELAY);
    const request = expectPatch(controller, "project_aaaa", "rev_a_1");
    const body = request.request.body as { launchRequest: object };
    request.flush(patchResponsePlain("rev_a_2"));
    tick(UI_DELAY);

    const saved = patch(baseline, body.launchRequest as never) as {
      nodes: Record<string, unknown>;
    };
    expect(saved.nodes["node_one"]).toBeUndefined();
    expect(saved.nodes["node_two"]).toEqual(baseline["nodes"]["node_two"]);
    controller.verify();
    finish();
  }));
});
