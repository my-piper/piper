import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import {
  MAX_TEST_CASES,
  ProjectTestsComponent,
} from "src/app/project-tests/project-tests.component";
import { UI_DELAY } from "src/consts/ui";
import { projectWith } from "../fixtures/models";
import {
  projectAPlain,
  PROJECT_A_ID,
  testCasePlain,
  testedPipelinePlain,
  userPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { setRouteInputs } from "../helpers/component";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

const CASES_URL = `/api/projects/${PROJECT_A_ID}/test-cases`;

/** The Tests tab of the routed Project, with its first list request open. */
function setup({ access }: { access?: object } = {}) {
  seedAuthorization(userPlain());
  configureAppTestingModule([{ path: "tests", children: [] }]);
  const fixture = TestBed.createComponent(ProjectTestsComponent);
  const project = projectWith(testedPipelinePlain(), {
    ...projectAPlain(),
    ...(access ? { access } : {}),
  });
  setRouteInputs(fixture, { project });
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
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
});
