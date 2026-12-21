import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { ProjectErrorsComponent } from "src/app/project-errors/project-errors.component";
import {
  ERRORS_REFETCH_DELAY,
  ProjectErrorsFeed,
} from "src/services/project-errors-feed";
import { GROUP_LAUNCHES_PAGE } from "src/app/project-errors/error-group-launches.component";
import {
  ERRORS_SINCE,
  errorGroupPlain,
  launchEndedEventPlain,
  listedChildLaunchPlain,
  PROJECT_A_ID,
  projectErrorsPlain,
  userPlain,
} from "../fixtures/plain";
import { projectA } from "../fixtures/models";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";
import { SocketDouble } from "../helpers/socket";
import { pickSegment, segmentLabels } from "../helpers/taiga";

/**
 * GET /api/projects/:id/errors?period=&origin= answers the Project's Error
 * Groups (#994); a row's Launches come from GET /api/launches with
 * `failedNode` and `signature`.
 */
const ERRORS_URL = `/api/projects/${PROJECT_A_ID}/errors`;

describe("ProjectErrorsComponent", () => {
  let fixture: ComponentFixture<AppComponent>;
  let controller: HttpTestingController;
  let router: Router;
  let element: HTMLElement;

  async function setup(url = `/projects/${PROJECT_A_ID}/errors`) {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule([
      {
        path: "projects/:id/errors",
        component: ProjectErrorsComponent,
        // the project page provides it
        providers: [ProjectErrorsFeed],
        data: { project: projectA() },
      },
    ]);
    controller = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(AppComponent);
    element = fixture.nativeElement;
    router.navigateByUrl(url);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  }

  function expectErrors(): TestRequest {
    fixture.detectChanges();
    return controller.expectOne((r) => r.url === ERRORS_URL);
  }

  async function answer(request: TestRequest, body: object) {
    request.flush(body);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  }

  function text(el: Element | null): string {
    return (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  }

  function all(testId: string): string[] {
    return Array.from(element.querySelectorAll(`[data-testid=${testId}]`)).map(
      text,
    );
  }

  function segmented(testId: string) {
    return element.querySelector(`[data-testid=${testId}]`);
  }

  afterEach(() => controller.verify());

  it("groups the failed launches of the last 24 hours by node and error", async () => {
    vi.useFakeTimers();
    await setup();

    const request = expectErrors();
    await answer(
      request,
      projectErrorsPlain([
        errorGroupPlain(),
        errorGroupPlain({
          node: "node_gone",
          nodeTitle: "Old node",
          kind: "user",
          sample: "Prompt was blocked",
          summary: "Prompt was blocked",
          launches: 1,
          origins: ["child"],
        }),
      ]),
    );

    expect(request.request.params.get("period")).toBe("24h");
    expect(request.request.params.get("origin")).toBe("all");
    expect(all("error-group-node-link")).toEqual(["Generate text"]);
    expect(all("error-group-missing")).toEqual(["not in current pipeline"]);
    expect(all("error-group-node")[1]).toContain("Old node");
    expect(
      element
        .querySelector("[data-testid=error-group-node-link]")
        .getAttribute("href"),
    ).toBe(`/projects/${PROJECT_A_ID}/(right:nodes/node_one)`);
    expect(all("error-group-sample")).toEqual([
      "Upstream API answered 503",
      "Prompt was blocked",
    ]);
    expect(all("error-group-kind")).toEqual(["App", "User"]);
    expect(all("error-group-launches")).toEqual(["3 75%", "1 25%"]);
    expect(all("error-group-origins")).toEqual(["UI, API", "Called"]);
    expect(text(element.querySelector("[data-testid=errors-summary]"))).toBe(
      "4 failed launches in last 24 hours",
    );
  });

  it("shows a group's root cause with the raw message as its tooltip", async () => {
    vi.useFakeTimers();
    await setup();
    const sample =
      "Child launch nested_1 (0339aa63d7) failed: Generation failed for task 918113d6-d2c4-45b0-aafa-168369161982";

    await answer(
      expectErrors(),
      projectErrorsPlain([
        errorGroupPlain({
          sample,
          summary: "Generation failed for task 918113d6…",
        }),
      ]),
    );

    expect(all("error-group-sample")).toEqual([
      "Generation failed for task 918113d6…",
    ]);
    expect(
      element
        .querySelector("[data-testid=error-group-sample]")
        .getAttribute("title"),
    ).toBe(sample);
  });

  it("labels the failures without a node as the launch's", async () => {
    vi.useFakeTimers();
    await setup();

    await answer(
      expectErrors(),
      projectErrorsPlain([
        errorGroupPlain({
          node: "",
          nodeTitle: undefined,
          sample: "The launch was abandoned",
          summary: "The launch was abandoned",
        }),
      ]),
    );

    expect(all("error-group-node")).toEqual(["Launch"]);
    expect(all("error-group-missing")).toEqual([]);
  });

  it("says so when no launch failed", async () => {
    vi.useFakeTimers();
    await setup();

    await answer(expectErrors(), projectErrorsPlain([], { failedLaunches: 0 }));

    expect(text(element.querySelector("[data-testid=errors-empty]"))).toBe(
      "No failed launches in this period.",
    );
  });

  it("offers only the periods the launches are kept for", async () => {
    vi.useFakeTimers();
    await setup();
    await answer(
      expectErrors(),
      projectErrorsPlain(undefined, { keepDays: 7 }),
    );

    const labels = segmentLabels(segmented("errors-period"));
    pickSegment(segmented("errors-period"), "3 days");
    const request = expectErrors();
    await answer(request, projectErrorsPlain(undefined, { keepDays: 7 }));

    expect(labels).toEqual(["24 hours", "3 days", "7 days"]);
    expect(request.request.params.get("period")).toBe("3d");
  });

  it("shows a failed load inline", async () => {
    vi.useFakeTimers();
    await setup();
    expectConsoleError("Process HTTP error 400");

    const request = expectErrors();
    request.flush("Period is longer than launches are kept", {
      status: 400,
      statusText: "Bad Request",
    });
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();

    expect(element.querySelector("[data-testid=errors-error]")).not.toBeNull();
  });

  it("counts the origin in the URL and keeps a new choice there", async () => {
    vi.useFakeTimers();
    await setup(`/projects/${PROJECT_A_ID}/errors?origin=called`);
    const called = expectErrors();
    await answer(called, projectErrorsPlain());

    pickSegment(segmented("errors-origin"), "Direct");
    await vi.advanceTimersByTimeAsync(0);
    const direct = expectErrors();
    await answer(direct, projectErrorsPlain());

    expect(called.request.params.get("origin")).toBe("called");
    expect(direct.request.params.get("origin")).toBe("direct");
    expect(router.url).toBe(`/projects/${PROJECT_A_ID}/errors?origin=direct`);
  });

  it("opens a group's launches, counted from the period's start the backend answered", async () => {
    vi.useFakeTimers();
    await setup(`/projects/${PROJECT_A_ID}/errors?origin=called`);
    await answer(expectErrors(), projectErrorsPlain());

    element
      .querySelector<HTMLButtonElement>("[data-testid=error-group-toggle]")
      .click();
    fixture.detectChanges();
    const launches = controller.expectOne((r) => r.url === "/api/launches");
    launches.flush([listedChildLaunchPlain()]);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();

    const params = launches.request.params;
    expect(params.get("project")).toBe(PROJECT_A_ID);
    expect(params.get("status")).toBe("error");
    expect(params.get("parent")).toBe("child");
    expect(params.get("failedNode")).toBe("node_one");
    expect(params.get("signature")).toBe("Upstream API answered <n>");
    expect(params.get("kind")).toBe("app");
    expect(params.get("limit")).toBe(String(GROUP_LAUNCHES_PAGE));
    expect(params.get("since")).toBe(ERRORS_SINCE);
    expect(all("error-origin")).toEqual(["called by Project P · call_c"]);
    expect(all("error-message")).toEqual(["failed"]);
    expect(
      element.querySelector("[data-testid=error-node]").getAttribute("href"),
    ).toBe("/launches/launch_child/(right:nodes/node_two)");
  });

  it("asks for the launches without a node by an empty failedNode", async () => {
    vi.useFakeTimers();
    await setup();
    await answer(
      expectErrors(),
      projectErrorsPlain([errorGroupPlain({ node: "", nodeTitle: undefined })]),
    );

    element
      .querySelector<HTMLButtonElement>("[data-testid=error-group-toggle]")
      .click();
    fixture.detectChanges();
    const launches = controller.expectOne((r) => r.url === "/api/launches");
    launches.flush([]);
    await vi.advanceTimersByTimeAsync(0);

    expect(launches.request.params.get("failedNode")).toBe("");
  });

  it("reads the groups again on Refresh", async () => {
    vi.useFakeTimers();
    await setup();
    await answer(expectErrors(), projectErrorsPlain());

    element
      .querySelector<HTMLButtonElement>("[data-testid=errors-refresh]")
      .click();
    const again = expectErrors();
    await answer(
      again,
      projectErrorsPlain([
        errorGroupPlain({ sample: "Something new", summary: "Something new" }),
      ]),
    );

    expect(all("error-group-sample")).toEqual(["Something new"]);
  });

  it("reads the groups again 10 s after launches fail, once", async () => {
    vi.useFakeTimers();
    await setup();
    await answer(expectErrors(), projectErrorsPlain());
    const socket = TestBed.inject(SocketDouble);

    socket.receive("launch_ended", launchEndedEventPlain("launch_a", "done"));
    socket.receive("launch_ended", launchEndedEventPlain("launch_b", "error"));
    await vi.advanceTimersByTimeAsync(ERRORS_REFETCH_DELAY / 2);
    socket.receive("launch_ended", launchEndedEventPlain("launch_c", "error"));
    await vi.advanceTimersByTimeAsync(ERRORS_REFETCH_DELAY - 1);
    fixture.detectChanges();
    const early = controller.match((r) => r.url === ERRORS_URL);
    await vi.advanceTimersByTimeAsync(1);
    const later = expectErrors();
    await answer(later, projectErrorsPlain());

    expect(early).toHaveLength(0);
    expect(later.request.params.get("period")).toBe("24h");
  });

  it("ignores launches that did not fail", async () => {
    vi.useFakeTimers();
    await setup();
    await answer(expectErrors(), projectErrorsPlain());
    const socket = TestBed.inject(SocketDouble);

    socket.receive("launch_ended", launchEndedEventPlain("launch_a", "done"));
    await vi.advanceTimersByTimeAsync(ERRORS_REFETCH_DELAY);
    fixture.detectChanges();

    expect(controller.match((r) => r.url === ERRORS_URL)).toHaveLength(0);
  });

  describe("an open group's launches", () => {
    const isLaunches = (r: { url: string }) => r.url === "/api/launches";

    function launchesPage(count: number): object[] {
      return Array.from({ length: count }, (_, i) => ({
        ...listedChildLaunchPlain(),
        _id: `launch_${i}`,
        cursor: `cursor_${i}`,
      }));
    }

    async function openGroup(url?: string) {
      await setup(url);
      await answer(expectErrors(), projectErrorsPlain());
      element
        .querySelector<HTMLButtonElement>("[data-testid=error-group-toggle]")
        .click();
      fixture.detectChanges();
    }

    async function flushLaunches(request: TestRequest, body: object[]) {
      request.flush(body);
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
    }

    it("says a further page failed below the launches shown, and loads it again", async () => {
      vi.useFakeTimers();
      await openGroup();
      await flushLaunches(
        controller.expectOne(isLaunches),
        launchesPage(GROUP_LAUNCHES_PAGE),
      );
      expectConsoleError("Process HTTP error 500");

      element
        .querySelector<HTMLButtonElement>("[data-testid=group-launches-more]")
        .click();
      fixture.detectChanges();
      const more = controller.expectOne(isLaunches);
      more.flush("boom", { status: 500, statusText: "Server Error" });
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      element
        .querySelector<HTMLButtonElement>("[data-testid=group-launches-more]")
        .click();
      fixture.detectChanges();
      const retry = controller.expectOne(isLaunches);
      await flushLaunches(retry, []);

      expect(more.request.params.get("cursor")).toBe(
        `cursor_${GROUP_LAUNCHES_PAGE - 1}`,
      );
      expect(retry.request.params.get("cursor")).toBe(
        `cursor_${GROUP_LAUNCHES_PAGE - 1}`,
      );
      expect(
        element.querySelectorAll("[data-testid=group-launches] .launch"),
      ).toHaveLength(GROUP_LAUNCHES_PAGE);
    });

    it("keeps the failure in view next to the launches shown", async () => {
      vi.useFakeTimers();
      await openGroup();
      await flushLaunches(
        controller.expectOne(isLaunches),
        launchesPage(GROUP_LAUNCHES_PAGE),
      );
      expectConsoleError("Process HTTP error 500");

      element
        .querySelector<HTMLButtonElement>("[data-testid=group-launches-more]")
        .click();
      fixture.detectChanges();
      controller
        .expectOne(isLaunches)
        .flush("boom", { status: 500, statusText: "Server Error" });
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();

      expect(all("group-launches-error")).toEqual([
        "The launches could not be loaded.",
      ]);
      expect(
        element.querySelector("[data-testid=group-launches-more]"),
      ).not.toBeNull();
    });

    it("starts over from the first page on Refresh", async () => {
      vi.useFakeTimers();
      await openGroup();
      await flushLaunches(
        controller.expectOne(isLaunches),
        launchesPage(GROUP_LAUNCHES_PAGE),
      );

      element
        .querySelector<HTMLButtonElement>("[data-testid=errors-refresh]")
        .click();
      await answer(
        expectErrors(),
        projectErrorsPlain(undefined, { since: "2026-12-07T14:00:00.000Z" }),
      );
      const again = controller.expectOne(isLaunches);
      await flushLaunches(again, launchesPage(1));

      expect(again.request.params.has("cursor")).toBe(false);
      expect(again.request.params.get("since")).toBe(
        "2026-12-07T14:00:00.000Z",
      );
      expect(
        element.querySelectorAll("[data-testid=group-launches] .launch"),
      ).toHaveLength(1);
    });

    it("drops a pending page when the origin changes", async () => {
      vi.useFakeTimers();
      await openGroup();
      const first = controller.expectOne(isLaunches);

      pickSegment(segmented("errors-origin"), "Direct");
      await vi.advanceTimersByTimeAsync(0);
      await answer(expectErrors(), projectErrorsPlain());
      const direct = controller.expectOne(isLaunches);
      await flushLaunches(direct, []);

      expect(first.cancelled).toBe(true);
      expect(direct.request.params.get("parent")).toBe("null");
    });

    it("keeps the period and origin of the groups shown when a reload fails", async () => {
      vi.useFakeTimers();
      await openGroup();
      await flushLaunches(controller.expectOne(isLaunches), []);
      expectConsoleError("Process HTTP error 500");

      pickSegment(segmented("errors-period"), "3 days");
      expectErrors().flush("boom", { status: 500, statusText: "Server Error" });
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();

      expect(text(element.querySelector("[data-testid=errors-summary]"))).toBe(
        "4 failed launches in last 24 hours",
      );
      expect(controller.match(isLaunches)).toHaveLength(0);
    });
  });
});
