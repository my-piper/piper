import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Type } from "@angular/core";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { userEvent } from "vitest/browser";
import { ImportProjectComponent } from "src/app/projects/import/import-project.component";
import {
  PAGE_SIZE,
  ProjectsComponent,
} from "src/app/projects/projects.component";
import {
  launchPlain,
  PROJECT_A_ID,
  projectAPlain,
  projectBPlain,
  TEAM_ID,
  teamPlain,
  userPlain,
  UserKind,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";
import { typeInto } from "../helpers/editor-stubs";
import {
  dialogButton,
  openDialog,
  optionLabels,
  selectByLabel,
} from "../helpers/taiga";

/**
 * GET /api/projects/tags/available lists tags of the user's own projects and
 * GET /api/projects?tags=… returns projects having all of them
 * (backend/api/projects/tags/list-available-tags.ts, backend/api/projects/list.ts).
 * GET /api/projects/groups/counts counts the user's own projects per group and
 * GET /api/projects?group=… returns projects of that group while
 * GET /api/projects?ungrouped=true returns projects outside any group
 * (backend/api/projects/groups/list-group-counts.ts).
 * GET /api/projects/stats?projects=… summarises the last 24 hours of runs per
 * visible project (backend/api/projects/stats/list-projects-stats.ts).
 * GET /api/teams lists the user's Teams for the team filter and
 * GET /api/projects?team=<id|personal> returns one Team's or personal projects.
 * GET /api/projects?limit=<n>&cursor=<c> answers a page of at most n projects
 * older than the cursor; a page shorter than n is the last one (ADR 0028).
 */
const UI_DELAY = 250;

function taggedProject() {
  return { ...projectAPlain(), tags: ["image", "video"], group: "Marketing" };
}

/** A full page of the root list: PAGE_SIZE projects, the last with `cursor`. */
function fullPage(cursor: string) {
  return Array.from({ length: PAGE_SIZE }, (_, i) => ({
    ...projectAPlain(),
    _id: `project_page_${cursor}_${i}`,
    title: `Project ${cursor} ${i}`,
    cursor: i === PAGE_SIZE - 1 ? cursor : `${cursor}_${i}`,
  }));
}

describe("ProjectsComponent tags and groups", () => {
  let fixture: ComponentFixture<AppComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function expectList(): TestRequest {
    return controller.expectOne((r) => r.url === "/api/projects");
  }

  async function answer(list: TestRequest, projects: object[]) {
    list.flush(projects);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  }

  /** Renders the projects page inside the real app root, where Taiga popups live. */
  async function mount(
    tags: string[],
    counts: object[],
    url = "/projects",
    importPage: Type<unknown> = OutletStubComponent,
    user: UserKind = "owner",
    teams: object[] = [],
    tagColors: object[] = [],
  ) {
    seedAuthorization(userPlain(user));
    configureAppTestingModule(
      [
        { path: "", component: OutletStubComponent },
        {
          path: "projects",
          component: ProjectsComponent,
          children: [{ path: "import", component: importPage }],
        },
      ],
      // the team filter renders only for a user in a Team
      { nativeSelect: teams.length > 0 },
    );
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AppComponent);
    TestBed.inject(Router).navigateByUrl(url);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    element = fixture.debugElement.query(By.directive(ProjectsComponent))
      .nativeElement as HTMLElement;
    controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
    controller.expectOne("/api/projects/tags/available").flush(tags);
    controller.expectOne("/api/projects/groups/counts").flush(counts);
    controller.expectOne("/api/teams").flush(teams);
    fixture.detectChanges();
    // the tag chips load the colours editors set by hand, once
    controller
      .match("/api/projects/tags/colors")
      .forEach((r) => r.flush(tagColors));
    fixture.detectChanges();
  }

  async function setup() {
    await mount(
      ["image", "video"],
      [
        { group: "Marketing", count: 1 },
        { group: "Sales", count: 3 },
      ],
    );
    const list = expectList();
    await answer(list, [taggedProject()]);
    return list;
  }

  /** Clicks a row's Delete; the confirmation opens and stays open. */
  async function clickDelete(row: number) {
    const rows = element.querySelectorAll("tbody tr:not(.folder)");
    rows[row].querySelector<HTMLButtonElement>("button.delete").click();
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  }

  async function confirmDialog(label: "Delete" | "Cancel") {
    dialogButton(label).click();
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
  }

  async function deleteRow(row: number) {
    await clickDelete(row);
    await confirmDialog("Delete");
  }

  function tagChips(): HTMLButtonElement[] {
    return Array.from(element.querySelectorAll(".filter-tags button[tuiChip]"));
  }

  function pressed(chips: HTMLButtonElement[]): boolean[] {
    return chips.map((c) => c.getAttribute("aria-pressed") === "true");
  }

  function expectStats(): TestRequest[] {
    return controller.match((r) => r.url === "/api/projects/stats");
  }

  afterEach(() => {
    // every loaded page asks for its run stats
    expectStats();
    // a page whose tags render only with its rows loads their colours then
    controller.match("/api/projects/tags/colors").forEach((r) => r.flush([]));
    controller.verify();
  });

  it("lists available tags without filtering initially", async () => {
    vi.useFakeTimers();
    const list = await setup();

    expect(tagChips().map((c) => c.textContent.trim())).toEqual([
      "image",
      "video",
    ]);
    expect(list.request.params.has("tags")).toBe(false);
    fixture.destroy();
  });

  it("filters by every selected tag chip", async () => {
    vi.useFakeTimers();
    await setup();

    tagChips()[0].click();
    await answer(expectList(), [taggedProject()]);
    tagChips()[1].click();
    const list = expectList();
    await answer(list, [taggedProject()]);

    expect(list.request.params.getAll("tags")).toEqual(["image", "video"]);
    expect(pressed(tagChips())).toEqual([true, true]);
    fixture.destroy();
  });

  it("sends a Localized Text tag fully encoded", async () => {
    vi.useFakeTimers();
    const tag = "en=Computer Vision;ru=Компьютерное зрение";
    await mount([tag], []);
    await answer(expectList(), [taggedProject()]);

    tagChips()[0].click();
    const list = expectList();
    await answer(list, []);

    expect(list.request.params.getAll("tags")).toEqual([tag]);
    expect(list.request.urlWithParams).toContain(
      `tags=${encodeURIComponent(tag)}`,
    );
    fixture.destroy();
  });

  it("toggles the filter from a project row tag", async () => {
    vi.useFakeTimers();
    await setup();
    const rowTag = (): HTMLButtonElement =>
      element.querySelector("td button[tuiChip]:not(.group)");

    rowTag().click();
    const selected = expectList();
    await answer(selected, [taggedProject()]);
    rowTag().click();
    const cleared = expectList();
    await answer(cleared, [taggedProject()]);

    expect(selected.request.params.getAll("tags")).toEqual(["image"]);
    expect(cleared.request.params.has("tags")).toBe(false);
    fixture.destroy();
  });

  it("colours a tag the same in the filter and in a project row", async () => {
    vi.useFakeTimers();
    await setup();

    const [image, video] = tagChips();
    const rowTag = element.querySelector<HTMLElement>(
      "td button[tuiChip]:not(.group)",
    );
    const color = (e: HTMLElement) =>
      e.style.getPropertyValue("--app-tag-color");

    expect(rowTag.textContent.trim()).toBe("image");
    expect(color(rowTag)).toBe(color(image));
    expect(color(image)).not.toBe(color(video));
    fixture.destroy();
  });

  it("colours a tag by the colour an editor set, in the filter and in a row", async () => {
    vi.useFakeTimers();
    await mount(
      ["image", "video"],
      [],
      "/projects",
      OutletStubComponent,
      "owner",
      [],
      [{ tag: "image", color: "teal" }],
    );
    await answer(expectList(), [taggedProject()]);

    const [image, video] = tagChips();
    const rowTag = element.querySelector<HTMLElement>(
      "td button[tuiChip]:not(.group)",
    );

    expect(image.getAttribute("data-tag-color")).toBe("teal");
    expect(image.style.getPropertyValue("--app-tag-color")).toBe("");
    expect(rowTag.getAttribute("data-tag-color")).toBe("teal");
    expect(video.getAttribute("data-tag-color")).toBeNull();
    expect(video.style.getPropertyValue("--app-tag-color")).not.toBe("");
    fixture.destroy();
  });

  it.each([
    { user: "owner" as const, shown: false },
    { user: "editor" as const, shown: true },
    { user: "admin" as const, shown: true },
  ])("offers tag colours to $user: $shown", async ({ user, shown }) => {
    vi.useFakeTimers();
    await mount(["image"], [], "/projects", OutletStubComponent, user);
    await answer(expectList(), []);

    const button = element.querySelector(".filter-tags button.tag-colors");

    expect(!!button).toBe(shown);
    fixture.destroy();
  });

  it("makes the tag colours button as tall as the tag chips", async () => {
    vi.useFakeTimers();
    await mount(["image"], [], "/projects", OutletStubComponent, "editor");
    await answer(expectList(), []);

    const [chip] = tagChips();
    const button = element.querySelector<HTMLElement>(
      ".filter-tags button.tag-colors",
    );

    // global styles are not loaded here, so compare the size both take their
    // height from (`--tui-height-*` in src/styles/sizes.scss)
    expect(button.getAttribute("data-size")).toBe(
      chip.getAttribute("data-size"),
    );
    fixture.destroy();
  });

  it("lets an editor pick a tag's colour and give it back its automatic one", async () => {
    vi.useFakeTimers();
    await mount(
      ["image", "video"],
      [],
      "/projects",
      OutletStubComponent,
      "editor",
    );
    await answer(expectList(), []);

    element
      .querySelector<HTMLButtonElement>(".filter-tags button.tag-colors")
      .click();
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    const swatch = (tag: string, color: string) =>
      openDialog()
        .querySelector(`[role="radiogroup"][aria-label="${tag}"]`)
        .querySelector<HTMLButtonElement>(`[data-tag-color="${color}"]`);
    swatch("video", "blue").click();
    const put = controller.expectOne(
      (r) => r.method === "PUT" && r.url === "/api/projects/tags/colors",
    );
    put.flush({ tag: "video", color: "blue" });
    fixture.detectChanges();

    expect(put.request.body).toEqual({ tag: "video", color: "blue" });
    expect(tagChips()[1].getAttribute("data-tag-color")).toBe("blue");

    openDialog()
      .querySelector<HTMLButtonElement>(
        '[role="radiogroup"][aria-label="video"] button.automatic',
      )
      .click();
    const reset = controller.expectOne(
      (r) => r.method === "PUT" && r.url === "/api/projects/tags/colors",
    );
    reset.flush({ tag: "video", color: null });
    fixture.detectChanges();

    expect(reset.request.body).toEqual({ tag: "video", color: null });
    expect(tagChips()[1].getAttribute("data-tag-color")).toBeNull();
    fixture.destroy();
  });

  it("shows no column-name tooltip over a project row", async () => {
    vi.useFakeTimers();
    await setup();

    const cells = Array.from(
      element.querySelectorAll(
        "tbody tr:not(.folder) :is(td.title, td.created, td.updated)",
      ),
    );

    expect(cells.length).toBe(3);
    expect(cells.map((c) => c.getAttribute("title"))).toEqual([
      null,
      null,
      null,
    ]);
    fixture.destroy();
  });

  it("filters by the tags of the link it was opened with", async () => {
    vi.useFakeTimers();
    await mount(
      ["image", "video"],
      [],
      "/projects?tag=image&tag=gone&tag=image&tag=",
    );

    const list = expectList();
    await answer(list, []);

    expect(list.request.params.getAll("tags")).toEqual(["image", "gone"]);
    expect(tagChips().map((c) => c.textContent.trim())).toEqual([
      "image",
      "video",
      "gone",
    ]);
    expect(pressed(tagChips())).toEqual([true, false, true]);
    fixture.destroy();
  });

  it("opens the import page without dropping the selected tags", async () => {
    vi.useFakeTimers();
    await mount(
      ["image"],
      [],
      "/projects?tag=image",
      OutletStubComponent,
      "admin",
    );
    await answer(expectList(), []);

    const link = Array.from(element.querySelectorAll("a")).find(
      (a) => a.textContent.trim() === "Import",
    );

    expect(link.getAttribute("href")).toBe("/projects/import?tag=image");
    fixture.destroy();
  });

  it("follows the tags of a link that opens it again", async () => {
    vi.useFakeTimers();
    await mount(["image", "video"], [], "/projects?tag=image");
    await answer(expectList(), []);
    const router = TestBed.inject(Router);

    router.navigateByUrl("/projects?tag=video");
    await vi.advanceTimersByTimeAsync(0);
    const other = expectList();
    await answer(other, []);
    router.navigateByUrl("/projects");
    await vi.advanceTimersByTimeAsync(0);
    const cleared = expectList();
    await answer(cleared, []);

    expect(other.request.params.getAll("tags")).toEqual(["video"]);
    expect(cleared.request.params.has("tags")).toBe(false);
    expect(pressed(tagChips())).toEqual([false, false]);
    fixture.destroy();
  });

  it("keeps the selected tags in the URL", async () => {
    vi.useFakeTimers();
    await mount(["image", "video"], [], "/projects?folder=Marketing");
    await answer(expectList(), []);
    const router = TestBed.inject(Router);

    tagChips()[0].click();
    await vi.advanceTimersByTimeAsync(0);
    await answer(expectList(), []);
    const selected = router.url;
    tagChips()[1].click();
    await vi.advanceTimersByTimeAsync(0);
    await answer(expectList(), []);
    const both = router.url;
    tagChips()[0].click();
    tagChips()[1].click();
    await vi.advanceTimersByTimeAsync(0);
    controller.match((r) => r.url === "/api/projects");

    expect(selected).toBe("/projects?folder=Marketing&tag=image");
    expect(both).toBe("/projects?folder=Marketing&tag=image&tag=video");
    expect(router.url).toBe("/projects?folder=Marketing");
    fixture.destroy();
  });

  it("deletes a project with its row button after the confirmation", async () => {
    vi.useFakeTimers();
    await setup();
    const rows = () => element.querySelectorAll("tbody tr:not(.folder)");

    await clickDelete(0);
    controller.expectNone(`/api/projects/${PROJECT_A_ID}`);
    const question = openDialog().textContent;
    await confirmDialog("Delete");
    const request = controller.expectOne(`/api/projects/${PROJECT_A_ID}`);
    request.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(question).toContain("Delete project?");
    expect(question).toContain("«Project A» will be deleted");
    expect(request.request.method).toBe("DELETE");
    expect(rows().length).toBe(0);
    fixture.destroy();
  });

  for (const { user, deletable } of [
    { user: "owner" as UserKind, deletable: false },
    { user: "admin" as UserKind, deletable: true },
  ]) {
    it(`marks a locked project; ${user} may delete it: ${deletable}`, async () => {
      vi.useFakeTimers();
      await mount([], [], "/projects", OutletStubComponent, user);
      await answer(expectList(), [
        {
          ...projectAPlain(),
          lock: {
            createdBy: { _id: "admin-user", name: "Ada" },
            createdAt: "2025-02-01T00:00:00.000Z",
          },
        },
      ]);
      const row = element.querySelector("tbody tr:not(.folder)");
      const badge = row.querySelector("[data-testid=lock-badge]");
      const remove = row.querySelector<HTMLButtonElement>("button.delete");

      expect(badge.getAttribute("title")).toContain("Locked by Ada");
      expect(remove.disabled).toBe(!deletable);
      fixture.destroy();
    });
  }

  it("keeps the project when the deletion is cancelled", async () => {
    vi.useFakeTimers();
    await setup();

    await clickDelete(0);
    await confirmDialog("Cancel");

    controller.expectNone(`/api/projects/${PROJECT_A_ID}`);
    expect(element.querySelectorAll("tbody tr:not(.folder)").length).toBe(1);
    fixture.destroy();
  });

  it("keeps the project and shows an alert when deleting fails", async () => {
    vi.useFakeTimers();
    await setup();
    expectConsoleError("Process HTTP error 404");

    await deleteRow(0);
    controller
      .expectOne(`/api/projects/${PROJECT_A_ID}`)
      .flush("Not found", { status: 404, statusText: "Not Found" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(element.querySelectorAll("tbody tr:not(.folder)").length).toBe(1);
    expect(element.querySelector("[role=alert]").textContent).toContain(
      "Not found",
    );
    fixture.destroy();
  });

  it("lists folders with counts above root projects", async () => {
    vi.useFakeTimers();
    const list = await setup();

    const folders = element.querySelectorAll("tr.folder");
    expect(
      Array.from(folders).map((f) => [
        f.querySelector(".name").textContent.trim(),
        f.querySelector(".count").textContent.trim(),
      ]),
    ).toEqual([
      ["Marketing", "1"],
      ["Sales", "3"],
    ]);
    expect(list.request.params.get("ungrouped")).toBe("true");
    expect(list.request.params.has("group")).toBe(false);
    fixture.destroy();
  });

  it("expands a folder in place and pages through it", async () => {
    vi.useFakeTimers();
    await setup();
    const toggle = (): HTMLButtonElement =>
      element.querySelectorAll<HTMLButtonElement>("button.folder")[1];

    toggle().click();
    const opened = expectList();
    await answer(opened, [
      { ...projectAPlain(), group: "Sales", cursor: "c1" },
    ]);
    const nested = element.querySelectorAll("tr.nested:not(.more)").length;
    element.querySelector<HTMLButtonElement>("tr.more button").click();
    const more = expectList();
    await answer(more, []);
    const moreAfterEmpty = element.querySelectorAll("tr.more").length;
    toggle().click();
    fixture.detectChanges();

    expect(opened.request.params.get("group")).toBe("Sales");
    expect(opened.request.params.has("ungrouped")).toBe(false);
    expect(nested).toBe(1);
    expect(more.request.params.get("cursor")).toBe("c1");
    expect(moreAfterEmpty).toBe(0);
    expect(element.querySelectorAll("tr.nested").length).toBe(0);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    fixture.destroy();
  });

  it("searches across folders and reveals a result in its folder", async () => {
    vi.useFakeTimers();
    await setup();
    const [tag] = tagChips();

    tag.click();
    const found = expectList();
    await answer(found, [taggedProject()]);
    const folders = element.querySelectorAll("tr.folder").length;
    const rowGroup =
      element.querySelector<HTMLButtonElement>("td button.group");
    const groupText = rowGroup.textContent.trim();
    rowGroup.click();
    const root = controller.expectOne(
      (r) => r.url === "/api/projects" && r.params.has("ungrouped"),
    );
    const opened = controller.expectOne(
      (r) => r.url === "/api/projects" && r.params.get("group") === "Marketing",
    );
    await answer(root, []);
    await answer(opened, [taggedProject()]);

    expect(found.request.params.has("ungrouped")).toBe(false);
    expect(folders).toBe(0);
    expect(groupText).toBe("Marketing");
    expect(root.request.params.get("ungrouped")).toBe("true");
    expect(root.request.params.has("tags")).toBe(false);
    expect(element.querySelectorAll("tr.nested").length).toBe(1);
    fixture.destroy();
  });

  it("renames a folder inline and reloads the tree", async () => {
    vi.useFakeTimers();
    await setup();
    const renameButtons = () =>
      element.querySelectorAll<HTMLButtonElement>("tr.folder button.rename");
    const nameInput = () =>
      element.querySelector<HTMLInputElement>("tr.folder .rename input");

    renameButtons()[1].click();
    fixture.detectChanges();
    const initial = nameInput().value;
    nameInput().value = " Deals ";
    nameInput().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    const rename = controller.expectOne("/api/projects/groups/rename");
    rename.flush({ renamed: 3 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    controller.expectOne("/api/projects/groups/counts").flush([
      { group: "Deals", count: 3 },
      { group: "Marketing", count: 1 },
    ]);
    fixture.detectChanges();

    expect(initial).toBe("Sales");
    expect(rename.request.method).toBe("POST");
    expect(rename.request.body).toEqual({ from: "Sales", to: "Deals" });
    expect(nameInput()).toBeNull();
    expect(
      Array.from(element.querySelectorAll("tr.folder .name")).map((n) =>
        n.textContent.trim(),
      ),
    ).toEqual(["Deals", "Marketing"]);
    fixture.destroy();
  });

  it("cancels a folder rename on escape", async () => {
    vi.useFakeTimers();
    await setup();
    element.querySelector<HTMLButtonElement>("tr.folder button.rename").click();
    fixture.detectChanges();
    const input = element.querySelector<HTMLInputElement>(
      "tr.folder .rename input",
    );

    input.value = "Other";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fixture.detectChanges();

    controller.expectNone("/api/projects/groups/rename");
    expect(element.querySelector("tr.folder .rename input")).toBeNull();
    expect(element.querySelectorAll("tr.nested").length).toBe(0);
    fixture.destroy();
  });

  it("nests folders by path and unfolds them level by level", async () => {
    vi.useFakeTimers();
    await mount([], [{ group: "Marketing/Video", count: 2 }]);
    await answer(expectList(), []);
    const names = () =>
      Array.from(element.querySelectorAll("tr.folder")).map((f) => [
        f.querySelector(".name").textContent.trim(),
        f.querySelector(".count").textContent.trim(),
        (f as HTMLElement).style.getPropertyValue("--depth"),
      ]);

    const collapsed = names();
    element.querySelector<HTMLButtonElement>("button.folder").click();
    fixture.detectChanges();
    const unfolded = names();
    element.querySelectorAll<HTMLButtonElement>("button.folder")[1].click();
    const opened = expectList();
    await answer(opened, [{ ...projectAPlain(), group: "Marketing/Video" }]);

    expect(collapsed).toEqual([["Marketing", "2", "0"]]);
    expect(unfolded).toEqual([
      ["Marketing", "2", "0"],
      ["Video", "2", "1"],
    ]);
    expect(opened.request.params.get("group")).toBe("Marketing/Video");
    const nested = element.querySelector<HTMLElement>("tr.nested");
    expect(nested.style.getPropertyValue("--depth")).toBe("2");
    fixture.destroy();
  });

  it("shows 30-day run stats of each loaded project", async () => {
    vi.useFakeTimers();
    await setup();
    const [stats] = expectStats();

    stats.flush([
      {
        project: PROJECT_A_ID,
        runs: 12,
        succeeded: 9,
        failed: 2,
        interrupted: 1,
        successRate: 0.75,
        avgDurationMs: 4200,
        lastRunAt: "2026-11-09T10:00:00.000Z",
      },
    ]);
    fixture.detectChanges();

    expect(stats.request.params.getAll("projects")).toEqual([PROJECT_A_ID]);
    expect(stats.request.params.get("period")).toBe("24h");
    const cell = element.querySelector<HTMLElement>(
      "tr:not(.folder) [data-testid=project-runs]",
    );
    const text = (el: Element) => el.textContent.replace(/\s+/g, " ").trim();
    const breakdown = cell.querySelector(".breakdown");
    expect(text(breakdown.querySelector("div"))).toBe("12 · 9 / 3");
    expect(text(breakdown.querySelector("small"))).toBe("75% / 25% · 4.2s");
    expect(breakdown.getAttribute("aria-label")).toBe(
      "12 runs in the last 24 hours: 9 succeeded (75%), 3 failed (2 error, 1 interrupted), avg 4.2s",
    );
    fixture.destroy();
  });

  it("mutes a zero count instead of colouring it", async () => {
    vi.useFakeTimers();
    await setup();
    const [stats] = expectStats();

    stats.flush([
      {
        project: PROJECT_A_ID,
        runs: 6,
        succeeded: 0,
        failed: 6,
        interrupted: 0,
        successRate: 0,
        avgDurationMs: 12000,
        lastRunAt: "2026-11-09T10:00:00.000Z",
      },
    ]);
    fixture.detectChanges();

    const cell = element.querySelector<HTMLElement>(
      "tr:not(.folder) [data-testid=project-runs]",
    );
    const succeeded = cell.querySelector<HTMLElement>(
      "[data-testid=runs-succeeded]",
    );
    const failed = cell.querySelector<HTMLElement>("[data-testid=runs-failed]");
    expect(succeeded.className).toBe("succeeded zero");
    expect(failed.className).toBe("failed open-errors");
    fixture.destroy();
  });

  describe("the errors drawer", () => {
    function failedStats(failed: number, interrupted = 1) {
      const [stats] = expectStats();
      stats.flush([
        {
          project: PROJECT_A_ID,
          runs: 12,
          succeeded: 12 - failed - interrupted,
          failed,
          interrupted,
          successRate: 0.5,
          avgDurationMs: 4200,
          lastRunAt: "2026-11-09T10:00:00.000Z",
        },
      ]);
      fixture.detectChanges();
    }

    function failedCount() {
      return element.querySelector<HTMLElement>(
        "tr:not(.folder) [data-testid=runs-failed]",
      );
    }

    async function openDrawer() {
      failedCount().click();
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
    }

    function expectErrors(): TestRequest {
      return controller.expectOne((r) => r.url === "/api/launches");
    }

    async function answerErrors(request: TestRequest, launches: object[]) {
      request.flush(launches);
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
    }

    function drawer(): HTMLElement {
      return document.querySelector("tui-drawer app-project-errors");
    }

    function text(el: Element) {
      return el.textContent.replace(/\s+/g, " ").trim();
    }

    function segment(control: "window" | "origin", label: string) {
      return Array.from(
        drawer().querySelectorAll<HTMLButtonElement>(
          `[data-testid=errors-${control}] button`,
        ),
      ).find((b) => text(b) === label);
    }

    // a listed launch: GET /api/launches answers no pipeline (#939)
    function listedPlain() {
      const { pipeline: _, ...listed } = launchPlain();
      return listed;
    }

    function directFailure() {
      return {
        ...listedPlain(),
        _id: "launch-direct",
        cursor: "c-1",
        calledVia: "api",
        deploy: { prefix: "team", slug: "summarize" },
        errors: ["Upstream API is down"],
        failures: [{ node: "node_one", message: "Upstream API is down" }],
      };
    }

    function calledFailure() {
      return {
        ...listedPlain(),
        _id: "launch-called",
        cursor: "c-2",
        calledVia: "child",
        parent: "launch-parent",
        parentNode: "call_node",
        caller: {
          project: "caller-project",
          title: "Calling project",
          node: "call_node",
        },
        errors: ["Child launch summary (child-1) failed: boom"],
        failures: [
          {
            node: "node_one",
            nodeTitle: "Generate text",
            message: "Child launch summary (child-1) failed: boom",
            child: "child-1",
          },
        ],
      };
    }

    it("keeps a zero failed count as plain text", async () => {
      vi.useFakeTimers();
      await setup();

      failedStats(0, 0);

      expect(failedCount().tagName).toBe("SPAN");
      fixture.destroy();
    });

    it("lists the project's failed launches of the last 24 hours, direct and called", async () => {
      vi.useFakeTimers();
      await setup();
      vi.setSystemTime(new Date("2026-12-08T12:00:00.000Z"));
      failedStats(2);

      await openDrawer();
      const request = expectErrors();
      await answerErrors(request, [directFailure(), calledFailure()]);

      const params = request.request.params;
      expect(params.get("project")).toBe(PROJECT_A_ID);
      expect(params.get("status")).toBe("error");
      expect(params.get("parent")).toBe("any");
      expect(params.get("since")).toBe("2026-12-07T12:00:00.000Z");
      expect(text(drawer().querySelector("[data-testid=errors-counts]"))).toBe(
        "2 errors · 1 interrupted in the last 24 hours",
      );
      const origins = Array.from(
        drawer().querySelectorAll("[data-testid=error-origin]"),
      ).map(text);
      expect(origins).toEqual([
        "API · team/summarize",
        "called by Calling project · call_node",
      ]);
      fixture.destroy();
    });

    it("links each error to its node, its caller and the failed child", async () => {
      vi.useFakeTimers();
      await setup();
      failedStats(2);

      await openDrawer();
      await answerErrors(expectErrors(), [calledFailure()]);

      const node = drawer().querySelector("[data-testid=error-node]");
      expect(text(node)).toBe("Generate text");
      expect(node.getAttribute("href")).toBe(
        "/launches/launch-called/(right:nodes/node_one)",
      );
      expect(
        drawer()
          .querySelector("[data-testid=error-caller]")
          .getAttribute("href"),
      ).toBe("/launches/launch-parent");
      expect(
        drawer()
          .querySelector("[data-testid=error-child]")
          .getAttribute("href"),
      ).toBe("/launches/child-1");
      fixture.destroy();
    });

    it("names a node by its id when the list gives no title", async () => {
      vi.useFakeTimers();
      await setup();
      failedStats(1);

      await openDrawer();
      await answerErrors(expectErrors(), [directFailure()]);

      expect(text(drawer().querySelector("[data-testid=error-node]"))).toBe(
        "node_one",
      );
      fixture.destroy();
    });

    it("shows a launch's plain errors when it recorded no nodes", async () => {
      vi.useFakeTimers();
      await setup();
      failedStats(1);

      await openDrawer();
      const { failures: _, ...old } = directFailure();
      await answerErrors(expectErrors(), [old]);

      expect(drawer().querySelector("[data-testid=error-node]")).toBeNull();
      expect(text(drawer().querySelector("[data-testid=error-message]"))).toBe(
        "Upstream API is down",
      );
      fixture.destroy();
    });

    it("reloads for the chosen window and origin", async () => {
      vi.useFakeTimers();
      await setup();
      vi.setSystemTime(new Date("2026-12-08T12:00:00.000Z"));
      failedStats(1);
      await openDrawer();
      await answerErrors(expectErrors(), [directFailure()]);

      segment("window", "7 days").click();
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      const week = expectErrors();
      await answerErrors(week, []);
      segment("origin", "Called").click();
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      const called = expectErrors();
      await answerErrors(called, []);

      expect(week.request.params.get("since")).toBe("2026-12-01T12:00:00.000Z");
      expect(called.request.params.get("parent")).toBe("child");
      expect(text(drawer().querySelector("[data-testid=errors-list]"))).toBe(
        "No errors",
      );
      fixture.destroy();
    });

    it("loads the next page from the last launch's cursor", async () => {
      vi.useFakeTimers();
      await setup();
      failedStats(1);
      await openDrawer();
      const page = Array.from({ length: 20 }, (_, i) => ({
        ...directFailure(),
        _id: `launch-${i}`,
        cursor: `c-${String(i).padStart(2, "0")}`,
      }));
      await answerErrors(expectErrors(), page);

      drawer()
        .querySelector<HTMLButtonElement>("[data-testid=errors-more]")
        .click();
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      const next = expectErrors();
      await answerErrors(next, []);

      expect(next.request.params.get("cursor")).toBe("c-19");
      expect(drawer().querySelectorAll("li.launch")).toHaveLength(20);
      expect(drawer().querySelector("[data-testid=errors-more]")).toBeNull();
      fixture.destroy();
    });

    // a closed popup stays in the DOM during its leave animation
    function errorsOf() {
      return (
        fixture.debugElement.query(By.directive(ProjectsComponent))
          .componentInstance as ProjectsComponent
      ).errorsOf();
    }

    it("closes with its close button", async () => {
      vi.useFakeTimers();
      await setup();
      failedStats(1);
      await openDrawer();
      await answerErrors(expectErrors(), []);

      drawer()
        .querySelector<HTMLButtonElement>("[data-testid=errors-close]")
        .click();
      fixture.detectChanges();

      expect(errorsOf()).toBeNull();
      fixture.destroy();
    });

    it("closes on Esc", async () => {
      vi.useFakeTimers();
      await setup();
      failedStats(1);
      await openDrawer();
      await answerErrors(expectErrors(), []);

      await userEvent.keyboard("{Escape}");
      fixture.detectChanges();

      expect(errorsOf()).toBeNull();
      fixture.destroy();
    });
  });

  it("leaves the run stats empty and marks the column when they fail to load", async () => {
    vi.useFakeTimers();
    await setup();
    const [stats] = expectStats();
    expectConsoleError("Process HTTP error 500");

    stats.flush("boom", { status: 500, statusText: "Server Error" });
    fixture.detectChanges();

    const cell = element.querySelector<HTMLElement>(
      "tr:not(.folder) [data-testid=project-runs]",
    );
    const mark = element.querySelector("[data-testid=stats-unavailable]");
    expect(cell.textContent.trim()).toBe("—");
    expect(mark.getAttribute("aria-label")).toBe(
      "Run statistics are unavailable right now",
    );
    expect(element.querySelector("[role=alert]")).toBeNull();
    fixture.destroy();
  });

  it("clears the unavailable mark once the run stats load again", async () => {
    vi.useFakeTimers();
    await setup();
    const [failed] = expectStats();
    expectConsoleError("Process HTTP error 500");
    failed.flush("boom", { status: 500, statusText: "Server Error" });
    fixture.detectChanges();

    tagChips()[0].click();
    await answer(expectList(), [taggedProject()]);
    const [loaded] = expectStats();
    loaded.flush([]);
    fixture.detectChanges();

    expect(element.querySelector("[data-testid=stats-unavailable]")).toBeNull();
    fixture.destroy();
  });

  it("loads no page after a last project without a cursor", async () => {
    vi.useFakeTimers();
    await mount([], []);
    await answer(expectList(), [projectAPlain()]);
    const projects = fixture.debugElement.query(By.directive(ProjectsComponent))
      .componentInstance as ProjectsComponent;

    projects.pager.loadMore();

    expect(controller.match((r) => r.url === "/api/projects")).toEqual([]);
  });

  it("loads the next page after a full one once the end of the list is in view", async () => {
    const nextPage = () =>
      controller.match(
        (r) =>
          r.url === "/api/projects" && r.params.get("cursor") === "cursor_a",
      );
    await (async () => {
      vi.useFakeTimers();
      await mount([], []);
      await answer(expectList(), fullPage("cursor_a"));
      vi.useRealTimers();
    })();

    // the end of the list may be in view already, which loads the page at once
    element.querySelector("[data-testid=load-more]")?.scrollIntoView();

    // a real IntersectionObserver reports with a rendered frame, which a busy
    // CI browser may hold back for longer than the default second
    await expect.poll(() => nextPage().length, { timeout: 4_000 }).toBe(1);
  });

  it("asks for a page of its size, the next one after the last project's cursor", async () => {
    vi.useFakeTimers();
    await mount([], []);
    const first = expectList();
    await answer(first, fullPage("cursor_a"));
    const projects = fixture.debugElement.query(By.directive(ProjectsComponent))
      .componentInstance as ProjectsComponent;

    projects.pager.loadMore();
    const next = expectList();
    await answer(next, [{ ...projectBPlain(), cursor: "cursor_b" }]);

    expect(first.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(first.request.params.has("cursor")).toBe(false);
    expect(next.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(next.request.params.get("cursor")).toBe("cursor_a");
    expect(next.request.params.get("ungrouped")).toBe("true");
    expect(element.querySelectorAll("tbody tr:not(.folder)").length).toBe(
      PAGE_SIZE + 1,
    );
    fixture.destroy();
  });

  it("offers no further page after one shorter than its size", async () => {
    vi.useFakeTimers();
    await mount([], []);
    await answer(expectList(), fullPage("cursor_a"));
    const offeredAfterFull = !!element.querySelector("[data-testid=load-more]");
    const projects = fixture.debugElement.query(By.directive(ProjectsComponent))
      .componentInstance as ProjectsComponent;

    projects.pager.loadMore();
    await answer(expectList(), [{ ...projectBPlain(), cursor: "cursor_b" }]);

    expect(offeredAfterFull).toBe(true);
    expect(element.querySelector("[data-testid=load-more]")).toBeNull();
    fixture.destroy();
  });

  it("offers no further page after a first one shorter than its size", async () => {
    vi.useFakeTimers();
    await mount([], []);

    await answer(expectList(), [{ ...projectAPlain(), cursor: "cursor_a" }]);

    expect(element.querySelector("[data-testid=load-more]")).toBeNull();
    fixture.destroy();
  });

  it("leaves a folder's page to the server's size", async () => {
    vi.useFakeTimers();
    await setup();

    element.querySelectorAll<HTMLButtonElement>("button.folder")[1].click();
    const opened = expectList();
    await answer(opened, [{ ...projectAPlain(), group: "Sales" }]);

    expect(opened.request.params.has("limit")).toBe(false);
    fixture.destroy();
  });

  describe("with nothing to list", () => {
    const empty = () =>
      element.querySelector("[data-testid=projects-empty]")?.textContent.trim();

    /** Types into the search box and waits out its debounce. */
    async function search(text: string) {
      const input =
        element.querySelector<HTMLInputElement>("input[type=search]");
      input.value = text;
      input.dispatchEvent(new Event("input"));
      await vi.advanceTimersByTimeAsync(500);
    }

    it("says there are no projects yet, once the first page came back empty", async () => {
      vi.useFakeTimers();
      await mount([], []);
      const list = expectList();
      const whileLoading = empty();

      await answer(list, []);

      expect(whileLoading).toBeUndefined();
      expect(empty()).toBe("No projects yet.");
      fixture.destroy();
    });

    it("says nothing matches when a tag filter finds no project", async () => {
      vi.useFakeTimers();
      await setup();

      tagChips()[0].click();
      fixture.detectChanges();
      const list = expectList();
      const whileLoading = empty();
      await answer(list, []);

      expect(whileLoading).toBeUndefined();
      expect(empty()).toBe("No projects match the filters.");
      fixture.destroy();
    });

    it("says nothing matches when a search finds neither a project nor a folder", async () => {
      vi.useFakeTimers();
      await setup();

      await search("nowhere");
      await answer(expectList(), []);

      expect(empty()).toBe("No projects match the filters.");
      fixture.destroy();
    });

    it("stays silent while folders are listed", async () => {
      vi.useFakeTimers();
      await mount([], [{ group: "Marketing", count: 1 }]);

      await answer(expectList(), []);

      expect(element.querySelectorAll("tr.folder").length).toBe(1);
      expect(empty()).toBeUndefined();
      fixture.destroy();
    });

    it("stays silent while a search still shows a matching folder", async () => {
      vi.useFakeTimers();
      await setup();

      await search("market");
      await answer(expectList(), []);

      expect(element.querySelectorAll("tr.folder").length).toBe(1);
      expect(empty()).toBeUndefined();
      fixture.destroy();
    });

    it("stays silent when the list failed to load, also once the error is dismissed", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 500");
      await mount([], []);

      expectList().flush("Oops", { status: 500, statusText: "Server Error" });
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();

      const alert = element.querySelector<HTMLElement>("[role=alert]");
      alert.querySelector("button").click();
      fixture.detectChanges();

      expect(alert).not.toBeNull();
      expect(element.querySelector("[role=alert]")).toBeNull();
      expect(empty()).toBeUndefined();
      fixture.destroy();
    });
  });

  it("shows the import page in a dialog and returns to projects on close", async () => {
    const modal = () => document.querySelector("tui-dialog");
    await (async () => {
      vi.useFakeTimers();
      await mount([], [], "/projects/import");
      await answer(expectList(), []);
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
    })();
    const router = TestBed.inject(Router);

    await expect
      .poll(() => {
        fixture.detectChanges();
        return modal()?.textContent;
      })
      .toContain("outlet");
    modal().querySelector<HTMLElement>("button[tuiButtonX]").click();
    await expect
      .poll(() => {
        fixture.detectChanges();
        return router.url;
      })
      .toBe("/projects");

    await expect.poll(modal).toBeNull();
    controller.verify();
  });

  it("adds an imported project on top of the filtered list and closes the dialog", async () => {
    const modal = () => document.querySelector("tui-dialog");
    const titles = () =>
      Array.from(element.querySelectorAll("tbody td.title a")).map((a) =>
        a.textContent.trim(),
      );
    await (async () => {
      vi.useFakeTimers();
      await mount(
        ["image"],
        [],
        "/projects/import?tag=image",
        ImportProjectComponent,
      );
      await answer(expectList(), [projectAPlain()]);
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
    })();
    const router = TestBed.inject(Router);
    await expect
      .poll(() => {
        fixture.detectChanges();
        return modal()?.querySelector("textarea");
      })
      .toBeTruthy();

    typeInto(modal().querySelector("textarea"), "name: Imported");
    fixture.detectChanges();
    modal()
      .querySelector<HTMLButtonElement>("footer button[tuiButton]:last-child")
      .click();
    const request = controller.expectOne("/api/pipelines/import");
    request.flush(projectBPlain());
    await expect
      .poll(() => {
        fixture.detectChanges();
        return router.url;
      })
      .toBe("/projects?tag=image");

    expect(request.request.body).toEqual({ yaml: "name: Imported" });
    expect(titles()).toEqual(["Project B", "Project A"]);
    await expect
      .poll(() => {
        fixture.detectChanges();
        return modal();
      })
      .toBeNull();
    // the short list leaves the scroll sentinel in view, so it asks for a next page
    controller
      .match((r) => r.url === "/api/projects")
      .forEach((r) => r.flush([]));
  });
});

describe("ProjectsComponent teams", () => {
  let fixture: ComponentFixture<AppComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function expectList(): TestRequest {
    return controller.expectOne((r) => r.url === "/api/projects");
  }

  async function answer(list: TestRequest, projects: object[]) {
    list.flush(projects);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  }

  function teamProject() {
    return { ...projectBPlain(), team: { _id: TEAM_ID, name: "Design" } };
  }

  async function setup(teams: object[] = [teamPlain()]) {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule(
      [
        { path: "", component: OutletStubComponent },
        { path: "projects", component: ProjectsComponent },
      ],
      { nativeSelect: teams.length > 0 },
    );
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AppComponent);
    TestBed.inject(Router).navigateByUrl("/projects");
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    element = fixture.debugElement.query(By.directive(ProjectsComponent))
      .nativeElement as HTMLElement;
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    controller.expectOne("/api/projects/tags/available").flush([]);
    controller
      .expectOne("/api/projects/groups/counts")
      .flush([{ group: "Marketing", count: 1 }]);
    controller.expectOne("/api/teams").flush(teams);
    fixture.detectChanges();
    await answer(expectList(), [projectAPlain(), teamProject()]);
  }

  function filter(): HTMLSelectElement {
    return element.querySelector("[data-testid=team-filter]");
  }

  function folders(): string[] {
    return Array.from(element.querySelectorAll("tr.folder .name")).map((n) =>
      n.textContent.trim(),
    );
  }

  afterEach(() => {
    controller.match((r) => r.url === "/api/projects/stats");
    controller.match("/api/projects/tags/colors").forEach((r) => r.flush([]));
    controller.verify();
  });

  it("marks Team projects with a badge and personal ones with none", async () => {
    vi.useFakeTimers();
    await setup();

    const rows = Array.from(element.querySelectorAll("tbody tr:not(.folder)"));
    expect(
      rows.map(
        (r) =>
          r.querySelector("[data-testid=team-badge]")?.textContent.trim() ??
          null,
      ),
    ).toEqual([null, "Design"]);
    fixture.destroy();
  });

  it("hides the team filter from a user in no Team", async () => {
    vi.useFakeTimers();
    await setup([]);

    expect(filter()).toBeNull();
    fixture.destroy();
  });

  it("offers all, personal and each Team, all by default", async () => {
    vi.useFakeTimers();
    await setup([
      teamPlain(),
      teamPlain("Research", ["owner"], "team_research"),
    ]);

    expect(optionLabels(filter())).toEqual([
      "All teams",
      "Personal",
      "Design",
      "Research",
    ]);
    fixture.destroy();
  });

  it("lists one Team's projects across folders", async () => {
    vi.useFakeTimers();
    await setup();

    selectByLabel(filter(), "Design");
    fixture.detectChanges();
    const list = expectList();
    await answer(list, [teamProject()]);

    expect(list.request.params.get("team")).toBe(TEAM_ID);
    expect(list.request.params.has("ungrouped")).toBe(false);
    expect(folders()).toEqual([]);
    fixture.destroy();
  });

  it("lists personal projects and returns to all", async () => {
    vi.useFakeTimers();
    await setup();

    selectByLabel(filter(), "Personal");
    fixture.detectChanges();
    const personal = expectList();
    await answer(personal, [projectAPlain()]);
    selectByLabel(filter(), "All teams");
    fixture.detectChanges();
    const all = expectList();
    await answer(all, [projectAPlain(), teamProject()]);

    expect(personal.request.params.get("team")).toBe("personal");
    expect(all.request.params.has("team")).toBe(false);
    expect(all.request.params.get("ungrouped")).toBe("true");
    expect(folders()).toEqual(["Marketing"]);
    fixture.destroy();
  });
});
