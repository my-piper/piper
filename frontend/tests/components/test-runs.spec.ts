import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { TuiNotificationService } from "@taiga-ui/core";
import { EMPTY, of } from "rxjs";
import {
  TEST_RUN_POLL_INTERVAL,
  TestRunsComponent,
} from "src/app/test-runs/test-runs.component";
import { ProjectManager } from "src/services/project.manager";
import { projectWith } from "../fixtures/models";
import {
  projectAPlain,
  PROJECT_A_ID,
  testedPipelinePlain,
  testResultPlain,
  testRunPlain,
  userPlain,
} from "../fixtures/plain";
import { setRouteInputs } from "../helpers/component";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

const RUNS_URL = `/api/projects/${PROJECT_A_ID}/test-runs`;
const RUN_ID = "01JTESTRUN00000000000000AA";

function runningPlain() {
  return testRunPlain({
    status: "running",
    finishedAt: undefined,
    results: [
      testResultPlain({
        status: "running",
        checkResults: undefined,
        finishedAt: undefined,
      }),
    ],
  });
}

/** The runs of the routed Project, with its list request open. */
function setup() {
  vi.useFakeTimers();
  seedAuthorization(userPlain());
  configureAppTestingModule([]);
  // a notification needs the app's root, which a lone component has not
  const notify = vi.fn(() => EMPTY);
  TestBed.overrideProvider(TuiNotificationService, {
    useValue: { open: notify },
  });
  // pending edits of the Project are saved before a run starts
  const flush = vi
    .spyOn(TestBed.inject(ProjectManager), "flush")
    .mockReturnValue(of(true));
  const fixture = TestBed.createComponent(TestRunsComponent);
  setRouteInputs(fixture, {
    project: projectWith(testedPipelinePlain(), projectAPlain()),
  });
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
  const element: HTMLElement = fixture.nativeElement;
  const get = (url: string) =>
    controller.expectOne((r) => r.method === "GET" && r.url === url);

  return {
    fixture,
    controller,
    notify,
    flush,
    component: fixture.componentInstance,
    find: (testid: string) =>
      element.querySelector<HTMLElement>(`[data-testid=${testid}]`),
    all: (testid: string) =>
      Array.from(
        element.querySelectorAll<HTMLElement>(`[data-testid=${testid}]`),
      ),
    list: () => get(RUNS_URL),
    one: (id = RUN_ID) => get(`${RUNS_URL}/${id}`),
    render: () => fixture.detectChanges(),
    tick: async () => {
      await vi.advanceTimersByTimeAsync(TEST_RUN_POLL_INTERVAL);
      fixture.detectChanges();
    },
  };
}

describe("TestRunsComponent", () => {
  it("lists the kept runs with how many cases passed", () => {
    const page = setup();

    page.list().flush([
      testRunPlain({
        status: "failed",
        results: [
          testResultPlain(),
          testResultPlain({ case: "other", status: "failed" }),
        ],
      }),
    ]);
    page.render();

    expect(page.find("test-run-status").textContent.trim()).toBe("Failed");
    expect(page.find("test-run-summary").textContent.trim()).toBe(
      "1 of 2 passed",
    );
    expect(page.find("test-run-partial")).toBeNull();
    page.controller.verify();
  });

  it("explains what a run does while there is none", () => {
    const page = setup();

    page.list().flush([]);
    page.render();

    expect(page.find("test-runs-empty")).not.toBeNull();
  });

  it("marks a run of a single case", () => {
    const page = setup();

    page.list().flush([testRunPlain({ full: false })]);
    page.render();

    expect(page.find("test-run-partial")).not.toBeNull();
  });

  it("opens a run with the verdict and the value of each Check", () => {
    const page = setup();
    page.list().flush([testRunPlain({ status: "failed" })]);
    page.render();

    page.find("test-run-toggle").click();
    page.one().flush(
      testRunPlain({
        status: "failed",
        results: [
          testResultPlain({
            status: "failed",
            checkResults: [
              {
                output: "summary",
                kind: "contains",
                expected: "cat",
                passed: false,
                actual: "A dog barks",
              },
              { output: "picture", kind: "produced", passed: false },
            ],
          }),
        ],
      }),
    );
    page.render();

    const checks = page.all("test-check");
    expect(checks.map((c) => c.classList.contains("failed"))).toEqual([
      true,
      true,
    ]);
    expect(
      page.all("test-check-actual").map((a) => a.textContent.trim()),
    ).toEqual(["got A dog barks", "got nothing"]);
    expect(page.find("test-result-launch").getAttribute("href")).toBe(
      "/launches/launch_test_1",
    );
  });

  it("shows why a case failed besides its Checks", () => {
    const page = setup();
    page.list().flush([testRunPlain({ status: "failed" })]);
    page.render();

    page.find("test-run-toggle").click();
    page.one().flush(
      testRunPlain({
        status: "failed",
        results: [
          testResultPlain({
            status: "failed",
            launch: undefined,
            checkResults: undefined,
            problems: ['The pipeline has no input "topic"'],
          }),
          testResultPlain({
            case: "other",
            status: "failed",
            error: "Node failed",
          }),
        ],
      }),
    );
    page.render();

    expect(page.find("test-result-problems").textContent.trim()).toBe(
      'The pipeline has no input "topic"',
    );
    expect(page.find("test-result-error").textContent.trim()).toBe(
      "Node failed",
    );
    expect(page.all("test-result-launch")).toHaveLength(1);
  });

  it("hides the opened run when it is toggled again", () => {
    const page = setup();
    page.list().flush([testRunPlain()]);
    page.render();
    page.find("test-run-toggle").click();
    page.one().flush(testRunPlain());
    page.render();

    page.find("test-run-toggle").click();
    page.render();

    expect(page.find("test-results")).toBeNull();
  });

  it("reads a running run again until it ends, with the opened one", async () => {
    const page = setup();
    page.list().flush([runningPlain()]);
    page.render();
    page.find("test-run-toggle").click();
    page.one().flush(runningPlain());

    await page.tick();
    page.list().flush([testRunPlain()]);
    page.one().flush(testRunPlain());
    page.render();
    await page.tick();

    expect(page.find("test-run-status").textContent.trim()).toBe("Passed");
    expect(page.find("test-result-status").textContent.trim()).toBe("Passed");
    page.controller.verify();
  });

  it("opens the run it starts and refuses another while one runs", () => {
    const page = setup();
    page.list().flush([]);

    page.component.start();
    page.component.start();
    page.controller
      .expectOne((r) => r.method === "POST" && r.url === RUNS_URL)
      .flush(runningPlain());
    page.component.start("01JTESTCASE0000000000000AA");
    page.render();

    expect(page.find("test-run-status").textContent.trim()).toBe("Running");
    expect(page.find("test-results")).not.toBeNull();
    page.controller.verify();
  });

  it("tells why a run could not start and reads the runs again", () => {
    expectConsoleError("Process HTTP error 409");
    const page = setup();
    page.list().flush([]);

    page.component.start();
    page.controller
      .expectOne((r) => r.method === "POST" && r.url === RUNS_URL)
      .flush("A test run of this project is already in progress", {
        status: 409,
        statusText: "Conflict",
      });
    page.list().flush([runningPlain()]);
    page.render();

    expect(page.component.running()?._id).toBe(RUN_ID);
    expect(page.notify).toHaveBeenCalledExactlyOnceWith(
      "A test run of this project is already in progress",
      { label: "Could not start the test run", appearance: "negative" },
    );
  });

  it("starts nothing when the Project's last changes can't be saved", () => {
    const page = setup();
    page.list().flush([]);
    page.flush.mockReturnValue(of(false));

    page.component.start();

    expect(page.notify).toHaveBeenCalledExactlyOnceWith(
      "The project's last changes could not be saved: save them, then try again.",
      { label: "Could not start the test run", appearance: "negative" },
    );
    // it reads the runs again, and posts no run
    page.list().flush([]);
    page.controller.verify();
  });

  it("keeps the run it started when an older list answers late", () => {
    const page = setup();
    const late = page.list();

    page.component.start();
    page.controller
      .expectOne((r) => r.method === "POST" && r.url === RUNS_URL)
      .flush(runningPlain());
    late.flush([]);
    page.render();

    expect(page.component.running()?._id).toBe(RUN_ID);
    expect(page.find("test-run-status").textContent.trim()).toBe("Running");
  });

  it("marks a run made on an earlier save of the Draft, whose verdicts no longer count", () => {
    const page = setup();
    page.list().flush([]);
    page.fixture.componentRef.setInput("draft", {
      _id: "team/summarizer",
      prefix: "team",
      slug: "summarizer",
      draftedAt: new Date("2026-12-30T12:00:00.000Z"),
    });
    page.render();
    const ran = (draftedAt: string, _id: string) =>
      testRunPlain({
        _id,
        target: "draft:team/summarizer",
        draft: { prefix: "team", slug: "summarizer", draftedAt },
      });

    const listed = page.list();
    listed.flush([
      ran("2026-12-30T12:00:00.000Z", "01JTESTRUN00000000000000AB"),
      ran("2026-12-30T09:00:00.000Z", "01JTESTRUN00000000000000AA"),
    ]);
    page.render();

    expect(listed.request.params.get("target")).toBe("draft:team/summarizer");
    expect(
      page
        .all("test-run")
        .map((run) => !!run.querySelector("[data-testid=test-run-outdated]")),
    ).toEqual([false, true]);
    expect(page.component.latest().size).toBe(1);
  });

  /** The runs of a Draft drafted at `draftedAt`, with its list request open. */
  function onDraft(draftedAt: string) {
    const page = setup();
    page.list().flush([]);
    page.fixture.componentRef.setInput("draft", {
      _id: "team/summarizer",
      prefix: "team",
      slug: "summarizer",
      draftedAt: new Date(draftedAt),
    });
    page.render();
    return page;
  }

  it("starts a run on a Draft without saving the canvas's edits", () => {
    const page = onDraft("2026-12-30T09:00:00.000Z");
    page.list().flush([]);

    page.component.start();
    const start = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === RUNS_URL,
    );

    expect(start.request.body).toEqual({ draft: "team/summarizer" });
    expect(page.flush).not.toHaveBeenCalled();
  });

  it.each([
    { ranOn: "2026-12-30T12:00:00.000Z", told: 1 },
    { ranOn: "2026-12-30T09:00:00.000Z", told: 0 },
  ])(
    "tells $told time(s) that the Draft was saved again for a run on $ranOn",
    ({ ranOn, told }) => {
      const page = onDraft("2026-12-30T09:00:00.000Z");
      const saved = vi.fn();
      page.component.draftSaved.subscribe(saved);

      page.list().flush([
        testRunPlain({
          target: "draft:team/summarizer",
          draft: { prefix: "team", slug: "summarizer", draftedAt: ranOn },
        }),
      ]);

      expect(saved).toHaveBeenCalledTimes(told);
    },
  );

  it("counts no verdict of a Draft saved again since its only run", () => {
    const page = setup();
    page.list().flush([]);
    page.fixture.componentRef.setInput("draft", {
      _id: "team/summarizer",
      prefix: "team",
      slug: "summarizer",
      draftedAt: new Date("2026-12-30T12:00:00.000Z"),
    });
    page.render();

    page.list().flush([
      testRunPlain({
        target: "draft:team/summarizer",
        draft: {
          prefix: "team",
          slug: "summarizer",
          draftedAt: "2026-12-30T09:00:00.000Z",
        },
      }),
    ]);
    page.render();

    expect(page.component.latest().size).toBe(0);
  });

  it("shows a failed load in place of the runs", () => {
    expectConsoleError("Process HTTP error 500");
    const page = setup();

    page
      .list()
      .flush({ message: "Boom" }, { status: 500, statusText: "Server Error" });
    page.render();

    expect(page.find("test-runs-error")).not.toBeNull();
    expect(page.find("test-runs-empty")).toBeNull();
  });
});
