import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { BehaviorSubject } from "rxjs";
import { LaunchLogsComponent } from "src/app/launch-logs/launch-logs.component";
import { launchLogsPlain } from "../fixtures/launch-results";
import { launch } from "../fixtures/models";
import { LAUNCH_ID, userPlain } from "../fixtures/plain";
import { configureAppTestingModule } from "../helpers/editor";
import {
  FakeLaunchEvents,
  provideFakeLaunchFeeds,
} from "../helpers/launch-events";
import { seedAuthorization } from "../helpers/config";
import { bindRouteData } from "../helpers/component";

/**
 * GET /api/launches/:launch/logs?node= (backend/api/launches/launch-logs.ts).
 * Node events come from the Launch feed, on a fake event source.
 */
const URL = `/api/launches/${LAUNCH_ID}/logs`;

let fixture: ComponentFixture<LaunchLogsComponent>;
let element: HTMLElement;
let controller: HttpTestingController;
let events: FakeLaunchEvents;

function render(node?: string) {
  // The socket connects only while signed in.
  seedAuthorization(userPlain("owner"));
  configureAppTestingModule();
  TestBed.configureTestingModule({ providers: provideFakeLaunchFeeds() });
  const current = launch();
  const data = new BehaviorSubject<object>({
    launch: current,
    ...(node
      ? { node: { id: node, node: current.pipeline.nodes.get(node) } }
      : {}),
  });
  TestBed.overrideProvider(ActivatedRoute, { useValue: { data } });
  controller = TestBed.inject(HttpTestingController);
  events = TestBed.inject(FakeLaunchEvents);
  fixture = TestBed.createComponent(LaunchLogsComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  element = fixture.nativeElement;
}

function requests(): TestRequest[] {
  return controller.match((r) => r.url === URL);
}

function respond(body: object = launchLogsPlain()) {
  const [request] = requests();
  request.flush(body);
  fixture.detectChanges();
  return request;
}

function lines(): string[] {
  return Array.from(element.querySelectorAll(".line")).map((line) =>
    Array.from(line.querySelectorAll("time, .node, .attempt, pre"))
      .map((part) => part.textContent.trim())
      .join(" "),
  );
}

function chip(text: string): HTMLButtonElement {
  return Array.from(
    element.querySelectorAll<HTMLButtonElement>("button[tuiChip]"),
  ).find((b) => b.textContent.trim() === text);
}

describe("LaunchLogsComponent", () => {
  it("shows the logs of every node oldest first and listens to its launch", async () => {
    vi.useFakeTimers();
    render();

    const request = respond();

    expect(request.request.params.has("node")).toBe(false);
    expect(lines()).toEqual([
      expect.stringMatching(/Generate text #1 started$/),
      expect.stringMatching(/Make JSON #1 parsed$/),
      expect.stringMatching(/Generate text #2 failed$/),
    ]);
    expect(
      element.querySelector("[data-testid=logs-dropped]").textContent.trim(),
    ).toBe("5 earlier lines of Make JSON dropped");
    expect(element.querySelector("[data-testid=node-filter]")).not.toBeNull();
    expect(events.listeners(LAUNCH_ID)).toBe(1);
    expect(events.total()).toBe(1);
    controller.verify();
  });

  it("filters the lines by level and by node", async () => {
    vi.useFakeTimers();
    render();
    respond();

    chip("debug").click();
    fixture.detectChanges();
    const withoutDebug = lines().length;
    chip("Generate text").click();
    fixture.detectChanges();
    const ofNodeOne = lines();

    expect(withoutDebug).toBe(2);
    expect(ofNodeOne).toEqual([
      expect.stringMatching(/started$/),
      expect.stringMatching(/failed$/),
    ]);
    expect(element.querySelector("[data-testid=logs-dropped]")).toBeNull();
  });

  it("asks only for the logs of the node it is opened for", async () => {
    vi.useFakeTimers();
    render("node_one");

    const request = respond({
      available: true,
      logs: [
        { node: "node_one", level: "info", message: "started", attempt: 0 },
      ],
      dropped: {},
    });

    expect(request.request.params.get("node")).toBe("node_one");
    expect(element.querySelector("h2").textContent.trim()).toBe(
      "Logs of Generate text",
    );
    expect(element.querySelector("[data-testid=node-filter]")).toBeNull();
    expect(lines()).toEqual(["#1 started"]);
  });

  it("says the logs expired once the launch's live state is gone", async () => {
    vi.useFakeTimers();
    render();

    respond({ available: false, logs: [], dropped: {} });

    expect(element.querySelector("[data-testid=logs-expired]")).not.toBeNull();
    expect(element.querySelector("[data-testid=logs]")).toBeNull();
  });

  it("reloads on refresh and on node events of its launch only", async () => {
    vi.useFakeTimers();
    render();
    respond();

    events.emit("launch_other", "done", "node_one");
    events.emit(LAUNCH_ID, "progress", "node_one");
    const unrelated = requests();
    events.emit(LAUNCH_ID, "error", "node_two");
    const fromEvent = requests();
    fromEvent.forEach((r) => r.flush(launchLogsPlain()));
    (
      element.querySelector("[data-testid=refresh-logs]") as HTMLElement
    ).click();
    const fromRefresh = requests();
    fromRefresh.forEach((r) => r.flush(launchLogsPlain()));

    expect(unrelated.length).toBe(0);
    expect(fromEvent.length).toBe(1);
    expect(fromRefresh.length).toBe(1);
    controller.verify();
  });

  it("ignores another node's events when opened for one node", async () => {
    vi.useFakeTimers();
    render("node_one");
    respond();

    events.emit(LAUNCH_ID, "done", "node_two");

    expect(requests().length).toBe(0);
  });

  it("stops listening to its launch when destroyed", async () => {
    vi.useFakeTimers();
    render();
    respond();

    fixture.destroy();
    events.emit(LAUNCH_ID, "done", "node_one");

    expect(requests().length).toBe(0);
    expect(events.total()).toBe(0);
  });
});
