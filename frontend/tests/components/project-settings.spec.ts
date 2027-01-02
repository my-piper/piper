import { HttpTestingController } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ProjectSettingsComponent } from "src/app/project-settings/project-settings.component";
import { TuiDialogService } from "@taiga-ui/core";
import { EMPTY, of } from "rxjs";
import { Project, ProjectArchive, ProjectLock } from "src/models/project";
import { toInstance } from "src/utils/models";
import {
  adminAccessPlain,
  lockedAccessPlain,
  PROJECT_A_ID,
  projectAPlain,
  TEAM_ID,
  teamPlain,
  UserKind,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";
import {
  fieldError,
  optionLabels,
  selectByLabel,
  selectedLabel,
} from "../helpers/taiga";

/**
 * GET /api/projects/groups lists existing Folders for the dropdown and
 * POST /api/projects/:_id/settings stores the trimmed Folder (`group` on the
 * wire) or null (backend/api/projects/update-project-settings.ts). The Team
 * select lists GET /api/teams; settings send `team` only when it changed,
 * and `keepDeploys` always: null keeps every version, else at least 2 (#786).
 */
const UI_DELAY = 250;

describe("ProjectSettingsComponent", () => {
  let fixture: ComponentFixture<ProjectSettingsComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup(
    group?: string,
    {
      user = "owner" as UserKind,
      team = undefined as object | undefined,
      lock = undefined as object | undefined,
      archive = undefined as object | undefined,
      // the owner's, unless a test says otherwise
      access = { edit: true, editSla: true, transfer: true } as
        | object
        | undefined,
      keepDeploys = undefined as number | null | undefined,
      slaSeconds = undefined as number | undefined,
      teams = [teamPlain(), teamPlain("Research", ["owner"], "team_research")],
    } = {},
  ) {
    seedAuthorization(userPlain(user));
    configureAppTestingModule([], { nativeSelect: true });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ProjectSettingsComponent);
    fixture.componentRef.setInput(
      "project",
      toInstance(
        {
          ...projectAPlain(),
          group,
          team,
          lock,
          archive,
          access,
          keepDeploys,
          slaSeconds,
        },
        Project,
      ),
    );
    element = fixture.nativeElement;
    fixture.detectChanges();
    controller.expectOne("/api/projects/groups").flush(["Marketing", "Sales"]);
    controller.expectOne("/api/teams").flush(teams);
    controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
    fixture.detectChanges();
  }

  function teamSelect(): HTMLSelectElement {
    return element.querySelector("select[formControlName=team]");
  }

  function pickTeam(label: string) {
    selectByLabel(teamSelect(), label);
    fixture.detectChanges();
  }

  function select(): HTMLSelectElement {
    return element.querySelector("select[formControlName=group]");
  }

  function pick(label: string) {
    selectByLabel(select(), label);
    fixture.detectChanges();
  }

  function newGroup(): HTMLInputElement {
    return element.querySelector("input[formControlName=newGroup]");
  }

  function saveButton(): HTMLButtonElement {
    return element.querySelector<HTMLButtonElement>("button[type=submit]");
  }

  function save() {
    saveButton().click();
    return controller.expectOne(`/api/projects/${PROJECT_A_ID}/settings`);
  }

  function keepDeploys(): HTMLInputElement {
    return element.querySelector("[data-testid=project-keep-deploys]");
  }

  function typeKeepDeploys(text: string) {
    const input = keepDeploys();
    input.value = text;
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new Event("blur"));
    fixture.detectChanges();
  }

  afterEach(() => controller.verify());

  describe("Keep last deploys (ADR 0023)", () => {
    it("prefills the Project's setting", async () => {
      vi.useFakeTimers();
      setup(undefined, { keepDeploys: 5 });

      expect(keepDeploys().value).toBe("5");
      fixture.destroy();
    });

    it("sends null to keep every version when empty", async () => {
      vi.useFakeTimers();
      setup();

      const request = save();
      request.flush({});
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(keepDeploys().value).toBe("");
      expect(request.request.body).toEqual(
        expect.objectContaining({ keepDeploys: null }),
      );
      fixture.destroy();
    });

    it("sends the number of versions to keep", async () => {
      vi.useFakeTimers();
      setup(undefined, { keepDeploys: 5 });
      typeKeepDeploys("3");

      const request = save();
      request.flush({ keepDeploys: 3 });
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(request.request.body).toEqual(
        expect.objectContaining({ keepDeploys: 3 }),
      );
      fixture.destroy();
    });

    it("sends null once the field is cleared", async () => {
      vi.useFakeTimers();
      setup(undefined, { keepDeploys: 5 });
      typeKeepDeploys("");

      const request = save();
      request.flush({});
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(request.request.body).toEqual(
        expect.objectContaining({ keepDeploys: null }),
      );
      fixture.destroy();
    });

    it("keeps at least 2 versions", async () => {
      vi.useFakeTimers();
      setup();

      typeKeepDeploys("1");

      expect(keepDeploys().value).toBe("1");
      expect(saveButton().disabled).toBe(true);
      expect(fieldError(element.querySelector("tui-error"))).toBe(
        "Keep at least 2 deploys, or leave it empty to keep all.",
      );
      fixture.destroy();
    });
  });

  describe("the SLA (#1180)", () => {
    function slaInput(unit: "minutes" | "seconds"): HTMLInputElement {
      return element.querySelector(`[data-testid=project-sla-${unit}]`);
    }

    function typeSla(unit: "minutes" | "seconds", text: string) {
      const input = slaInput(unit);
      input.value = text;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    }

    async function saved() {
      const request = save();
      request.flush({});
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      return request.request.body as { slaSeconds?: number | null };
    }

    it("prefills it in minutes and seconds", async () => {
      vi.useFakeTimers();
      setup(undefined, { slaSeconds: 90 });

      expect(slaInput("minutes").value).toBe("1");
      expect(slaInput("seconds").value).toBe("30");
      fixture.destroy();
    });

    it("sends it in seconds", async () => {
      vi.useFakeTimers();
      setup();
      typeSla("minutes", "2");
      typeSla("seconds", "5");

      const body = await saved();

      expect(body.slaSeconds).toBe(125);
      fixture.destroy();
    });

    it("sends null once both fields are cleared", async () => {
      vi.useFakeTimers();
      setup(undefined, { slaSeconds: 90 });
      typeSla("minutes", "");
      typeSla("seconds", "");

      const body = await saved();

      expect(body.slaSeconds).toBeNull();
      fixture.destroy();
    });

    it.each([
      { minutes: "0", seconds: "0" },
      { minutes: "1440", seconds: "1" },
    ])("refuses $minutes min $seconds s", ({ minutes, seconds }) => {
      vi.useFakeTimers();
      setup();

      typeSla("minutes", minutes);
      typeSla("seconds", seconds);

      expect(saveButton().disabled).toBe(true);
      expect(
        fieldError(element.querySelector("[data-testid=project-sla-error]")),
      ).toBe("Enter 1 second to 24 hours, or leave it empty for no SLA.");
      fixture.destroy();
    });

    it("only shows it to who may not change it, and leaves it out", async () => {
      vi.useFakeTimers();
      setup(undefined, { slaSeconds: 90, access: lockedAccessPlain() });

      const body = await saved();

      expect(slaInput("minutes")).toBeNull();
      expect(
        element
          .querySelector("[data-testid=project-sla-text]")
          .textContent.trim(),
      ).toBe("SLA: 1m 30s");
      expect(body).not.toHaveProperty("slaSeconds");
      fixture.destroy();
    });
  });

  it("selects the current folder among existing ones", async () => {
    vi.useFakeTimers();
    setup("Marketing");

    expect(
      element.querySelector("label[for=project-folder]").textContent.trim(),
    ).toBe("Folder");
    expect(optionLabels(select())).toEqual([
      "No folder",
      "Marketing",
      "Sales",
      "+ New folder…",
    ]);
    expect(selectedLabel(select())).toBe("Marketing");
    expect(newGroup()).toBeNull();
    fixture.destroy();
  });

  it("keeps a current folder missing from the suggestions", async () => {
    vi.useFakeTimers();
    setup("Legacy");

    expect(optionLabels(select())).toContain("Legacy");
    expect(selectedLabel(select())).toBe("Legacy");
    fixture.destroy();
  });

  it("shows a project outside any folder as in no folder", async () => {
    vi.useFakeTimers();
    setup();

    expect(selectedLabel(select())).toBe("No folder");
    fixture.destroy();
  });

  it("saves a selected folder and emits the update", async () => {
    vi.useFakeTimers();
    setup();
    const emitted: Project[] = [];
    fixture.componentInstance.updated.subscribe((p) => emitted.push(p));
    pick("Sales");

    const request = save();
    request.flush({ group: "Sales" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual(
      expect.objectContaining({ group: "Sales" }),
    );
    expect(emitted.map((p) => p.group)).toEqual(["Sales"]);
    fixture.destroy();
  });

  it("saves a trimmed new folder", async () => {
    vi.useFakeTimers();
    setup("Marketing");
    pick("+ New folder…");
    newGroup().value = "  Support ";
    newGroup().dispatchEvent(new Event("input"));
    fixture.detectChanges();

    const request = save();
    request.flush({ group: "Support" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ group: "Support" }),
    );
    fixture.destroy();
  });

  it("requires a name for a new folder", async () => {
    vi.useFakeTimers();
    setup();
    pick("+ New folder…");
    newGroup().value = "   ";
    newGroup().dispatchEvent(new Event("input"));

    fixture.detectChanges();

    expect(saveButton().disabled).toBe(true);
    fixture.destroy();
  });

  it("removes the folder when no folder is selected", async () => {
    vi.useFakeTimers();
    setup("Marketing");
    pick("No folder");

    const request = save();
    request.flush({ group: null });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ group: null }),
    );
    fixture.destroy();
  });

  it("tells that a rejected folder was not saved", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    setup();
    pick("Sales");

    save().flush("Folder name is too long", {
      status: 400,
      statusText: "Bad Request",
    });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    const alert = element.querySelector("[role=alert]");
    expect(alert.textContent).toContain("Folder name is too long");
    expect(alert.textContent).toContain("Your data were not saved!");
    fixture.destroy();
  });

  it("offers personal and the user's Teams, personal by default", async () => {
    vi.useFakeTimers();
    setup();

    expect(
      element.querySelector("label[for=project-team]").textContent.trim(),
    ).toBe("Team");
    expect(optionLabels(teamSelect())).toEqual([
      "Personal",
      "Design",
      "Research",
    ]);
    expect(selectedLabel(teamSelect())).toBe("Personal");
    expect(teamSelect().disabled).toBe(false);
    fixture.destroy();
  });

  it("leaves the Team out when it did not change", async () => {
    vi.useFakeTimers();
    setup(undefined, { team: { _id: TEAM_ID, name: "Design" } });
    pick("Sales");

    const request = save();
    request.flush({ group: "Sales", team: { _id: TEAM_ID, name: "Design" } });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(selectedLabel(teamSelect())).toBe("Design");
    expect(request.request.body).not.toHaveProperty("team");
    fixture.destroy();
  });

  it("shares the project with a picked Team", async () => {
    vi.useFakeTimers();
    setup();
    pickTeam("Research");

    const request = save();
    request.flush({ team: { _id: "team_research", name: "Research" } });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ team: { _id: "team_research" } }),
    );
    fixture.destroy();
  });

  it("makes a Team project personal with a null Team", async () => {
    vi.useFakeTimers();
    setup(undefined, { team: { _id: TEAM_ID, name: "Design" } });
    pickTeam("Personal");

    const request = save();
    request.flush({ group: null });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ team: null }),
    );
    fixture.destroy();
  });

  it("keeps the project's Team listed when the owner left it", async () => {
    vi.useFakeTimers();
    setup(undefined, {
      team: { _id: "team_old", name: "Old team" },
      teams: [teamPlain()],
    });

    expect(optionLabels(teamSelect())).toEqual([
      "Personal",
      "Design",
      "Old team",
    ]);
    expect(selectedLabel(teamSelect())).toBe("Old team");
    fixture.destroy();
  });

  it("shows the Team to a member but lets only the owner change it", async () => {
    vi.useFakeTimers();
    setup(undefined, {
      user: "editor",
      team: { _id: TEAM_ID, name: "Design" },
      teams: [teamPlain()],
      access: { edit: true, transfer: false },
    });

    expect(selectedLabel(teamSelect())).toBe("Design");
    expect(teamSelect().disabled).toBe(true);
    expect(
      element.querySelector("[data-testid=project-team-hint]").textContent,
    ).toContain("Only the project's owner or an admin");
    fixture.destroy();
  });

  it("lets an admin change another user's project Team", async () => {
    vi.useFakeTimers();
    setup(undefined, { user: "admin", access: adminAccessPlain() });

    expect(teamSelect().disabled).toBe(false);
    expect(element.querySelector("[data-testid=project-team-hint]")).toBeNull();
    fixture.destroy();
  });

  it("tells why a Team was refused", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    setup();
    pickTeam("Design");

    save().flush("You aren't a member of this team", {
      status: 400,
      statusText: "Bad Request",
    });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(element.querySelector("[role=alert]").textContent).toContain(
      "You aren't a member of this team",
    );
    fixture.destroy();
  });

  describe("lock (ADR 0019)", () => {
    const LOCK = {
      createdBy: { _id: "admin-user", name: "Ada" },
      createdAt: "2025-02-01T00:00:00.000Z",
    };

    function lockSwitch(): HTMLInputElement {
      return element.querySelector("[data-testid=project-lock]");
    }

    it("hides the lock from a non-admin", async () => {
      vi.useFakeTimers();
      setup(undefined, { lock: LOCK });

      expect(lockSwitch()).toBeNull();
      fixture.destroy();
    });

    it("lets an admin lock the project", async () => {
      vi.useFakeTimers();
      setup(undefined, { user: "admin" });
      const emitted: (ProjectLock | null)[] = [];
      fixture.componentInstance.lockChanged.subscribe((l) => emitted.push(l));

      // a disabled input ignores a click: Taiga disables a switch without a
      // form control (#715)
      expect(lockSwitch().disabled).toBe(false);
      expect(lockSwitch().checked).toBe(false);
      lockSwitch().click();
      fixture.detectChanges();
      expect(lockSwitch().disabled).toBe(true);
      const request = controller.expectOne(
        `/api/projects/${PROJECT_A_ID}/lock`,
      );
      request.flush(LOCK);
      fixture.detectChanges();

      expect(request.request.method).toBe("PUT");
      expect(lockSwitch().checked).toBe(true);
      expect(lockSwitch().disabled).toBe(false);
      expect(
        element.querySelector("[data-testid=project-lock-hint]").textContent,
      ).toContain("without Save");
      expect(emitted[0]?.createdBy.name).toBe("Ada");
      expect(fixture.componentInstance.lock()).toBe(emitted[0]);
      fixture.destroy();
    });

    it("lets an admin unlock the project", async () => {
      vi.useFakeTimers();
      setup(undefined, { user: "admin", lock: LOCK });
      const emitted: (ProjectLock | null)[] = [];
      fixture.componentInstance.lockChanged.subscribe((l) => emitted.push(l));

      expect(lockSwitch().checked).toBe(true);
      lockSwitch().click();
      const request = controller.expectOne(
        `/api/projects/${PROJECT_A_ID}/lock`,
      );
      request.flush(null);
      fixture.detectChanges();

      expect(request.request.method).toBe("DELETE");
      expect(lockSwitch().checked).toBe(false);
      expect(emitted).toEqual([null]);
      expect(fixture.componentInstance.lock()).toBeNull();
      fixture.destroy();
    });

    it("turns the switch back when locking fails", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 403");
      setup(undefined, { user: "admin" });
      const emitted: (ProjectLock | null)[] = [];
      fixture.componentInstance.lockChanged.subscribe((l) => emitted.push(l));

      lockSwitch().click();
      controller
        .expectOne(`/api/projects/${PROJECT_A_ID}/lock`)
        .flush("Only an admin can lock or unlock a project", {
          status: 403,
          statusText: "Forbidden",
        });
      fixture.detectChanges();

      expect(lockSwitch().checked).toBe(false);
      expect(lockSwitch().disabled).toBe(false);
      expect(emitted).toEqual([]);
      expect(element.querySelector("[role=alert]").textContent).toContain(
        "Only an admin can lock or unlock a project",
      );
      fixture.destroy();
    });
  });

  describe("archive (ADR 0042)", () => {
    const ARCHIVE = {
      createdBy: { _id: "owner-user", name: "Olga" },
      createdAt: "2025-03-01T00:00:00.000Z",
    };
    const MAY_ARCHIVE = { archive: true };
    const URL = `/api/projects/${PROJECT_A_ID}/archive`;

    function archiveSwitch(): HTMLInputElement {
      return element.querySelector("[data-testid=project-archive]");
    }

    function changes() {
      const emitted: (ProjectArchive | null)[] = [];
      fixture.componentInstance.archiveChanged.subscribe((a) =>
        emitted.push(a),
      );
      return emitted;
    }

    /** Answers the confirmation before it is asked; returns what it asked. */
    function answerConfirm(confirmed: boolean) {
      return vi
        .spyOn(TestBed.inject(TuiDialogService), "open")
        .mockReturnValue(of(confirmed));
    }

    it("hides the switch from whoever may not archive", async () => {
      vi.useFakeTimers();
      setup(undefined, { access: { archive: false } });

      expect(archiveSwitch()).toBeNull();
      fixture.destroy();
    });

    it("archives a project without deploys at once", async () => {
      vi.useFakeTimers();
      setup(undefined, { access: MAY_ARCHIVE });
      const emitted = changes();
      const confirm = answerConfirm(true);

      archiveSwitch().click();
      fixture.detectChanges();
      controller
        .expectOne((r) => r.method === "GET" && r.url === URL)
        .flush({ deploys: 0 });
      controller
        .expectOne((r) => r.method === "PUT" && r.url === URL)
        .flush(ARCHIVE);
      fixture.detectChanges();

      expect(confirm).not.toHaveBeenCalled();
      expect(archiveSwitch().checked).toBe(true);
      expect(archiveSwitch().disabled).toBe(false);
      expect(emitted[0]?.createdBy.name).toBe("Olga");
      fixture.destroy();
    });

    it("asks before archiving a project with deploys", async () => {
      vi.useFakeTimers();
      setup(undefined, { access: MAY_ARCHIVE });
      const emitted = changes();
      const confirm = answerConfirm(true);

      archiveSwitch().click();
      controller
        .expectOne((r) => r.method === "GET" && r.url === URL)
        .flush({ deploys: 2 });
      controller
        .expectOne((r) => r.method === "PUT" && r.url === URL)
        .flush(ARCHIVE);
      fixture.detectChanges();

      const [, options] = confirm.mock.calls[0];
      expect((options.data as { content: string }).content).toContain(
        "Its 2 deploys stop answering calls",
      );
      expect(emitted).toHaveLength(1);
      fixture.destroy();
    });

    it("leaves the project as it was when the question is cancelled", async () => {
      vi.useFakeTimers();
      setup(undefined, { access: MAY_ARCHIVE });
      const emitted = changes();
      answerConfirm(false);

      archiveSwitch().click();
      controller
        .expectOne((r) => r.method === "GET" && r.url === URL)
        .flush({ deploys: 1 });
      fixture.detectChanges();

      controller.expectNone((r) => r.method === "PUT" && r.url === URL);
      expect(archiveSwitch().checked).toBe(false);
      expect(archiveSwitch().disabled).toBe(false);
      expect(emitted).toEqual([]);
      fixture.destroy();
    });

    it("leaves it as it was when the question is closed with Esc", async () => {
      vi.useFakeTimers();
      setup(undefined, { access: MAY_ARCHIVE });
      // Taiga completes the dialog without a value
      vi.spyOn(TestBed.inject(TuiDialogService), "open").mockReturnValue(EMPTY);

      archiveSwitch().click();
      controller
        .expectOne((r) => r.method === "GET" && r.url === URL)
        .flush({ deploys: 1 });
      fixture.detectChanges();

      controller.expectNone((r) => r.method === "PUT" && r.url === URL);
      expect(archiveSwitch().checked).toBe(false);
      expect(archiveSwitch().disabled).toBe(false);
      fixture.destroy();
    });

    it("unarchives an archived project without asking", async () => {
      vi.useFakeTimers();
      setup(undefined, { access: MAY_ARCHIVE, archive: ARCHIVE });
      const emitted = changes();

      expect(archiveSwitch().checked).toBe(true);
      archiveSwitch().click();
      const request = controller.expectOne(URL);
      request.flush(null);
      fixture.detectChanges();

      expect(request.request.method).toBe("DELETE");
      expect(archiveSwitch().checked).toBe(false);
      expect(emitted).toEqual([null]);
      fixture.destroy();
    });

    it("turns the switch back when archiving is refused", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 403");
      setup(undefined, { access: MAY_ARCHIVE });
      const emitted = changes();

      archiveSwitch().click();
      controller
        .expectOne(URL)
        .flush(
          "This project is locked: only an admin can archive or unarchive it",
          { status: 403, statusText: "Forbidden" },
        );
      fixture.detectChanges();

      expect(archiveSwitch().checked).toBe(false);
      expect(emitted).toEqual([]);
      expect(element.querySelector("[role=alert]").textContent).toContain(
        "only an admin can archive or unarchive it",
      );
      fixture.destroy();
    });
  });
});
