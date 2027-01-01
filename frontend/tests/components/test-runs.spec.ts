import { TestBed } from "@angular/core/testing";
import { TestRunsComponent } from "src/app/test-runs/test-runs.component";
import { testResultPlain, testRunPlain } from "../fixtures/plain";
import { setRouteInputs } from "../helpers/component";
import { expectConsoleError } from "../helpers/console";
import { draftRunPlain, setupRuns } from "../helpers/target-test-runs";

/** The Test Runs shown, with the request that lists them open. */
function setup(draftedAt?: string) {
  const { runs, controller, list, one } = setupRuns(draftedAt);
  const fixture = TestBed.createComponent(TestRunsComponent);
  setRouteInputs(fixture, { runs, onDraft: !!draftedAt });
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;

  return {
    controller,
    list,
    one,
    find: (testid: string) =>
      element.querySelector<HTMLElement>(`[data-testid=${testid}]`),
    all: (testid: string) =>
      Array.from(
        element.querySelectorAll<HTMLElement>(`[data-testid=${testid}]`),
      ),
    render: () => fixture.detectChanges(),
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

  it("marks a run made on an earlier save of the Draft", () => {
    const page = setup("2026-12-30T12:00:00.000Z");

    page
      .list()
      .flush([
        draftRunPlain("2026-12-30T12:00:00.000Z", "01JTESTRUN00000000000000AB"),
        draftRunPlain("2026-12-30T09:00:00.000Z"),
      ]);
    page.render();

    expect(
      page
        .all("test-run")
        .map((run) => !!run.querySelector("[data-testid=test-run-outdated]")),
    ).toEqual([false, true]);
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
