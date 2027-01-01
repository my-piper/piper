import { ComponentFixture, TestBed } from "@angular/core/testing";
import { DraftChangesComponent } from "src/app/draft-changes/draft-changes.component";
import { DeployDraft } from "src/models/deploy-draft";
import { DraftChanges } from "src/models/draft-changes";
import { ProjectAccess } from "src/models/project";
import { toInstance } from "src/utils/models";
import { projectA } from "../fixtures/models";
import {
  draftChangesPlain,
  Plain,
  UserKind,
  userPlain,
  adminAccessPlain,
  lockedAccessPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import { stubMonacoEditor } from "../helpers/editor-stubs";

/** Wire contract: GET /api/projects/:project/draft-changes/[:prefix/]:slug. */
describe("DraftChangesComponent", () => {
  let fixture: ComponentFixture<DraftChangesComponent>;
  let element: HTMLElement;

  function setup(
    changes: Plain = {},
    { user = "owner" as UserKind, project = projectA() } = {},
  ) {
    seedAuthorization(userPlain(user));
    stubMonacoEditor();
    configureAppTestingModule();
    fixture = TestBed.createComponent(DraftChangesComponent);
    fixture.componentRef.setInput(
      "changes",
      toInstance({ ...draftChangesPlain(), ...changes }, DraftChanges),
    );
    fixture.componentRef.setInput("project", project);
    element = fixture.nativeElement;
    fixture.detectChanges();
  }

  const text = (selector: string) =>
    element.querySelector(selector)?.textContent.trim().replace(/\s+/g, " ");
  const same = { changed: false, current: {}, draft: {} };

  it("opens the first changed part, the current version on the left", () => {
    setup();

    expect(text("[data-testid=compared-versions]")).toBe(
      "Version 3 (current) → Draft",
    );
    expect(text("pre.original")).toBe("inputs: topic: Dogs");
    expect(text("pre.modified")).toBe("inputs: topic: Cats");
    expect(
      Array.from(element.querySelectorAll("[tuiTab]")).map(
        (tab) => !!tab.querySelector(".dot"),
      ),
    ).toEqual([false, true, false]);
  });

  it("names a changed secret when the shown Environments are equal", () => {
    setup({
      launchRequest: same,
      environment: { ...same, changed: true },
      secrets: ["API_KEY"],
    });

    expect(text("[data-testid=changed-secrets]")).toBe(
      "Secret API_KEY changed",
    );
    expect(element.querySelector("ngx-monaco-diff-editor")).toBeNull();
  });

  it("names the inputs callers must send from now on", () => {
    setup({ requiredInputs: ["topic", "tone"] });

    expect(text("[data-testid=newly-required-inputs]")).toBe(
      "Callers must now send the required inputs: topic, tone",
    );
  });

  for (const { changes, expected } of [
    {
      changes: { launchRequest: same, layoutOnly: true },
      expected: "Only the layout differs.",
    },
    { changes: { launchRequest: same }, expected: "No changes." },
    {
      changes: { current: null } as Plain,
      expected: "Nothing is deployed at this address yet.",
    },
  ]) {
    it(`says "${expected}" without a diff`, () => {
      setup(changes);

      expect(text("[data-testid=draft-changes-empty]")).toBe(expected);
      expect(element.querySelector("tui-tabs")).toBeNull();
    });
  }

  function publishButton(): HTMLButtonElement | null {
    return element.querySelector("[data-testid=draft-changes-publish]");
  }

  it("asks its host to publish the draft it shows", () => {
    setup();
    const published: DeployDraft[] = [];
    fixture.componentInstance.publish.subscribe((d) => published.push(d));

    publishButton()?.click();

    expect(published.map((d) => d.draftedAt.toISOString())).toEqual([
      "2026-03-01T09:00:00.000Z",
    ]);
  });

  it.each([
    { user: "owner" as UserKind, disabled: true },
    { user: "admin" as UserKind, disabled: false },
  ])(
    "keeps Publish for $user, disabled: $disabled, while the draft's tests failed",
    ({ user, disabled }) => {
      const tests = { status: "failed", reason: "1 test case failed" };

      setup(
        { draft: { ...(draftChangesPlain()["draft"] as Plain), tests } },
        { user },
      );

      expect(publishButton()?.disabled).toBe(disabled);
      expect(text("[data-testid=draft-changes-untested]")).toBe(
        disabled
          ? "1 test case failed: run the project's tests on this draft."
          : undefined,
      );
    },
  );

  it("offers no publishing to a viewer, nor to a non-admin while locked", () => {
    const viewed = projectA();
    viewed.access = toInstance(viewerAccessPlain(), ProjectAccess);
    const locked = projectA();
    locked.access = toInstance(lockedAccessPlain(), ProjectAccess);

    setup({}, { project: viewed });
    const viewer = !!publishButton();
    TestBed.resetTestingModule();
    setup({}, { project: locked });
    const owner = !!publishButton();
    TestBed.resetTestingModule();
    locked.access = toInstance(adminAccessPlain(), ProjectAccess);
    setup({}, { user: "admin", project: locked });
    const admin = !!publishButton();

    expect({ viewer, owner, admin }).toEqual({
      viewer: false,
      owner: false,
      admin: true,
    });
  });
});
