import { AsyncPipe } from "@angular/common";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { ChangeDetectionStrategy, Component, Type } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BehaviorSubject, Subject } from "rxjs";
import { Pipeline } from "src/models/pipeline";
import { DeclaredVariablesPipe } from "src/pipes/declared-variables";
import { InputFlowsPipe, InputOffsetPipe, NodePipe } from "src/pipes/node";
import { PipelineNodeUpdatesPipe } from "src/pipes/pipeline-node-updates";
import { TickerPipe } from "src/pipes/ticker.pipe";
import { ProjectManager } from "src/services/project.manager";
import { smallGraph } from "../../fixtures/models";
import { provideTestConfig, seedAuthorization } from "../../helpers/config";
import { userPlain } from "../../fixtures/plain";
import { provideSocketDouble, SocketDouble } from "../../helpers/socket";

/**
 * Pipes that subscribe on first transform must release their subscriptions
 * when the view hosting them is destroyed. The standalone hosts import the
 * pipes, like the app's components do.
 */
function projectManagerDouble() {
  return {
    updates: new Subject<object | null>(),
    statusChanges: new BehaviorSubject<string | null>(null),
  };
}

@Component({
  selector: "app-ticker-host",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "{{ source | ticker: 50 | async }}",
  imports: [AsyncPipe, TickerPipe],
})
class TickerHostComponent {
  source = new BehaviorSubject("first");
}

@Component({
  selector: "app-project-pipes-host",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    {{ (pipeline | node: "node_one" | async)?.title }}
    {{ pipeline.nodes.get("node_one") | inputOffset: "prompt" | async }}
    {{ (pipeline | inputFlows: "node_two" : "text" | async)?.length }}
    {{ (pipeline | declaredVariables | async)?.size }}
  `,
  imports: [
    AsyncPipe,
    NodePipe,
    InputOffsetPipe,
    InputFlowsPipe,
    DeclaredVariablesPipe,
  ],
})
class ProjectPipesHostComponent {
  pipeline: Pipeline = smallGraph();
}

@Component({
  selector: "app-node-updates-host",
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "{{ (project | pipelineNodeUpdates | async) === null }}",
  imports: [AsyncPipe, PipelineNodeUpdatesPipe],
})
class NodeUpdatesHostComponent {
  project = "project_a";
}

describe("pipe teardown", () => {
  let manager: ReturnType<typeof projectManagerDouble>;
  let socket: SocketDouble;
  let http: HttpTestingController;

  beforeEach(() => {
    manager = projectManagerDouble();
    socket = new SocketDouble();
    // The socket connects only while signed in.
    seedAuthorization(userPlain("owner"));
    TestBed.configureTestingModule({
      imports: [
        TickerHostComponent,
        ProjectPipesHostComponent,
        NodeUpdatesHostComponent,
      ],
      providers: [
        provideTestConfig(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideSocketDouble(socket),
        { provide: ProjectManager, useValue: manager },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function render<T>(host: Type<T>) {
    const fixture = TestBed.createComponent(host);
    fixture.detectChanges();
    return fixture;
  }

  it("stops the ticker and its source subscription with the host view", () => {
    vi.useFakeTimers();
    const fixture = render(TickerHostComponent);
    const source = fixture.componentInstance.source;
    const observedWhileRendered = source.observed;

    fixture.destroy();

    expect(observedWhileRendered).toBe(true);
    expect(source.observed).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases project manager updates with the host view", () => {
    const fixture = render(ProjectPipesHostComponent);
    const observedWhileRendered = manager.updates.observed;

    fixture.destroy();

    expect(observedWhileRendered).toBe(true);
    expect(manager.updates.observed).toBe(false);
  });

  it("releases project save status with the host view", () => {
    const fixture = render(NodeUpdatesHostComponent);
    http.expectOne("/api/projects/project_a/check-node-updates").flush(null);
    const observedWhileRendered = manager.statusChanges.observed;

    fixture.destroy();

    expect(observedWhileRendered).toBe(true);
    expect(manager.statusChanges.observed).toBe(false);
  });
});
