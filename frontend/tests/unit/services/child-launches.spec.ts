import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Subscription } from "rxjs";
import { CHILDREN_DEBOUNCE, ChildLaunches } from "src/services/child-launches";
import { LaunchFeeds } from "src/services/launch-feeds";
import { LAUNCH_ID } from "../../fixtures/plain";
import { provideTestConfig } from "../../helpers/config";
import { expectConsoleError } from "../../helpers/console";
import {
  answerChildLaunches,
  FakeLaunchEvents,
  provideFakeLaunchFeeds,
} from "../../helpers/launch-events";

/**
 * A launch's Child Launches: GET /api/launches?parent=:launch, newest first,
 * a page at a time by `cursor` (backend/api/launches/list.ts).
 */
const isChildren = (r: { url: string; params: { get(n: string): string } }) =>
  r.url === "/api/launches" && r.params.get("parent") === LAUNCH_ID;

let children: ChildLaunches;
let feeds: LaunchFeeds;
let events: FakeLaunchEvents;
let controller: HttpTestingController;
let subscriptions: Subscription[];

/** Answers the node's reads: its inputs, outputs and the status given. */
function answerNode(state: string) {
  for (const read of controller.match((r) =>
    r.url.startsWith(`/api/launches/${LAUNCH_ID}/fan_out/`),
  )) {
    read.flush(read.request.url.endsWith("/status") ? { state } : {});
  }
}

function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideTestConfig(),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideFakeLaunchFeeds(),
      ChildLaunches,
    ],
  });
  children = TestBed.inject(ChildLaunches);
  feeds = TestBed.inject(LaunchFeeds);
  events = TestBed.inject(FakeLaunchEvents);
  controller = TestBed.inject(HttpTestingController);
  subscriptions = [];
}

function follow() {
  const seen: string[][] = [];
  subscriptions.push(
    children.of(LAUNCH_ID).subscribe((nodes) => seen.push([...nodes].sort())),
  );
  return seen;
}

afterEach(() => subscriptions.forEach((s) => s.unsubscribe()));

describe("ChildLaunches", () => {
  it("finds the nodes that started children on every page", () => {
    setup();
    const seen = follow();

    controller.expectOne(isChildren).flush([
      { _id: "c1", parentNode: "fan_out", cursor: "k1" },
      { _id: "c2", parentNode: "call_deploy", cursor: "k2" },
    ]);
    const next = controller.expectOne(isChildren);
    const cursor = next.request.params.get("cursor");
    next.flush([{ _id: "c3", parentNode: "fan_out", cursor: "k3" }]);
    controller.expectOne(isChildren).flush([]);

    expect(cursor).toBe("k2");
    expect(seen).toEqual([["call_deploy", "fan_out"]]);
    controller.verify();
  });

  it("reads once for every card of the launch", () => {
    setup();
    const one = follow();
    const two = follow();

    const reads = answerChildLaunches(controller, ["fan_out"]);

    expect(reads).toBe(2);
    expect(one).toEqual([["fan_out"]]);
    expect(two).toEqual([["fan_out"]]);
    controller.verify();
  });

  it("reads again once a watched node's state settles", async () => {
    vi.useFakeTimers();
    setup();
    const node = feeds.watch(LAUNCH_ID, "fan_out");
    const seen = follow();
    answerChildLaunches(controller);
    answerNode("done");

    events.emit(LAUNCH_ID, "stopped", "fan_out");
    answerNode("stopped");
    await vi.advanceTimersByTimeAsync(CHILDREN_DEBOUNCE);
    answerChildLaunches(controller, ["fan_out"]);

    expect(seen).toEqual([[], ["fan_out"]]);
    node.release();
    controller.verify();
  });

  it("finds no children when the read fails", () => {
    setup();
    expectConsoleError("Process HTTP error 500");
    const seen = follow();

    controller
      .expectOne(isChildren)
      .flush("Boom", { status: 500, statusText: "Server Error" });

    expect(seen).toEqual([]);
    controller.verify();
  });
});
