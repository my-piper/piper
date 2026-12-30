import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import {
  MAX_TEST_CASES,
  ProjectTestsComponent,
} from "src/app/project-tests/project-tests.component";
import { UI_DELAY } from "src/consts/ui";
import { ProjectManager } from "src/services/project.manager";
import { projectWith } from "../fixtures/models";
import {
  projectAPlain,
  PROJECT_A_ID,
  testCasePlain,
  testedPipelinePlain,
  testResultPlain,
  testRunPlain,
  userPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { setRouteInputs } from "../helpers/component";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

const CASES_URL = `/api/projects/${PROJECT_A_ID}/test-cases`;
const RUNS_URL = `/api/projects/${PROJECT_A_ID}/test-runs`;

/**
 * The Tests tab of the routed Project, with its first list request open and
 * its Test Runs answered with `runs`.
 */
function setup({
  access,
  runs = [],
}: { access?: object; runs?: object[] } = {}) {
  seedAuthorization(userPlain());
  configureAppTestingModule([{ path: "tests", children: [] }]);
  // pending edits of the Project are saved before a run starts
  vi.spyOn(TestBed.inject(ProjectManager), "flush").mockReturnValue(of(true));
  const fixture = TestBed.createComponent(ProjectTestsComponent);
  const project = projectWith(testedPipelinePlain(), {
    ...projectAPlain(),
    ...(access ? { access } : {}),
  });
  setRouteInputs(fixture, { project });
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
  controller
    .expectOne((r) => r.method === "GET" && r.url === RUNS_URL)
    .flush(runs);
  const element: HTMLElement = fixture.nativeElement;
  const find = (testid: string) =>
    element.querySelector<HTMLElement>(`[data-testid=${testid}]`);
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };

  return {
    fixture,
    controller,
    find,
    list: controller.expectOne(
      (r) => r.method === "GET" && r.url === CASES_URL,
    ),
    answer: async (list: TestRequest, page: object[]) => {
      list.flush(page);
      await settle();
    },
    settle,
    names: () =>
      Array.from(element.querySelectorAll("[data-testid=test-case-open]")).map(
        (a) => a.textContent.trim(),
      ),
  };
}

describe("ProjectTestsComponent", () => {
  it("lists the Project's cases with what each checks", async () => {
    vi.useFakeTimers();
    const page = setup();

    await page.answer(page.list, [testCasePlain()]);

    expect(page.list.request.params.get("limit")).toBe(String(MAX_TEST_CASES));
    expect(page.names()).toEqual(["Cats summary"]);
    expect(page.find("test-case-checks").textContent.trim()).toBe(
      "summary: contains, picture: is produced",
    );
    expect(page.find("test-case-new")).not.toBeNull();
    page.controller.verify();
  });

  it("says that a case without Checks only needs its launch to end well", async () => {
    vi.useFakeTimers();
    const page = setup();

    await page.answer(page.list, [testCasePlain({ checks: [] })]);

    expect(page.find("test-case-checks").textContent.trim()).toBe(
      "The launch ends without an error",
    );
  });

  it("explains what a test case is while there is none", async () => {
    vi.useFakeTimers();
    const page = setup();

    await page.answer(page.list, []);

    expect(page.find("test-cases-empty")).not.toBeNull();
    expect(page.find("test-cases")).toBeNull();
  });

  it("offers no new case once the Project holds the most it may", async () => {
    vi.useFakeTimers();
    const page = setup();
    const full = Array.from({ length: MAX_TEST_CASES }, (_, i) =>
      testCasePlain({
        _id: `01JTESTCASE00000000000${100 + i}`,
        name: `Case ${i}`,
      }),
    );

    await page.answer(page.list, full);

    expect(page.find("test-case-new")).toBeNull();
    expect(page.find("test-cases-full")).not.toBeNull();
  });

  it("lets whoever can't edit the Project only read the cases", async () => {
    vi.useFakeTimers();
    const page = setup({ access: viewerAccessPlain() });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.names()).toEqual(["Cats summary"]);
    expect(page.find("test-case-new")).toBeNull();
    expect(page.find("test-case-delete")).toBeNull();
  });

  it("shows a failed load in place of the list", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const page = setup();

    page.list.flush(
      { message: "Boom" },
      { status: 500, statusText: "Server Error" },
    );
    await page.settle();

    expect(page.find("test-cases-error")).not.toBeNull();
    expect(page.find("test-cases")).toBeNull();
  });

  it("shows each case's verdict in the latest run that had it", async () => {
    vi.useFakeTimers();
    const older = testRunPlain({ _id: "01JTESTRUN00000000000000AA" });
    const newer = testRunPlain({
      _id: "01JTESTRUN00000000000000AB",
      status: "failed",
      results: [testResultPlain({ status: "failed" })],
    });
    const page = setup({ runs: [newer, older] });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-case-verdict").textContent.trim()).toBe("Failed");
  });

  it("starts a run of every case, and of one case from its row", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.answer(page.list, [testCasePlain()]);

    page.find("test-run-all").click();
    const all = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === RUNS_URL,
    );
    all.flush(testRunPlain());
    page.fixture.detectChanges();
    page.find("test-case-run").click();
    const one = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === RUNS_URL,
    );

    expect(all.request.body).toEqual({});
    expect(one.request.body).toEqual({ case: testCasePlain()["_id"] });
  });

  it("offers Stop in place of Run all while a run is running", async () => {
    vi.useFakeTimers();
    const running = testRunPlain({
      status: "running",
      finishedAt: undefined,
      results: [testResultPlain({ status: "running" })],
    });
    const page = setup({ runs: [running] });
    await page.answer(page.list, [testCasePlain()]);

    page.find("test-run-stop").click();
    const stop = page.controller.expectOne(
      (r) =>
        r.method === "POST" && r.url === `${RUNS_URL}/${running["_id"]}/stop`,
    );
    stop.flush(testRunPlain({ ...running, status: "stopped" }));
    page.fixture.detectChanges();

    expect(page.find("test-run-all")).not.toBeNull();
    expect(page.find("test-run-stop")).toBeNull();
    expect(page.find("test-case-run").hasAttribute("disabled")).toBe(false);
  });

  it("offers no run to whoever can't launch the Project", async () => {
    vi.useFakeTimers();
    const page = setup({
      access: viewerAccessPlain(),
      runs: [testRunPlain()],
    });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-run-all")).toBeNull();
    expect(page.find("test-case-run")).toBeNull();
    expect(page.find("test-case-verdict").textContent.trim()).toBe("Passed");
  });
});
