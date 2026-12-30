import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { of } from "rxjs";
import {
  MAX_TEST_CASES,
  ProjectTestsComponent,
} from "src/app/project-tests/project-tests.component";
import { UI_DELAY } from "src/consts/ui";
import { ProjectManager } from "src/services/project.manager";
import { projectWith } from "../fixtures/models";
import {
  lockedAccessPlain,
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
const DRAFTS_URL = `/api/projects/${PROJECT_A_ID}/drafts`;
const LOCK = {
  createdBy: { _id: "admin" },
  createdAt: "2026-12-01T00:00:00.000Z",
};

/**
 * The Tests tab of the routed Project, with its first list request open and
 * its Test Runs answered with `runs`.
 */
async function setup({
  access,
  lock,
  runs = [],
  drafts = [],
  url = "/",
}: {
  access?: object;
  lock?: object;
  runs?: object[];
  drafts?: object[] | null;
  url?: string;
} = {}) {
  seedAuthorization(userPlain());
  configureAppTestingModule([{ path: "tests", children: [] }]);
  // pending edits of the Project are saved before a run starts
  vi.spyOn(TestBed.inject(ProjectManager), "flush").mockReturnValue(of(true));
  // the target of the runs comes from the URL's `?draft=`
  await TestBed.inject(Router).navigateByUrl(url);
  const fixture = TestBed.createComponent(ProjectTestsComponent);
  const project = projectWith(testedPipelinePlain(), {
    ...projectAPlain(),
    ...(access ? { access } : {}),
    ...(lock ? { lock } : {}),
  });
  setRouteInputs(fixture, { project });
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
  const draftsRequest = controller.expectOne(
    (r) => r.method === "GET" && r.url === DRAFTS_URL,
  );
  // null: the Drafts can't be read
  if (drafts) {
    draftsRequest.flush(drafts);
  } else {
    draftsRequest.flush("Boom", { status: 500, statusText: "Server Error" });
  }
  fixture.detectChanges();
  const [listed] = controller.match(
    (r) => r.method === "GET" && r.url === RUNS_URL,
  );
  listed?.flush(runs);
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
    /** The request that listed the runs. */
    listed,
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

const DRAFT = {
  _id: "user_owner/small-graph-v1",
  prefix: "user_owner",
  slug: "small-graph-v1",
  whatIsChanged: "Summaries are shorter",
  draftedBy: { _id: "user_owner" },
  draftedAt: "2026-12-30T09:00:00.000Z",
};

describe("ProjectTestsComponent", () => {
  it("lists the Project's cases with what each checks", async () => {
    vi.useFakeTimers();
    const page = await setup();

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
    const page = await setup();

    await page.answer(page.list, [testCasePlain({ checks: [] })]);

    expect(page.find("test-case-checks").textContent.trim()).toBe(
      "The launch ends without an error",
    );
  });

  it("explains what a test case is while there is none", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await page.answer(page.list, []);

    expect(page.find("test-cases-empty")).not.toBeNull();
    expect(page.find("test-cases")).toBeNull();
  });

  it("offers no new case once the Project holds the most it may", async () => {
    vi.useFakeTimers();
    const page = await setup();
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
    const page = await setup({ access: viewerAccessPlain() });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.names()).toEqual(["Cats summary"]);
    expect(page.find("test-case-new")).toBeNull();
    expect(page.find("test-case-delete")).toBeNull();
    expect(page.find("tests-locked-hint")).toBeNull();
  });

  it("lets a non-admin read and run the cases of a locked Project, and says why no more", async () => {
    vi.useFakeTimers();
    const page = await setup({ access: lockedAccessPlain(), lock: LOCK });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.names()).toEqual(["Cats summary"]);
    expect(page.find("test-case-new")).toBeNull();
    expect(page.find("test-case-delete")).toBeNull();
    expect(page.find("tests-locked-hint").textContent.trim()).toBe(
      "This project is locked: only an admin can change its tests.",
    );
    expect(page.find("test-run-all")).not.toBeNull();
    expect(page.find("test-case-run")).not.toBeNull();
  });

  it("lets an admin change the cases of a locked Project", async () => {
    vi.useFakeTimers();
    const page = await setup({
      access: { ...lockedAccessPlain(), editTests: true, remove: true },
      lock: LOCK,
    });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-case-new")).not.toBeNull();
    expect(page.find("test-case-delete")).not.toBeNull();
    expect(page.find("tests-locked-hint")).toBeNull();
  });

  it("shows a failed load in place of the list", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const page = await setup();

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
    const page = await setup({ runs: [newer, older] });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-case-verdict").textContent.trim()).toBe("Failed");
  });

  it("starts a run of every case, and of one case from its row", async () => {
    vi.useFakeTimers();
    const page = await setup();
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
    const page = await setup({ runs: [running] });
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

  it("offers no target while the Project has no Draft, and runs on the canvas", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-targets")).toBeNull();
    expect(page.listed.request.params.get("target")).toBe("canvas");
  });

  it("runs on the Draft the link names", async () => {
    vi.useFakeTimers();
    const page = await setup({
      drafts: [DRAFT],
      url: `/?draft=${DRAFT._id}`,
    });
    await page.answer(page.list, [testCasePlain()]);

    page.find("test-run-all").click();
    const start = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === RUNS_URL,
    );

    expect(page.find("test-target-draft").getAttribute("aria-current")).toBe(
      "true",
    );
    expect(page.find("test-target-draft").textContent.trim()).toBe(
      "Draft user_owner/small-graph-v1",
    );
    expect(page.listed.request.params.get("target")).toBe(`draft:${DRAFT._id}`);
    expect(start.request.body).toEqual({ draft: DRAFT._id });
  });

  it("runs nothing while the Draft the link names can't be read, and reads again", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const page = await setup({
      drafts: null,
      url: `/?draft=${DRAFT._id}`,
    });

    expect(page.find("test-target-error")).not.toBeNull();
    page.controller.expectNone((r) => r.url === RUNS_URL);

    page.find("test-target-retry").click();
    page.controller
      .expectOne((r) => r.method === "GET" && r.url === DRAFTS_URL)
      .flush([DRAFT]);
    page.fixture.detectChanges();
    const listed = page.controller.expectOne(
      (r) => r.method === "GET" && r.url === RUNS_URL,
    );

    expect(listed.request.params.get("target")).toBe(`draft:${DRAFT._id}`);
  });

  it("keeps the chosen Draft when a case is opened", async () => {
    vi.useFakeTimers();
    const page = await setup({
      drafts: [DRAFT],
      url: `/?draft=${DRAFT._id}`,
    });

    await page.answer(page.list, [testCasePlain()]);

    for (const link of ["test-case-new", "test-case-open"]) {
      expect(page.find(link).getAttribute("href")).toContain(
        "?draft=user_owner%2Fsmall-graph-v1",
      );
    }
  });

  it("runs on the canvas when the Draft the link names is gone", async () => {
    vi.useFakeTimers();
    const page = await setup({ drafts: [DRAFT], url: "/?draft=gone" });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-target-canvas").getAttribute("aria-current")).toBe(
      "true",
    );
    expect(page.listed.request.params.get("target")).toBe("canvas");
  });

  it("offers no run to whoever can't launch the Project", async () => {
    vi.useFakeTimers();
    const page = await setup({
      access: viewerAccessPlain(),
      runs: [testRunPlain()],
    });

    await page.answer(page.list, [testCasePlain()]);

    expect(page.find("test-run-all")).toBeNull();
    expect(page.find("test-case-run")).toBeNull();
    expect(page.find("test-case-verdict").textContent.trim()).toBe("Passed");
  });
});
