import { HttpTestingController } from "@angular/common/http/testing";
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from "@angular/core/testing";
import { ProjectSettingsComponent } from "src/app/project-settings/project-settings.component";
import { Project, ProjectLock } from "src/models/project";
import { toInstance } from "src/utils/models";
import {
  PROJECT_A_ID,
  projectAPlain,
  TEAM_ID,
  teamPlain,
  UserKind,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule, finish } from "../helpers/editor";
import { optionLabels, selectByLabel, selectedLabel } from "../helpers/taiga";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/**
 * GET /api/projects/groups lists existing Folders for the dropdown and
 * POST /api/projects/:_id/settings stores the trimmed Folder (`group` on the
 * wire) or null (backend/api/projects/update-project-settings.ts). The Team
 * select lists GET /api/teams; settings send `team` only when it changed.
 */
const UI_DELAY = 250;

describe("ProjectSettingsComponent", () => {
  useZonelessChangeDetection();

  let fixture: ComponentFixture<ProjectSettingsComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup(
    group?: string,
    {
      user = "owner" as UserKind,
      team = undefined as object | undefined,
      lock = undefined as object | undefined,
      teams = [teamPlain(), teamPlain("Research", ["owner"], "team_research")],
    } = {},
  ) {
    seedAuthorization(userPlain(user));
    configureAppTestingModule([], { nativeSelect: true });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ProjectSettingsComponent);
    fixture.componentRef.setInput(
      "project",
      toInstance({ ...projectAPlain(), group, team, lock }, Project),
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

  afterEach(() => controller.verify());

  it("selects the current folder among existing ones", fakeAsync(() => {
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
    finish();
  }));

  it("keeps a current folder missing from the suggestions", fakeAsync(() => {
    setup("Legacy");

    expect(optionLabels(select())).toContain("Legacy");
    expect(selectedLabel(select())).toBe("Legacy");
    fixture.destroy();
    finish();
  }));

  it("shows a project outside any folder as in no folder", fakeAsync(() => {
    setup();

    expect(selectedLabel(select())).toBe("No folder");
    fixture.destroy();
    finish();
  }));

  it("saves a selected folder and emits the update", fakeAsync(() => {
    setup();
    const emitted: Project[] = [];
    fixture.componentInstance.updated.subscribe((p) => emitted.push(p));
    pick("Sales");

    const request = save();
    request.flush({ group: "Sales" });
    tick(UI_DELAY);

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual(
      expect.objectContaining({ group: "Sales" }),
    );
    expect(emitted.map((p) => p.group)).toEqual(["Sales"]);
    fixture.destroy();
    finish();
  }));

  it("saves a trimmed new folder", fakeAsync(() => {
    setup("Marketing");
    pick("+ New folder…");
    newGroup().value = "  Support ";
    newGroup().dispatchEvent(new Event("input"));
    fixture.detectChanges();

    const request = save();
    request.flush({ group: "Support" });
    tick(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ group: "Support" }),
    );
    fixture.destroy();
    finish();
  }));

  it("requires a name for a new folder", fakeAsync(() => {
    setup();
    pick("+ New folder…");
    newGroup().value = "   ";
    newGroup().dispatchEvent(new Event("input"));

    fixture.detectChanges();

    expect(saveButton().disabled).toBe(true);
    fixture.destroy();
    finish();
  }));

  it("removes the folder when no folder is selected", fakeAsync(() => {
    setup("Marketing");
    pick("No folder");

    const request = save();
    request.flush({ group: null });
    tick(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ group: null }),
    );
    fixture.destroy();
    finish();
  }));

  it("tells that a rejected folder was not saved", fakeAsync(() => {
    expectConsoleError("Process HTTP error 400");
    setup();
    pick("Sales");

    save().flush("Folder name is too long", {
      status: 400,
      statusText: "Bad Request",
    });
    tick(UI_DELAY);
    fixture.detectChanges();

    const alert = element.querySelector("[role=alert]");
    expect(alert.textContent).toContain("Folder name is too long");
    expect(alert.textContent).toContain("Your data were not saved!");
    fixture.destroy();
    finish();
  }));

  it("offers personal and the user's Teams, personal by default", fakeAsync(() => {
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
    finish();
  }));

  it("leaves the Team out when it did not change", fakeAsync(() => {
    setup(undefined, { team: { _id: TEAM_ID, name: "Design" } });
    pick("Sales");

    const request = save();
    request.flush({ group: "Sales", team: { _id: TEAM_ID, name: "Design" } });
    tick(UI_DELAY);

    expect(selectedLabel(teamSelect())).toBe("Design");
    expect(request.request.body).not.toHaveProperty("team");
    fixture.destroy();
    finish();
  }));

  it("shares the project with a picked Team", fakeAsync(() => {
    setup();
    pickTeam("Research");

    const request = save();
    request.flush({ team: { _id: "team_research", name: "Research" } });
    tick(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ team: { _id: "team_research" } }),
    );
    fixture.destroy();
    finish();
  }));

  it("makes a Team project personal with a null Team", fakeAsync(() => {
    setup(undefined, { team: { _id: TEAM_ID, name: "Design" } });
    pickTeam("Personal");

    const request = save();
    request.flush({ group: null });
    tick(UI_DELAY);

    expect(request.request.body).toEqual(
      expect.objectContaining({ team: null }),
    );
    fixture.destroy();
    finish();
  }));

  it("keeps the project's Team listed when the owner left it", fakeAsync(() => {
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
    finish();
  }));

  it("shows the Team to a member but lets only the owner change it", fakeAsync(() => {
    setup(undefined, {
      user: "editor",
      team: { _id: TEAM_ID, name: "Design" },
      teams: [teamPlain()],
    });

    expect(selectedLabel(teamSelect())).toBe("Design");
    expect(teamSelect().disabled).toBe(true);
    expect(
      element.querySelector("[data-testid=project-team-hint]").textContent,
    ).toContain("Only the project's owner or an admin");
    fixture.destroy();
    finish();
  }));

  it("lets an admin change another user's project Team", fakeAsync(() => {
    setup(undefined, { user: "admin" });

    expect(teamSelect().disabled).toBe(false);
    expect(element.querySelector("[data-testid=project-team-hint]")).toBeNull();
    fixture.destroy();
    finish();
  }));

  it("tells why a Team was refused", fakeAsync(() => {
    expectConsoleError("Process HTTP error 400");
    setup();
    pickTeam("Design");

    save().flush("You aren't a member of this team", {
      status: 400,
      statusText: "Bad Request",
    });
    tick(UI_DELAY);
    fixture.detectChanges();

    expect(element.querySelector("[role=alert]").textContent).toContain(
      "You aren't a member of this team",
    );
    fixture.destroy();
    finish();
  }));

  describe("lock (ADR 0019)", () => {
    const LOCK = {
      createdBy: { _id: "admin-user", name: "Ada" },
      createdAt: "2025-02-01T00:00:00.000Z",
    };

    function lockSwitch(): HTMLInputElement {
      return element.querySelector("[data-testid=project-lock]");
    }

    it("hides the lock from a non-admin", fakeAsync(() => {
      setup(undefined, { lock: LOCK });

      expect(lockSwitch()).toBeNull();
      fixture.destroy();
      finish();
    }));

    it("lets an admin lock the project", fakeAsync(() => {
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
      finish();
    }));

    it("lets an admin unlock the project", fakeAsync(() => {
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
      finish();
    }));

    it("turns the switch back when locking fails", fakeAsync(() => {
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
      finish();
    }));
  });
});
