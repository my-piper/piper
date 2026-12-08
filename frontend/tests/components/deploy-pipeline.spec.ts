import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { RoutedDialogComponent } from "src/app/routed-dialog/routed-dialog.component";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { provideTaiga, TuiLoader, TuiRoot } from "@taiga-ui/core";
import { ActivatedRoute, provideRouter, RouterModule } from "@angular/router";
import { of } from "rxjs";
import { DeployPipelineComponent } from "src/app/deploy-pipeline/deploy-pipeline.component";
import { Project, ProjectLock } from "src/models/project";
import { toInstance } from "src/utils/models";
import { CanPipe } from "src/pipes/can";
import { ProjectManager } from "src/services/project.manager";
import { Languages } from "src/enums/languages";
import { toPlain } from "src/utils/models";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideValidationErrors } from "src/providers/validation-errors";
import { deploysPlain } from "../fixtures/launch-results";
import { projectA } from "../fixtures/models";
import {
  Plain,
  PROJECT_A_ID,
  USER_IDS,
  userPlain,
  UserKind,
} from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { provideSocketDouble } from "../helpers/socket";
import { expectConsoleError } from "../helpers/console";
import {
  dialogButton,
  fieldError,
  isLoading,
  openDialog,
  popupRoot,
} from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

/**
 * Wire contracts:
 * - GET /api/projects/:project/deploys (backend/api/projects/deploys/list.ts)
 * - POST /api/projects/:_id/deploy with a DeployConfig body and the required
 *   `whatIsChanged` (10–1000 characters once trimmed); an address the
 *   Project holds is its own, a new one is the user's own prefix or none and
 *   any prefix for admins (backend/packages/deploy/claim.ts, ADR 0022)
 * - GET and POST /api/projects/:project/drafts, POST
 *   /api/projects/:project/drafts/[:prefix/]:slug/publish and DELETE of a
 *   Draft (backend/api/projects/drafts, ADR 0021): a Draft takes a deploy's
 *   body; whoever may deploy the Project publishes and discards it, on a
 *   locked Project an admin publishes
 * - DELETE /api/deploys/:prefix/:slug or /api/deploys/:slug; whoever may
 *   deploy the Deploy's Project, on a locked one an admin
 *   (backend/packages/access/deploys.ts)
 * - The form follows the Deploy definition in backend/schemas/pipeline.json.
 */
const UI_DELAY = 250;
const DEPLOYS_URL = `/api/projects/${PROJECT_A_ID}/deploys`;
const DRAFTS_URL = `/api/projects/${PROJECT_A_ID}/drafts`;

describe("DeployPipelineComponent", () => {
  let fixture: ComponentFixture<DeployPipelineComponent>;
  let root: ComponentFixture<TuiRoot>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup({
    user = "owner",
    project = projectA(),
    me = userPlain(user),
    stored = me,
  }: {
    user?: UserKind;
    project?: Project;
    /** The signed-in user as GET /api/me answers, `userPlain(user)` by default. */
    me?: Plain;
    /** The user the browser remembers from the sign-in, `me` by default. */
    stored?: Plain;
  } = {}) {
    seedAuthorization(stored);
    TestBed.configureTestingModule({
      imports: [
        ReactiveFormsModule,
        RouterModule,
        TuiLoader,
        ErrorDialogComponent,
        RoutedDialogComponent,
        DeployPipelineComponent,
        CanPipe,
      ],
      providers: [
        provideTaiga(),
        provideValidationErrors(),
        provideTestConfig(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideSocketDouble(),
        { provide: CURRENT_LANGUAGE, useValue: Languages.en },
        { provide: ActivatedRoute, useValue: { data: of({ project }) } },
      ],
    });
    controller = TestBed.inject(HttpTestingController);
    TestBed.inject(ProjectManager).project = project;
    // pending Project edits are saved before a deploy or Draft; stubbed here,
    // the save itself is ProjectManager's
    vi.spyOn(TestBed.inject(ProjectManager), "flush").mockReturnValue(of(true));
    fixture = TestBed.createComponent(DeployPipelineComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    element = fixture.nativeElement;
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(me));
    fixture.detectChanges();
    root = popupRoot();
    return project;
  }

  // the Deploys and Drafts load in resources: a render starts the requests
  async function list(deploys = deploysPlain(), drafts: Plain[] = []) {
    fixture.detectChanges();
    controller.expectOne(DEPLOYS_URL).flush(deploys);
    // a Deploy's removal reloads the Deploys alone
    controller.match(DRAFTS_URL).forEach((r) => r.flush(drafts));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  }

  function rows(): string[] {
    return Array.from(
      element.querySelectorAll("tbody tr:not(.loading) td:nth-child(2) a"),
    ).map((a) => a.textContent.replace(/\s+/g, ""));
  }

  function removeButtons(): HTMLButtonElement[] {
    return Array.from(
      element.querySelectorAll("tbody tr button[tuiIconButton]"),
    );
  }

  function input(id: string): HTMLInputElement {
    return element.querySelector(`#${id}`);
  }

  /** Types into a text field and leaves it, as a user would. */
  function type(id: string, text: string) {
    const field = input(id);
    field.value = text;
    field.dispatchEvent(new Event("input"));
    field.dispatchEvent(new Event("blur"));
    fixture.detectChanges();
  }

  /** Describes the deploy with a valid What is changed. */
  function describeChange(text = "Summaries are shorter") {
    type("deploy-what-is-changed", text);
  }

  function changes(): string[] {
    return Array.from(
      element.querySelectorAll("tbody tr:not(.loading) td.what-is-changed"),
    ).map((td) => td.textContent);
  }

  function deployButton(): HTMLButtonElement {
    return element.querySelector("[data-testid=deploy-submit]");
  }

  function draftButton(): HTMLButtonElement {
    return element.querySelector("[data-testid=draft-submit]");
  }

  /** Submits the form: the fixture is not in the document, so a click won't. */
  function submit() {
    element.querySelector("form").dispatchEvent(new Event("submit"));
    fixture.detectChanges();
  }

  /** The newest open dialog: a closed confirmation lingers while it animates. */
  function lastDialog(): HTMLElement {
    return Array.from(document.querySelectorAll<HTMLElement>("tui-dialog")).at(
      -1,
    );
  }

  /** Clicks a row's Delete and answers the confirmation. */
  function confirmRemove(index: number, answer = "Delete") {
    removeButtons()[index].click();
    fixture.detectChanges();
    root.detectChanges();
    dialogButton(answer).click();
    root.detectChanges();
    fixture.detectChanges();
  }

  afterEach(() => controller.verify());

  it("shows loading, then the current version of each deploy", async () => {
    vi.useFakeTimers();
    setup();

    const loading = element.querySelector("tr.loading");
    await list();

    expect(loading).not.toBeNull();
    expect(element.querySelector("tr.loading")).toBeNull();
    expect(rows()).toEqual(["user_owner/small-graph-v1", "global-graph"]);
    expect(changes()).toEqual(["Summaries are shorter\nand in English", "—"]);
  });

  for (const { text, error } of [
    { text: "", error: "This field is required." },
    { text: "  too short  ", error: "Min length 10 characters." },
    // nine characters, as the backend counts them, in ten UTF-16 units
    { text: "Fix API 😀", error: "Min length 10 characters." },
  ]) {
    it(`asks what is changed before deploying: «${text}»`, async () => {
      vi.useFakeTimers();
      setup();
      await list();

      const blocked = deployButton().disabled;
      type("deploy-what-is-changed", text);
      const errors = Array.from(element.querySelectorAll("tui-error")).map(
        fieldError,
      );
      submit();

      expect(blocked).toBe(true);
      expect(deployButton().disabled).toBe(true);
      expect(errors).toContain(error);
      controller.expectNone(`/api/projects/${PROJECT_A_ID}/deploy`);
    });
  }

  it("starts What is changed empty for the next Project", async () => {
    vi.useFakeTimers();
    setup();
    await list();
    describeChange();

    fixture.componentRef.setInput("project", projectA());
    fixture.detectChanges();

    expect(input("deploy-what-is-changed").value).toBe("");
  });

  it("lets a valid What is changed deploy without saving it into the pipeline", async () => {
    vi.useFakeTimers();
    const project = setup();
    await list();
    vi.spyOn(TestBed.inject(ProjectManager), "markDirty").mockReturnValue(
      undefined,
    );

    describeChange();
    await vi.advanceTimersByTimeAsync(1000);

    expect(deployButton().disabled).toBe(false);
    expect(project.pipeline.deploy).toBeUndefined();
  });

  it("links each deploy to its calls among the Project's launches", async () => {
    vi.useFakeTimers();
    const { _id } = setup();
    await list();

    const links = Array.from(
      element.querySelectorAll<HTMLAnchorElement>("[data-testid=deploy-calls]"),
    ).map((a) => a.getAttribute("href"));

    expect(links).toEqual([
      `/projects/${_id}/launches/deploy/user_owner/small-graph-v1`,
      `/projects/${_id}/launches/deploy/global-graph`,
    ]);
  });

  it("defaults the form to the user's prefix and a slug from the title", async () => {
    vi.useFakeTimers();
    setup();
    await list();

    const values = [input("deploy-prefix").value, input("deploy-slug").value];
    const address = element
      .querySelector("[data-testid=deploy-address]")
      .textContent.replace(/\s+/g, "");

    expect(values).toEqual([USER_IDS.owner, "project-a-v1"]);
    expect(address).toBe(`Address:${USER_IDS.owner}/project-a-v1`);
    expect(fixture.componentInstance.config()).toEqual({
      prefix: USER_IDS.owner,
      slug: "project-a-v1",
    });
  });

  /**
   * A user migrated to an opaque ID (#592) keeps their old login as their
   * Deploy prefix; GET /api/me sends it as `prefix` (backend/api/me/get-me.ts).
   */
  const MIGRATED_ID = "u8f3k2q9";
  const migratedOwner = (): Plain => ({
    ...userPlain("owner"),
    _id: MIGRATED_ID,
    prefix: USER_IDS.owner,
  });

  it("defaults the form to the prefix of a user whose ID differs from it", async () => {
    vi.useFakeTimers();
    setup({ me: migratedOwner() });
    await list();

    const values = [input("deploy-prefix").value, input("deploy-slug").value];

    expect(values).toEqual([USER_IDS.owner, "project-a-v1"]);
    expect(fixture.componentInstance.config()).toEqual({
      prefix: USER_IDS.owner,
      slug: "project-a-v1",
    });
  });

  it("takes the prefix from /api/me when the remembered user has none", async () => {
    vi.useFakeTimers();
    const { prefix: _prefix, ...remembered } = migratedOwner();
    setup({ me: migratedOwner(), stored: remembered });
    await list();

    const prefix = input("deploy-prefix").value;

    expect(prefix).toBe(USER_IDS.owner);
  });

  it("offers removal of every Deploy of the Project, whatever its prefix", async () => {
    vi.useFakeTimers();
    setup({ me: migratedOwner() });
    await list([
      ...deploysPlain(),
      {
        _id: "teammate_by-teammate",
        prefix: "teammate",
        slug: "by-teammate",
        version: 1,
        current: true,
        deployedAt: "2026-03-03T10:00:00.000Z",
      },
    ]);

    const offered = Array.from(element.querySelectorAll("tbody tr"))
      .filter((row) => row.querySelector("button[tuiIconButton]"))
      .map((row) => row.querySelector("a").textContent.replace(/\s+/g, ""));

    expect(offered).toEqual([
      "user_owner/small-graph-v1",
      "global-graph",
      "teammate/by-teammate",
    ]);
  });

  it("fills the form from the stored deploy config", async () => {
    vi.useFakeTimers();
    const project = projectA();
    project.pipeline.deploy = {
      prefix: "team",
      slug: "stored",
      scope: { id: "stored_scope", activated: true, maxConcurrent: 5 },
    } as never;
    setup({ project });
    await list();

    const config = fixture.componentInstance.config();

    expect(input("deploy-scope-id").value).toBe("stored_scope");
    expect(toPlain(config)).toEqual({
      prefix: "team",
      slug: "stored",
      scope: { id: "stored_scope", activated: true, maxConcurrent: 5 },
    });
  });

  it("lets a non-admin switch to a short address and back", async () => {
    vi.useFakeTimers();
    setup({ user: "owner" });
    await list();
    // a detached checkbox fires no change event
    document.body.appendChild(fixture.nativeElement);
    const toggle = element.querySelector<HTMLInputElement>(
      "[data-testid=short-address]",
    );

    toggle.click();
    fixture.detectChanges();
    const short = [toggle.checked, input("deploy-prefix").value];
    toggle.click();
    fixture.detectChanges();
    const prefixed = [toggle.checked, input("deploy-prefix").value];

    expect(short).toEqual([true, ""]);
    expect(prefixed).toEqual([false, USER_IDS.owner]);
  });

  it("brings back a teammate's prefix after a short address", async () => {
    vi.useFakeTimers();
    const project = projectA();
    project.pipeline.deploy = { prefix: "teammate", slug: "shared" } as never;
    setup({ user: "owner", project });
    await list();
    document.body.appendChild(fixture.nativeElement);
    const toggle = element.querySelector<HTMLInputElement>(
      "[data-testid=short-address]",
    );

    toggle.click();
    const short = input("deploy-prefix").value;
    toggle.click();
    fixture.detectChanges();

    expect(short).toBe("");
    expect(input("deploy-prefix").value).toBe("teammate");
  });

  it("moves a new slug from a teammate's prefix to the user's own", async () => {
    vi.useFakeTimers();
    const project = projectA();
    project.pipeline.deploy = { prefix: "teammate", slug: "shared" } as never;
    setup({ user: "owner", project });
    await list();
    const slug = fixture.componentInstance.form.controls.slug;

    slug.setValue("renamed");
    const renamed = input("deploy-prefix").value;
    slug.setValue("shared");
    const back = input("deploy-prefix").value;

    expect(renamed).toBe(USER_IDS.owner);
    expect(back).toBe("teammate");
  });

  it("offers admins no short address switch: they type the prefix", async () => {
    vi.useFakeTimers();
    setup({ user: "admin" });
    await list();

    const toggle = element.querySelector("[data-testid=short-address]");

    expect(toggle).toBeNull();
  });

  it("lets only admins edit the prefix", async () => {
    vi.useFakeTimers();
    setup({ user: "owner" });
    await list();
    const owner = input("deploy-prefix").readOnly;
    TestBed.resetTestingModule();

    setup({ user: "admin" });
    await list();
    const admin = input("deploy-prefix").readOnly;

    expect(owner).toBe(true);
    expect(admin).toBe(false);
  });

  it("lets only admins deploy a locked project (ADR 0019)", async () => {
    vi.useFakeTimers();
    function lockedProject() {
      const project = projectA();
      project.lock = toInstance(
        {
          createdBy: { _id: "admin-user" },
          createdAt: "2025-02-01T00:00:00.000Z",
        },
        ProjectLock,
      );
      return project;
    }

    setup({ user: "owner", project: lockedProject() });
    await list();
    describeChange();
    const owner = {
      disabled: deployButton().disabled,
      hint: element.querySelector("[data-testid=deploy-locked-hint]")
        ?.textContent,
    };
    TestBed.resetTestingModule();

    setup({ user: "admin", project: lockedProject() });
    await list();
    describeChange();
    const admin = {
      disabled: deployButton().disabled,
      hint: element.querySelector("[data-testid=deploy-locked-hint]"),
    };

    expect(owner.disabled).toBe(true);
    expect(owner.hint).toContain("an admin publishes it");
    expect(admin.disabled).toBe(false);
    expect(admin.hint).toBeNull();
  });

  it("explains an invalid slug and blocks deploying", async () => {
    vi.useFakeTimers();
    setup();
    await list();

    type("deploy-slug", "Bad Slug");
    const errors = Array.from(element.querySelectorAll("tui-error")).map(
      fieldError,
    );

    expect(errors).toContain(
      "5–40 characters: lowercase letters, digits, «-» and «_».",
    );
    expect(deployButton().disabled).toBe(true);
  });

  it("asks for a limit once a scope ID is set", async () => {
    vi.useFakeTimers();
    setup();
    await list();

    describeChange();
    type("deploy-scope-id", "shared_scope");
    const blocked = deployButton().disabled;
    fixture.componentInstance.form.controls.scope.controls.maxConcurrent.setValue(
      3,
    );
    fixture.detectChanges();

    expect(blocked).toBe(true);
    expect(deployButton().disabled).toBe(false);
    expect(toPlain(fixture.componentInstance.config())).toEqual({
      prefix: USER_IDS.owner,
      slug: "project-a-v1",
      scope: { id: "shared_scope", activated: false, maxConcurrent: 3 },
    });
  });

  it("explains a missing scope limit on submit instead of deploying", async () => {
    vi.useFakeTimers();
    setup();
    await list();
    type("deploy-scope-id", "shared_scope");

    submit();
    const errors = Array.from(element.querySelectorAll("tui-error")).map(
      fieldError,
    );

    expect(errors).toContain("Enter a limit of at least 1.");
    controller.expectNone(`/api/projects/${PROJECT_A_ID}/deploy`);
  });

  it("keeps a stored deploy without prefix prefix-less", async () => {
    vi.useFakeTimers();
    const project = projectA();
    project.pipeline.deploy = { slug: "global-slug" } as never;
    setup({ user: "admin", project });
    await list();

    const values = [input("deploy-prefix").value, input("deploy-slug").value];

    expect(values).toEqual(["", "global-slug"]);
    expect(toPlain(fixture.componentInstance.config())).toEqual({
      slug: "global-slug",
    });
  });

  it("debounces edits into one pipeline change", async () => {
    vi.useFakeTimers();
    const project = setup();
    await list();
    const manager = TestBed.inject(ProjectManager);
    const markDirty = vi.spyOn(manager, "markDirty").mockReturnValue(undefined);

    type("deploy-slug", "first");
    await vi.advanceTimersByTimeAsync(500);
    type("deploy-slug", "second");
    await vi.advanceTimersByTimeAsync(999);
    const early = vi.mocked(markDirty).mock.calls.length;
    await vi.advanceTimersByTimeAsync(1);

    expect(early).toBe(0);
    expect(markDirty).toHaveBeenCalledTimes(1);
    expect(project.pipeline.deploy.slug).toBe("second");
  });

  it("keeps an invalid draft out of the pipeline", async () => {
    vi.useFakeTimers();
    const project = setup();
    await list();
    const markDirty = vi
      .spyOn(TestBed.inject(ProjectManager), "markDirty")
      .mockReturnValue(undefined);

    type("deploy-slug", "x");
    await vi.advanceTimersByTimeAsync(1000);

    expect(markDirty).not.toHaveBeenCalled();
    expect(project.pipeline.deploy).toBeUndefined();
  });

  it("deploys the edited config and refreshes the list", async () => {
    vi.useFakeTimers();
    const project = setup();
    vi.spyOn(TestBed.inject(ProjectManager), "markDirty").mockReturnValue(
      undefined,
    );
    await list([]);
    type("deploy-slug", "fresh");
    describeChange("  Summaries are shorter\nand in English  ");
    await vi.advanceTimersByTimeAsync(1000);

    submit();
    const request = controller.expectOne(
      `/api/projects/${PROJECT_A_ID}/deploy`,
    );
    const busy = fixture.componentInstance.progress.deploying();
    request.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    await list([
      {
        _id: "user_owner_fresh",
        prefix: USER_IDS.owner,
        slug: "fresh",
        version: 1,
        current: true,
      },
    ]);

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      prefix: USER_IDS.owner,
      slug: "fresh",
      whatIsChanged: "Summaries are shorter\nand in English",
    });
    expect(toPlain(project.pipeline.deploy)).toEqual({
      prefix: USER_IDS.owner,
      slug: "fresh",
    });
    expect(input("deploy-what-is-changed").value).toBe("");
    expect(busy).toBe(true);
    expect(fixture.componentInstance.progress.deploying()).toBe(false);
    expect(rows()).toEqual(["user_owner/fresh"]);
  });

  it("says so when there are no deploys", async () => {
    vi.useFakeTimers();
    setup();
    await list([]);

    expect(element.querySelector("tr.empty").textContent.trim()).toBe(
      "No deploys yet",
    );
  });

  it("shows a deploy failure message and resets progress", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    setup();
    await list([]);
    describeChange();

    submit();
    controller
      .expectOne(`/api/projects/${PROJECT_A_ID}/deploy`)
      .flush("Only teammate or an admin can deploy at teammate/fresh", {
        status: 400,
        statusText: "Bad Request",
      });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    root.detectChanges();

    expect(openDialog().querySelector("p").textContent.trim()).toBe(
      "Only teammate or an admin can deploy at teammate/fresh",
    );
    expect(fixture.componentInstance.progress.deploying()).toBe(false);
  });

  it("offers removal on a locked Project too: the lock gates deploying (ADR 0019)", async () => {
    vi.useFakeTimers();
    const project = projectA();
    project.lock = toInstance(
      {
        createdBy: { _id: "admin-user" },
        createdAt: "2025-02-01T00:00:00.000Z",
      },
      ProjectLock,
    );
    setup({ user: "owner", project });
    await list();

    const offered = element.querySelectorAll("tbody tr button[tuiIconButton]");

    expect(offered.length).toBe(2);
  });

  it("removes a prefixed deploy through its prefix/slug route", async () => {
    vi.useFakeTimers();
    setup();
    await list();

    confirmRemove(0);
    const request = controller.expectOne(
      "/api/deploys/user_owner/small-graph-v1",
    );
    const busy = isLoading(removeButtons()[0]);
    request.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    await list([deploysPlain()[1]]);

    expect(request.request.method).toBe("DELETE");
    expect(busy).toBe(true);
    expect(rows()).toEqual(["global-graph"]);
  });

  it("removes a deploy without prefix through its slug route", async () => {
    vi.useFakeTimers();
    setup({ user: "admin" });
    await list();

    confirmRemove(1);
    controller.expectOne("/api/deploys/global-graph").flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    await list([deploysPlain()[0]]);

    expect(rows()).toEqual(["user_owner/small-graph-v1"]);
  });

  it("asks before removing and keeps the deploy on Cancel", async () => {
    vi.useFakeTimers();
    setup();
    await list();

    removeButtons()[0].click();
    fixture.detectChanges();
    root.detectChanges();
    const content = openDialog().textContent;
    dialogButton("Cancel").click();
    root.detectChanges();

    expect(content).toContain("Delete deploy?");
    expect(content).toContain(
      "Deploy «user_owner/small-graph-v1» will be deleted",
    );
    expect(rows().length).toBe(2);
  });

  it("shows a removal failure and keeps the deploy listed", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 403");
    setup();
    await list();

    confirmRemove(0);
    controller
      .expectOne("/api/deploys/user_owner/small-graph-v1")
      .flush("Forbidden", { status: 403, statusText: "Forbidden" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    root.detectChanges();

    expect(lastDialog().querySelector("p").textContent.trim()).toBe(
      "Forbidden",
    );
    expect(rows().length).toBe(2);
    expect(isLoading(removeButtons()[0])).toBe(false);
  });
  describe("Drafts (ADR 0021)", () => {
    function lockedProject() {
      const project = projectA();
      project.lock = toInstance(
        {
          createdBy: { _id: "admin-user" },
          createdAt: "2025-02-01T00:00:00.000Z",
        },
        ProjectLock,
      );
      return project;
    }

    function draftPlain(changes: Plain = {}): Plain {
      return {
        _id: "user_owner_small-graph-v1",
        prefix: USER_IDS.owner,
        slug: "small-graph-v1",
        whatIsChanged: "Summaries are shorter",
        draftedBy: { _id: USER_IDS.owner, name: "Olga Owner" },
        draftedAt: "2025-06-02T00:00:00.000Z",
        project: { _id: PROJECT_A_ID, title: "Project A" },
        ...changes,
      };
    }

    function draftRows(): string[][] {
      return Array.from(
        element.querySelectorAll("[data-testid=drafts] tbody tr"),
      ).map((tr) =>
        Array.from(tr.querySelectorAll("td"))
          .slice(1, 4)
          .map((td) => td.textContent.trim()),
      );
    }

    function draftAction(action: "publish" | "discard"): HTMLButtonElement {
      return element.querySelector(`[data-testid=draft-${action}]`);
    }

    /** Clicks a Draft's action and answers its confirmation. */
    function confirmDraft(action: "publish" | "discard", answer: string) {
      draftAction(action).click();
      fixture.detectChanges();
      root.detectChanges();
      dialogButton(answer).click();
      root.detectChanges();
      fixture.detectChanges();
    }

    it("lets a non-admin save a draft of a locked project", async () => {
      vi.useFakeTimers();
      setup({ user: "owner", project: lockedProject() });
      await list();
      describeChange();

      const disabled = {
        deploy: deployButton().disabled,
        draft: draftButton().disabled,
      };
      draftButton().click();
      const request = controller.expectOne(DRAFTS_URL);
      request.flush(draftPlain());
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await list(deploysPlain(), [draftPlain()]);

      expect(disabled).toEqual({ deploy: true, draft: false });
      expect(request.request.method).toBe("POST");
      expect(request.request.body).toEqual({
        prefix: USER_IDS.owner,
        slug: "project-a-v1",
        whatIsChanged: "Summaries are shorter",
      });
      expect(draftRows()).toEqual([
        ["user_owner/small-graph-v1", "Olga Owner", "Summaries are shorter"],
      ]);
    });

    it("saves no draft while the project's edits can't be saved", async () => {
      vi.useFakeTimers();
      setup({ user: "owner" });
      await list();
      vi.mocked(TestBed.inject(ProjectManager).flush).mockReturnValue(
        of(false),
      );
      describeChange();

      draftButton().click();
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();

      controller.expectNone(DRAFTS_URL);
      expect(fixture.componentInstance.error()?.message).toContain(
        "could not be saved",
      );
    });

    it("offers publishing a locked project's draft to admins only", async () => {
      vi.useFakeTimers();
      setup({ user: "owner", project: lockedProject() });
      await list(deploysPlain(), [draftPlain()]);
      const owner = {
        publish: !!draftAction("publish"),
        discard: !!draftAction("discard"),
      };
      TestBed.resetTestingModule();

      setup({ user: "admin", project: lockedProject() });
      await list(deploysPlain(), [draftPlain()]);
      const admin = {
        publish: !!draftAction("publish"),
        discard: !!draftAction("discard"),
      };

      expect(owner).toEqual({ publish: false, discard: true });
      expect(admin).toEqual({ publish: true, discard: true });
    });

    it("publishes a draft after confirming and reloads both lists", async () => {
      vi.useFakeTimers();
      setup({ user: "owner" });
      await list(deploysPlain(), [draftPlain()]);

      confirmDraft("publish", "Publish");
      const request = controller.expectOne(
        `${DRAFTS_URL}/user_owner/small-graph-v1/publish`,
      );
      request.flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await list(deploysPlain(), []);

      expect(request.request.method).toBe("POST");
      expect(request.request.body).toEqual({
        draftedAt: "2025-06-02T00:00:00.000Z",
      });
      expect(element.querySelector("[data-testid=drafts]")).toBeNull();
    });

    it("discards a draft after confirming", async () => {
      vi.useFakeTimers();
      setup({ user: "owner" });
      await list(deploysPlain(), [draftPlain()]);

      confirmDraft("discard", "Discard");
      const request = controller.expectOne(
        `${DRAFTS_URL}/user_owner/small-graph-v1`,
      );
      request.flush(null);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      await list(deploysPlain(), []);

      expect(request.request.method).toBe("DELETE");
    });

    // the routed test dialog sits under this page, which the test's
    // stubbed route can't resolve: the link's commands are checked instead
    it("links a draft to its test dialog by its address", async () => {
      vi.useFakeTimers();
      setup({ user: "owner" });
      await list(deploysPlain(), [
        draftPlain(),
        draftPlain({ _id: "bare", prefix: null, slug: "bare" }),
      ]);

      const links = fixture.componentInstance
        .drafts()
        .map((d) => fixture.componentInstance.testLink(d));

      expect(links).toEqual([
        ["~draft", "user_owner", "small-graph-v1"],
        ["~draft", "bare"],
      ]);
    });
  });
});
