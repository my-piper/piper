import { HttpTestingController } from "@angular/common/http/testing";
import { Type } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { BehaviorSubject } from "rxjs";
import { LaunchOutputsComponent } from "src/app/launch-outputs/launch-outputs.component";
import { LaunchOutputsPageComponent } from "src/app/launch-outputs-page/launch-outputs-page.component";
import { NodeJobsComponent } from "src/app/node-jobs/node-jobs.component";
import { NodeInputsComponent } from "src/app/node-inputs/node-inputs.component";
import { NodeOutputsComponent } from "src/app/node-outputs/node-outputs.component";
import { NodeStateComponent } from "src/app/node-state/node-state.component";
import { Launch } from "src/models/launch";
import { toInstance } from "src/utils/models";
import {
  launchWithOutputsPlain,
  nodeStatusPlain,
  PIXEL,
} from "../fixtures/launch-results";
import { launch } from "../fixtures/models";
import {
  LAUNCH_ID,
  PROJECT_A_ID,
  USER_IDS,
  userPlain,
} from "../fixtures/plain";
import { configureAppTestingModule } from "../helpers/editor";
import {
  FakeLaunchEvents,
  provideFakeLaunchFeeds,
} from "../helpers/launch-events";
import { seedAuthorization } from "../helpers/config";
import { bindRouteData } from "../helpers/component";

/**
 * Node result reads: GET /api/launches/:launch/:node/{inputs,outputs,status}
 * and /api/launches/:launch/nodes/:node/{state,jobs}
 * (backend/api/launches/nodes/*). Node events come from the Launch feed, on a
 * fake event source; the socket side is in unit/services/launch-events.spec.ts.
 */
const UI_DELAY = 250;

/** What an archived Node route serves for a value over 1 MB (ADR 0025). */
const TOO_LARGE = { truncated: true, size: 1_468_006 };

function notice(element: HTMLElement): string | undefined {
  return element
    .querySelector('[data-testid="truncated-value"]')
    ?.textContent.trim();
}

describe("LaunchOutputsComponent", () => {
  let fixture: ComponentFixture<LaunchOutputsComponent>;
  let element: HTMLElement;

  function render(plain: object, mode: "card" | "full" = "full") {
    configureAppTestingModule();
    fixture = TestBed.createComponent(LaunchOutputsComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    fixture.componentRef.setInput("mode", mode);
    fixture.componentRef.setInput("launch", toInstance(plain, Launch));
    fixture.detectChanges();
    element = fixture.nativeElement;
  }

  function show(index: number) {
    (element.querySelectorAll("footer button")[index] as HTMLElement).click();
    fixture.detectChanges();
  }

  function result(): HTMLElement {
    return element.querySelector(".results");
  }

  it("renders nothing for a launch without outputs", async () => {
    vi.useFakeTimers();
    render({ ...launchWithOutputsPlain(), outputs: {} });

    expect(element.querySelector("footer").children.length).toBe(0);
    expect(result()).toBeNull();
    expect(fixture.componentInstance.selected()).toBeUndefined();
  });

  it("activates the first output and switches between artefact types", async () => {
    vi.useFakeTimers();
    render(launchWithOutputsPlain());

    const text = result().textContent.trim();
    show(1);
    const json = JSON.parse(result().querySelector("pre").textContent);
    show(2);
    const flag = result().textContent.trim();
    show(3);
    const score = result().textContent.trim();

    expect(text).toBe("Hello");
    expect(json).toEqual({ answer: 42 });
    expect(flag).toBe("false");
    expect(score).toBe("0.25");
    expect(element.querySelector("label").textContent).toBe("Score");
  });

  it("names the strip's buttons and marks the shown one pressed", async () => {
    vi.useFakeTimers();
    render(launchWithOutputsPlain());

    show(6);

    const buttons = [...element.querySelectorAll("footer button")];
    const names = buttons.map((b) => b.getAttribute("aria-label"));
    const pressed = buttons.map((b) => b.getAttribute("aria-pressed"));
    expect(names.slice(0, 2)).toEqual(["Text", "Json"]);
    expect(names.slice(5, 7)).toEqual(["Images 1", "Images 2"]);
    expect(pressed.filter((p) => p === "true").length).toBe(1);
    expect(pressed[6]).toBe("true");
  });

  it("shows the original image URL in full mode", async () => {
    vi.useFakeTimers();
    render(launchWithOutputsPlain());

    show(4);

    expect(result().querySelector("img").getAttribute("src")).toBe(PIXEL);
  });

  it("selects an element of an image array by index", async () => {
    vi.useFakeTimers();
    render(launchWithOutputsPlain());

    show(6);

    expect(fixture.componentInstance.selected()).toEqual({
      id: "f_images",
      index: 1,
    });
    const images = result().querySelectorAll("img");
    expect(images.length).toBe(1);
    expect(images[0].getAttribute("src")).toBe(`${PIXEL}#1`);
  });

  describe("a video output", () => {
    /** A launch whose first output is text and second a video without poster. */
    function launchWithVideo() {
      return {
        ...launchWithOutputsPlain(),
        outputs: {
          a_text: {
            _id: "a_text",
            title: "Text",
            type: "string",
            data: { value: "Hello", length: 5 },
          },
          b_video: {
            _id: "b_video",
            title: "Video",
            type: "video",
            data: {
              format: "mp4",
              url: "https://cdn.test/v.mp4",
              width: 1280,
              height: 720,
            },
          },
        },
      };
    }

    /** Answers the reduced-motion query; any other query stays real. */
    function prefersReducedMotion(reduce: boolean) {
      const real = window.matchMedia.bind(window);
      vi.spyOn(window, "matchMedia").mockImplementation((query) =>
        query.includes("prefers-reduced-motion")
          ? real(reduce ? "all" : "not all")
          : real(query),
      );
    }

    function video(): HTMLVideoElement {
      return element.querySelector(".results video");
    }

    it("autoplays muted with controls when shown in full mode", async () => {
      vi.useFakeTimers();
      prefersReducedMotion(false);
      render(launchWithVideo());

      show(1);

      expect(video().autoplay).toBe(true);
      expect(video().muted).toBe(true);
      expect(video().hasAttribute("playsinline")).toBe(true);
      expect(video().controls).toBe(true);
      expect(video().loop).toBe(false);
      expect(video().hasAttribute("preload")).toBe(false);
    });

    it("waits for the user to play under reduced motion", async () => {
      vi.useFakeTimers();
      prefersReducedMotion(true);
      render(launchWithVideo());

      show(1);

      expect(video().autoplay).toBe(false);
      expect(video().controls).toBe(true);
    });

    it("does not autoplay on a card", async () => {
      vi.useFakeTimers();
      prefersReducedMotion(false);
      render(launchWithVideo(), "card");

      show(1);

      expect(video().autoplay).toBe(false);
      expect(video().getAttribute("preload")).toBe("none");
    });
  });

  it("links card results to the full outputs page with the active selection", async () => {
    vi.useFakeTimers();
    render(launchWithOutputsPlain(), "card");

    show(1);

    const link = element.querySelector("a.results");
    expect(link.getAttribute("href")).toBe(
      `/outputs/${LAUNCH_ID}?id=b_json&index=0`,
    );
  });
});

describe("LaunchOutputsPageComponent", () => {
  const missing = { title: "Json", type: "json" };

  function open(outputs: object) {
    configureAppTestingModule();
    const fixture = TestBed.createComponent(LaunchOutputsPageComponent);
    fixture.componentRef.setInput(
      "launch",
      toInstance({ ...launchWithOutputsPlain(), outputs }, Launch),
    );
    fixture.detectChanges();
    const controller = TestBed.inject(HttpTestingController);
    return {
      controller,
      answerStatus: (status: string) => {
        controller
          .expectOne((r) => r.url === "/api/launches/status")
          .flush([{ _id: LAUNCH_ID, status }]);
        fixture.detectChanges();
      },
      answerState: (values: object) => {
        controller
          .expectOne(`/api/launches/${LAUNCH_ID}/state`)
          .flush({ errors: [], outputs: values });
        fixture.detectChanges();
      },
      text: () => fixture.nativeElement.querySelector(".results").textContent,
    };
  }

  it("says an output of an ended Launch was not produced", () => {
    const page = open({ b_json: missing });

    page.answerStatus("done");
    page.answerState({});

    expect(page.text()).toContain("Not produced");
  });

  it.each([{ value: 42 }, { value: null }])(
    "says nothing of an output set to $value whose data is still being saved",
    ({ value }) => {
      const page = open({ b_json: missing });

      page.answerStatus("done");
      page.answerState({ b_json: value });

      expect(page.text().trim()).toBe("");
    },
  );

  it("says nothing of an output while the Launch runs", () => {
    const page = open({ b_json: missing });

    page.answerStatus("running");

    page.controller.expectNone(`/api/launches/${LAUNCH_ID}/state`);
    expect(page.text().trim()).toBe("");
  });

  it("reads nothing more when every output has data", () => {
    const page = open({ b_json: { ...missing, data: { value: 42 } } });

    page.controller.expectNone((r) => r.url === "/api/launches/status");
    expect(page.text()).toContain("42");
  });

  describe("Save as test case", () => {
    const filled = { b_json: { ...missing, data: { value: 42 } } };

    /** The page of a launch of the signed-in user, or one changed by `more`. */
    function openAs(more: object = {}) {
      seedAuthorization(userPlain());
      configureAppTestingModule();
      const fixture = TestBed.createComponent(LaunchOutputsPageComponent);
      fixture.componentRef.setInput(
        "launch",
        toInstance(
          {
            ...launchWithOutputsPlain(),
            outputs: filled,
            launchedBy: { _id: USER_IDS.owner },
            ...more,
          },
          Launch,
        ),
      );
      fixture.detectChanges();
      const controller = TestBed.inject(HttpTestingController);
      controller.match("/api/me").forEach((r) => r.flush(userPlain()));
      fixture.detectChanges();
      return {
        controller,
        answerStatus: (status: string) => {
          controller
            .expectOne((r) => r.url === "/api/launches/status")
            .flush([{ _id: LAUNCH_ID, status }]);
          fixture.detectChanges();
        },
        link: () =>
          (fixture.nativeElement as HTMLElement).querySelector(
            "[data-testid=launch-save-as-test]",
          ),
      };
    }

    it("links an ended launch to a new test case drafted from it", () => {
      const page = openAs();

      page.answerStatus("done");

      expect(page.link()?.getAttribute("href")).toBe(
        `/projects/${PROJECT_A_ID}/tests/new?launch=${LAUNCH_ID}`,
      );
    });

    it("offers nothing while the launch runs, and the link once it ended", async () => {
      vi.useFakeTimers();
      const page = openAs();

      page.answerStatus("running");
      const running = page.link();
      await vi.advanceTimersByTimeAsync(5_000);
      page.answerStatus("done");

      expect(running).toBeNull();
      expect(page.link()).not.toBeNull();
    });

    it.each([
      { why: "someone else started", more: { launchedBy: { _id: "other" } } },
      { why: "a test run made", more: { calledVia: "test" } },
      { why: "called a deploy", more: { deploy: { slug: "summary" } } },
    ])("asks and offers nothing for a launch that $why", ({ more }) => {
      const page = openAs(more);

      page.controller.expectNone((r) => r.url === "/api/launches/status");
      expect(page.link()).toBeNull();
    });
  });
});

type RouteData = {
  launch: Launch;
  node: {
    id: string;
    node: unknown;
  };
};

/** Components under the node drawer read `{ launch, node: { id, node } }`. */
function setupNodeView<T>(component: Type<T>, id = "node_one") {
  seedAuthorization(userPlain("owner"));
  configureAppTestingModule();
  TestBed.configureTestingModule({ providers: provideFakeLaunchFeeds() });
  const current = launch();
  const data = new BehaviorSubject<RouteData>({
    launch: current,
    node: { id, node: current.pipeline.nodes.get(id) },
  });
  TestBed.overrideProvider(ActivatedRoute, { useValue: { data } });
  const controller = TestBed.inject(HttpTestingController);
  const events = TestBed.inject(FakeLaunchEvents);
  const fixture = TestBed.createComponent(component);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  // a navigation renders, which runs the effects that follow route inputs
  const select = (node: string) => {
    data.next({
      launch: current,
      node: { id: node, node: current.pipeline.nodes.get(node) },
    });
    fixture.detectChanges();
  };
  return {
    fixture,
    controller,
    events,
    select,
    element: fixture.nativeElement as HTMLElement,
  };
}

describe("NodeOutputsComponent", () => {
  const base = `/api/launches/${LAUNCH_ID}/node_one`;

  function answerInitial(
    controller: HttpTestingController,
    status = nodeStatusPlain("stopped"),
  ) {
    controller.expectOne(`${base}/inputs`).flush({ prompt: "Cats" });
    controller.expectOne(`${base}/outputs`).flush({});
    controller.expectOne(`${base}/status`).flush(status);
  }

  it("loads node results and listens to its launch", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);

    answerInitial(view.controller);
    view.fixture.detectChanges();

    expect(view.events.listeners(LAUNCH_ID)).toBe(1);
    expect(view.element.querySelector("li b").textContent).toBe("Text");
    view.controller.verify();
  });

  it("shows the node error from its status", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);

    answerInitial(view.controller, nodeStatusPlain("error", "Model timeout"));
    view.fixture.detectChanges();

    expect(view.element.querySelector("p.error").textContent).toBe(
      "Model timeout",
    );
    view.controller.verify();
  });

  it("polls the status while the node runs", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);
    answerInitial(view.controller, nodeStatusPlain("running"));
    view.controller.expectOne(`${base}/progress`).flush(null);

    await vi.advanceTimersByTimeAsync(2000);
    view.controller.expectOne(`${base}/status`).flush(nodeStatusPlain("done"));
    view.controller.expectOne(`${base}/outputs`).flush({ text: "Hi" });
    view.fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(2000);

    expect(view.element.querySelector("li").classList.contains("filled")).toBe(
      true,
    );
    view.controller.verify();
  });

  it("reloads on events for its node and launch only", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);
    answerInitial(view.controller);

    view.events.emit("launch_other", "done", "node_one");
    view.events.emit(LAUNCH_ID, "done", "node_two");
    const unrelated = view.controller.match(() => true);
    view.events.emit(LAUNCH_ID, "done", "node_one");
    const status = view.controller.match(() => true);
    status.forEach((r) => r.flush(nodeStatusPlain("done")));
    const outputs = view.controller.match(() => true);
    outputs.forEach((r) => r.flush({ text: "Hi" }));
    view.fixture.detectChanges();

    expect(unrelated.length).toBe(0);
    expect(status.map((r) => r.request.url)).toEqual([`${base}/status`]);
    expect(outputs.map((r) => r.request.url)).toEqual([`${base}/outputs`]);
    expect(view.element.querySelector("li").classList.contains("filled")).toBe(
      true,
    );
    view.controller.verify();
  });

  it("switches nodes on one listener for the launch", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);
    answerInitial(view.controller);

    view.select("node_two");
    view.controller.match(() => true).forEach((r) => r.flush({}));
    view.events.emit(LAUNCH_ID, "flow", "node_one");
    const stale = view.controller.match(() => true);
    view.events.emit(LAUNCH_ID, "flow", "node_two");
    const reloads = view.controller.match(() => true);
    reloads.forEach((r) => r.flush({}));

    expect(view.events.listeners(LAUNCH_ID)).toBe(1);
    expect(stale.length).toBe(0);
    expect(reloads.map((r) => r.request.url)).toEqual([
      `/api/launches/${LAUNCH_ID}/node_two/inputs`,
      `/api/launches/${LAUNCH_ID}/node_two/outputs`,
      `/api/launches/${LAUNCH_ID}/node_two/status`,
    ]);
    view.controller.verify();
  });

  it("says an archived launch did not keep outputs too large", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);

    view.controller.expectOne(`${base}/inputs`).flush({ prompt: "Cats" });
    view.controller.expectOne(`${base}/outputs`).flush(TOO_LARGE);
    view.controller.expectOne(`${base}/status`).flush(nodeStatusPlain("done"));
    view.controller.expectOne(`${base}/outputs`).flush(TOO_LARGE);
    view.fixture.detectChanges();

    expect(notice(view.element)).toBe("Too large to keep (1.4 MB)");
    expect(view.element.querySelector("li")).toBeNull();
    view.controller.verify();
  });

  it("stops listening when destroyed", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeOutputsComponent);
    answerInitial(view.controller);

    view.fixture.destroy();
    view.events.emit(LAUNCH_ID, "done", "node_one");

    expect(view.controller.match(() => true).length).toBe(0);
    expect(view.events.total()).toBe(0);
  });
});

describe("NodeInputsComponent", () => {
  const base = `/api/launches/${LAUNCH_ID}/node_one`;

  it("shows the node's inputs and reloads them when a value flows in", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeInputsComponent);
    view.controller.expectOne(`${base}/inputs`).flush({});
    view.controller.expectOne(`${base}/outputs`).flush({});
    view.controller
      .expectOne(`${base}/status`)
      .flush(nodeStatusPlain("stopped"));
    view.fixture.detectChanges();
    const before = view.element.querySelector("li.filled");

    view.events.emit(LAUNCH_ID, "flow", "node_one");
    view.controller.expectOne(`${base}/inputs`).flush({ prompt: "Cats" });
    view.controller.expectOne(`${base}/outputs`).flush({});
    view.controller
      .expectOne(`${base}/status`)
      .flush(nodeStatusPlain("stopped"));
    view.fixture.detectChanges();

    expect(before).toBeNull();
    expect(view.element.querySelector("li.filled b").textContent).toBe(
      "Prompt",
    );
    view.controller.verify();
  });
});

describe("NodeInputsComponent of an archived launch", () => {
  const base = `/api/launches/${LAUNCH_ID}/node_one`;

  it("says the launch did not keep inputs too large", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeInputsComponent);

    view.controller.expectOne(`${base}/inputs`).flush(TOO_LARGE);
    view.controller.expectOne(`${base}/outputs`).flush({});
    view.controller
      .expectOne(`${base}/status`)
      .flush(nodeStatusPlain("stopped"));
    view.fixture.detectChanges();

    expect(notice(view.element)).toBe("Too large to keep (1.4 MB)");
    expect(view.element.querySelector("li")).toBeNull();
    view.controller.verify();
  });
});

describe("NodeStateComponent of an archived launch", () => {
  it("says the launch did not keep a state too large", async () => {
    vi.useFakeTimers();
    const view = setupNodeView(NodeStateComponent);

    view.controller
      .expectOne(`/api/launches/${LAUNCH_ID}/nodes/node_one/state`)
      .flush(TOO_LARGE);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    view.fixture.detectChanges();

    expect(notice(view.element)).toBe("Too large to keep (1.4 MB)");
    expect(view.element.querySelector("pre")).toBeNull();
    view.controller.verify();
  });
});

const NODE_VIEWS: {
  name: string;
  component: Type<unknown>;
  path: string;
  respond: unknown;
  rendered: (element: HTMLElement) => string;
}[] = [
  {
    name: "NodeStateComponent",
    component: NodeStateComponent,
    path: "state",
    respond: { attempt: 2 },
    rendered: (e) => e.querySelector("pre")?.textContent,
  },
  {
    name: "NodeJobsComponent",
    component: NodeJobsComponent,
    path: "jobs",
    respond: [
      {
        id: 7,
        attemptsMade: 1,
        maxAttempts: 3,
        createdAt: "2026-03-01T12:00:00.000Z",
        result: "ok",
      },
    ],
    rendered: (e) => e.querySelector(".card footer small")?.textContent,
  },
];

for (const view of NODE_VIEWS) {
  describe(view.name, () => {
    const url = `/api/launches/${LAUNCH_ID}/nodes/node_one/${view.path}`;

    async function load(setup: ReturnType<typeof setupNodeView>) {
      setup.controller.expectOne(url).flush(view.respond);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      setup.fixture.detectChanges();
    }

    it("renders the loaded data", async () => {
      vi.useFakeTimers();
      const setup = setupNodeView(view.component);

      await load(setup);

      const expected: Record<string, string> = {
        state: '{\n  "attempt": 2\n}',
        jobs: "ok",
      };
      expect(view.rendered(setup.element)).toBe(expected[view.path]);
      setup.controller.verify();
    });

    it("reloads when its node repeats in its launch only", async () => {
      vi.useFakeTimers();
      const setup = setupNodeView(view.component);
      await load(setup);

      setup.events.emit("launch_other", "repeat", "node_one");
      setup.events.emit(LAUNCH_ID, "repeat", "node_two");
      setup.events.emit(LAUNCH_ID, "done", "node_one");
      const unrelated = setup.controller.match(() => true);
      setup.events.emit(LAUNCH_ID, "repeat", "node_one");
      // The resource reloads on the next change detection.
      setup.fixture.detectChanges();
      const own = setup.controller.match(url);
      own.forEach((r) => r.flush(view.respond));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(unrelated.length).toBe(0);
      expect(own.length).toBe(1);
      setup.controller.verify();
    });

    it("listens once even when the selected node changes", async () => {
      vi.useFakeTimers();
      const setup = setupNodeView(view.component);
      await load(setup);

      setup.select("node_two");
      setup.fixture.detectChanges();
      setup.controller.match(() => true).forEach((r) => r.flush(view.respond));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(setup.events.listeners(LAUNCH_ID)).toBe(1);
      setup.controller.verify();
    });

    it("ignores events after it is destroyed", async () => {
      vi.useFakeTimers();
      const setup = setupNodeView(view.component);
      await load(setup);

      setup.fixture.destroy();
      setup.events.emit(LAUNCH_ID, "repeat", "node_one");

      expect(setup.controller.match(() => true).length).toBe(0);
      expect(setup.events.total()).toBe(0);
    });
  });
}
