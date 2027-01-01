import { HttpParams, provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { provideTaiga, TuiRoot } from "@taiga-ui/core";
import {
  DeployVersionsComponent,
  sameSockets,
} from "src/app/deploy-versions/deploy-versions.component";
import { Project, ProjectAccess } from "src/models/project";
import { toInstance } from "src/utils/models";
import { deploysPlain } from "../fixtures/launch-results";
import { projectA } from "../fixtures/models";
import {
  adminAccessPlain,
  lockedAccessPlain,
  Plain,
  PROJECT_A_ID,
  userPlain,
  UserKind,
} from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { provideSocketDouble } from "../helpers/socket";
import {
  dialogButton,
  isLoading,
  openDialog,
  popupRoot,
} from "../helpers/taiga";

/**
 * Wire contracts (ADR 0023):
 * - GET /api/projects/:project/deploys?deploy=&cursor=&limit=: a page of `limit`
 *   versions, newest first; the cursor is the last row's `_id`, an empty
 *   page is the end (backend/api/projects/deploys/list.ts)
 * - POST /api/projects/:project/deploys/:deploy/current: 204; a locked
 *   Project's non-admin 403, a version not kept 404
 * - DELETE /api/projects/:project/deploys/:deploy: 204; the current one 409
 * - GET /api/projects/:project/deploys/:deploy/sockets and
 *   GET /api/deploys/[:prefix/]:slug/sockets: a version's and the current
 *   version's inputs and outputs
 * - DELETE /api/deploys/[:prefix/]:slug removes the address with all its
 *   versions
 */
const UI_DELAY = 250;
const DEPLOYS_URL = `/api/projects/${PROJECT_A_ID}/deploys`;
const OLD = "user_owner_small-graph-v1_old";

function version(n: number, extra: Plain = {}): Plain {
  return {
    _id: `v${String(n).padStart(23, "0")}`,
    prefix: "user_owner",
    slug: "many",
    version: n,
    current: false,
    deployedAt: "2026-03-01T10:00:00.000Z",
    ...extra,
  };
}

/** A locked Project as the backend sends it to this user. */
function lockedProject(user: UserKind = "owner"): Project {
  const project = projectA();
  project.access = toInstance(
    user === "admin" ? adminAccessPlain() : lockedAccessPlain(),
    ProjectAccess,
  );
  return project;
}

describe("DeployVersionsComponent", () => {
  let fixture: ComponentFixture<DeployVersionsComponent>;
  let root: ComponentFixture<TuiRoot>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup({
    user = "owner",
    project = projectA(),
  }: { user?: UserKind; project?: Project } = {}) {
    seedAuthorization(userPlain(user));
    TestBed.configureTestingModule({
      imports: [DeployVersionsComponent],
      providers: [
        provideTaiga(),
        provideTestConfig(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideSocketDouble(),
      ],
    });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DeployVersionsComponent);
    fixture.componentRef.setInput("project", project);
    element = fixture.nativeElement;
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
    root = popupRoot();
  }

  /** Matches a page request with exactly these query params. */
  function page(filter: Record<string, string> = {}) {
    const params: Record<string, string> = { limit: "20", ...filter };
    return (r: { url: string; params: HttpParams }) =>
      r.url === DEPLOYS_URL &&
      r.params.keys().length === Object.keys(params).length &&
      Object.entries(params).every(([k, v]) => String(r.params.get(k)) === v);
  }

  /** Answers the pending page request, then lets the UI delay pass. */
  async function answer(
    rows: Plain[] = deploysPlain(),
    params: Record<string, string> = {},
  ) {
    fixture.detectChanges();
    const request = controller.expectOne(page(params));
    request.flush(rows);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    return request;
  }

  function rows(): HTMLElement[] {
    return Array.from(
      element.querySelectorAll<HTMLElement>("[data-testid=deploy-version]"),
    );
  }

  function cells(): string[][] {
    return rows().map((row) =>
      Array.from(row.querySelectorAll("td"))
        .slice(0, 5)
        .map((td) => td.textContent.replace(/\s+/g, " ").trim()),
    );
  }

  function button(row: number, testid: string): HTMLButtonElement | null {
    return rows()[row].querySelector(`[data-testid=${testid}]`);
  }

  function click(row: number, testid: string) {
    button(row, testid).click();
    fixture.detectChanges();
    root.detectChanges();
  }

  function choose(label: string) {
    dialogButton(label).click();
    root.detectChanges();
    fixture.detectChanges();
  }

  /** Answers the two sockets requests of a Make current. */
  function sockets(versionPlain: Plain, currentPlain: Plain) {
    controller.expectOne(`${DEPLOYS_URL}/${OLD}/sockets`).flush(versionPlain);
    controller
      .expectOne("/api/deploys/user_owner/small-graph-v1/sockets")
      .flush(currentPlain);
    root.detectChanges();
  }

  afterEach(() => controller.verify());

  it("lists every version newest first, the current ones marked", async () => {
    vi.useFakeTimers();
    setup();

    await answer();

    expect(cells()).toEqual([
      [
        "2",
        expect.stringMatching(/^Current ?since .+ by Olga Owner$/),
        "user_owner/small-graph-v1",
        "Summaries are shorter and in English",
        expect.stringMatching(/Olga Owner$/),
      ],
      [
        "1",
        expect.stringMatching(/^Current ?since /),
        "global-graph",
        "—",
        expect.any(String),
      ],
      [
        "1",
        "",
        "user_owner/small-graph-v1",
        "The first summaries",
        expect.any(String),
      ],
    ]);
  });

  it.each([
    {
      tests: { status: "passed", passed: 3, total: 3 },
      shown: "Tests: 3/3 passed",
    },
    {
      tests: { status: "failed", passed: 1, total: 3, override: true },
      shown: "Published by override, tests: failed (1/3 passed)",
    },
    {
      tests: { status: "not-run", override: true },
      shown: "Published by override, tests: not run",
    },
  ])(
    "says what the tests said at publish: $shown",
    async ({ tests, shown }) => {
      vi.useFakeTimers();
      setup();

      await answer([{ ...deploysPlain()[0], tests }, deploysPlain()[1]]);
      const said = Array.from(
        element.querySelectorAll("[data-testid=version-tests]"),
      ).map((e) => e.textContent.trim());

      expect(said).toEqual([shown]);
    },
  );

  it("offers Calls and Delete deploy on current rows, Make current and Delete version on the others", async () => {
    vi.useFakeTimers();
    setup();
    await answer();

    const offered = rows().map((row) =>
      Array.from(row.querySelectorAll("td.actions [data-testid]")).map((b) =>
        b.getAttribute("data-testid"),
      ),
    );

    expect(offered).toEqual([
      ["deploy-calls", "remove-address"],
      ["deploy-calls", "remove-address"],
      ["make-current", "delete-version"],
    ]);
  });

  it("links a current row to its calls among the Project's launches", async () => {
    vi.useFakeTimers();
    setup();
    await answer();

    const links = Array.from(
      element.querySelectorAll<HTMLAnchorElement>("[data-testid=deploy-calls]"),
    ).map((a) => a.getAttribute("href"));

    expect(links).toEqual([
      `/projects/${PROJECT_A_ID}/launches/deploy/user_owner/small-graph-v1`,
      `/projects/${PROJECT_A_ID}/launches/deploy/global-graph`,
    ]);
  });

  it("says so when there are no deploys", async () => {
    vi.useFakeTimers();
    setup();

    await answer([]);

    expect(element.querySelector("tr.empty").textContent.trim()).toBe(
      "No deploys yet",
    );
  });

  it("filters by address", async () => {
    vi.useFakeTimers();
    setup();
    await answer();
    const filter = element.querySelector<HTMLInputElement>(
      "[data-testid=deploys-filter]",
    );

    filter.value = "user_owner/small-graph-v1";
    filter.dispatchEvent(new Event("input"));
    await vi.advanceTimersByTimeAsync(300);
    const request = await answer([deploysPlain()[0], deploysPlain()[2]], {
      deploy: "user_owner/small-graph-v1",
    });

    expect(request.request.params.get("deploy")).toBe(
      "user_owner/small-graph-v1",
    );
    expect(rows().length).toBe(2);
  });

  it("pages by the last row's _id until a short page", async () => {
    vi.useFakeTimers();
    setup();
    const first = Array.from({ length: 20 }, (_, i) => version(30 - i));
    await answer(first);

    const more = element.querySelector<HTMLButtonElement>(
      "[data-testid=deploys-more]",
    );
    more.click();
    const request = await answer([version(10), version(9)], {
      cursor: first[19]["_id"] as string,
    });

    expect(request.request.params.get("cursor")).toBe(first[19]["_id"]);
    expect(rows().length).toBe(22);
    expect(element.querySelector("[data-testid=deploys-more]")).toBeNull();
  });

  describe("Make current", () => {
    const same = { inputs: { text: { type: "string" } }, outputs: {} };

    it("makes a version current after confirming and lists the versions again", async () => {
      vi.useFakeTimers();
      setup();
      await answer();

      click(2, "make-current");
      sockets(same, same);
      const content = openDialog().textContent;
      choose("Make current");
      const request = controller.expectOne(`${DEPLOYS_URL}/${OLD}/current`);
      request.flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await answer();

      expect(request.request.method).toBe("POST");
      expect(content).toContain("Make version 1 current?");
      expect(content).toContain(
        "Deploy «user_owner/small-graph-v1» will answer with version 1.",
      );
      expect(content).not.toContain("Deploy Nodes");
    });

    it("warns when the version's inputs or outputs differ from the current one's", async () => {
      vi.useFakeTimers();
      setup();
      await answer();

      click(2, "make-current");
      sockets(same, { ...same, outputs: { result: { type: "json" } } });
      const content = openDialog().textContent;
      choose("Cancel");

      expect(content).toContain(
        "refresh the Deploy Nodes that use this address",
      );
      expect(isLoading(button(2, "make-current"))).toBe(false);
    });

    it("is hidden from a non-admin on a locked Project", async () => {
      vi.useFakeTimers();
      setup({ project: lockedProject() });
      await answer();

      expect(button(2, "make-current")).toBeNull();
      expect(button(2, "delete-version")).not.toBeNull();
    });

    it("is offered to an admin on a locked Project", async () => {
      vi.useFakeTimers();
      setup({ user: "admin", project: lockedProject("admin") });
      await answer();

      expect(button(2, "make-current")).not.toBeNull();
    });

    it("shows a refusal and lists the versions again", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 403");
      setup();
      await answer();

      click(2, "make-current");
      sockets(same, same);
      choose("Make current");
      controller
        .expectOne(`${DEPLOYS_URL}/${OLD}/current`)
        .flush(
          "This project is locked: only an admin can deploy it, delete its live deploys or delete the project",
          {
            status: 403,
            statusText: "Forbidden",
          },
        );
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await answer();
      root.detectChanges();

      expect(document.body.textContent).toContain(
        "This project is locked: only an admin can deploy it, delete its live deploys or delete the project",
      );
    });
  });

  describe("Delete version", () => {
    it("deletes a version after confirming", async () => {
      vi.useFakeTimers();
      setup();
      await answer();

      click(2, "delete-version");
      const content = openDialog().textContent;
      choose("Delete");
      const request: TestRequest = controller.expectOne(
        `${DEPLOYS_URL}/${OLD}`,
      );
      request.flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await answer(deploysPlain().slice(0, 2));

      expect(request.request.method).toBe("DELETE");
      expect(content).toContain(
        "Version 1 of «user_owner/small-graph-v1» will be deleted.",
      );
      expect(rows().length).toBe(2);
    });

    it("asks a non-admin on a locked Project as usual: the live API stays", async () => {
      vi.useFakeTimers();
      setup({ project: lockedProject() });
      await answer();

      click(2, "delete-version");
      const content = openDialog().textContent;
      choose("Cancel");

      expect(content).toContain("Delete version?");
    });
  });

  describe("Delete deploy", () => {
    it("counts the address's versions, asks, then removes it through its prefix/slug route", async () => {
      vi.useFakeTimers();
      setup();
      await answer();

      click(0, "remove-address");
      controller
        .expectOne(page({ deploy: "user_owner/small-graph-v1", limit: "100" }))
        .flush([deploysPlain()[0], deploysPlain()[2]]);
      root.detectChanges();
      const content = openDialog().textContent;
      const waiting = isLoading(button(0, "remove-address"));
      choose("Delete");
      const request = controller.expectOne(
        "/api/deploys/user_owner/small-graph-v1",
      );
      fixture.detectChanges();
      const busy = isLoading(button(0, "remove-address"));
      request.flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await answer([deploysPlain()[1]]);

      expect(content).toContain("Delete deploy?");
      expect(content).toContain(
        "Deploy «user_owner/small-graph-v1» will be deleted with its 2 versions, and its API will stop answering.",
      );
      expect(waiting).toBe(false);
      expect(busy).toBe(true);
      expect(request.request.method).toBe("DELETE");
      expect(rows().length).toBe(1);
    });

    it("is hidden from a non-admin on a locked Project", async () => {
      vi.useFakeTimers();
      setup({ project: lockedProject() });
      await answer();

      expect(button(0, "remove-address")).toBeNull();
      expect(button(0, "deploy-calls")).not.toBeNull();
    });

    it("asks an admin on a locked Project as usual", async () => {
      vi.useFakeTimers();
      setup({ user: "admin", project: lockedProject("admin") });
      await answer();

      click(1, "remove-address");
      controller
        .expectOne(page({ deploy: "global-graph", limit: "100" }))
        .flush([deploysPlain()[1]]);
      root.detectChanges();
      const content = openDialog().textContent;
      choose("Cancel");

      expect(content).toContain("Delete deploy?");
    });

    it("removes an address without prefix through its slug route", async () => {
      vi.useFakeTimers();
      setup({ user: "admin" });
      await answer();

      click(1, "remove-address");
      controller
        .expectOne(page({ deploy: "global-graph", limit: "100" }))
        .flush([deploysPlain()[1]]);
      root.detectChanges();
      const content = openDialog().textContent;
      choose("Delete");
      controller.expectOne("/api/deploys/global-graph").flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await answer([]);

      expect(content).toContain(
        "Deploy «global-graph» will be deleted and its API will stop answering.",
      );
    });

    it("keeps the deploy on Cancel", async () => {
      vi.useFakeTimers();
      setup();
      await answer();

      click(1, "remove-address");
      controller
        .expectOne(page({ deploy: "global-graph", limit: "100" }))
        .flush([deploysPlain()[1]]);
      root.detectChanges();
      choose("Cancel");

      expect(rows().length).toBe(3);
      expect(isLoading(button(1, "remove-address"))).toBe(false);
    });
  });
});

describe("sameSockets", () => {
  it("compares inputs and outputs whatever their key order", () => {
    const a = { inputs: { a: { type: "string" }, b: { type: "integer" } } };
    const b = { inputs: { b: { type: "integer" }, a: { type: "string" } } };

    expect(sameSockets(a, b)).toBe(true);
    expect(sameSockets(a, { ...b, outputs: { x: { type: "json" } } })).toBe(
      false,
    );
  });
});
