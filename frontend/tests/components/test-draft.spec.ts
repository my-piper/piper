import { TestBed } from "@angular/core/testing";
import { TestDraftComponent } from "src/app/test-draft/test-draft.component";
import { DeployDraft } from "src/models/deploy-draft";
import { ProjectAccess } from "src/models/project";
import { toInstance } from "src/utils/models";
import { projectA } from "../fixtures/models";
import {
  PROJECT_A_ID,
  smallGraphPipeline,
  viewerAccessPlain,
} from "../fixtures/plain";
import { configureAppTestingModule } from "../helpers/editor";

/** The Draft as GET /api/projects/:project/drafts/:slug answers it. */
function draftOf(changes: object): DeployDraft {
  return toInstance(
    {
      _id: "demo",
      slug: "demo",
      whatIsChanged: "Summaries are shorter",
      draftedBy: { _id: "owner-user", name: "Owner" },
      draftedAt: "2026-01-02T00:00:00.000Z",
      project: { _id: PROJECT_A_ID, title: "Project A" },
      pipeline: smallGraphPipeline(),
      launchRequest: {},
      ...changes,
    },
    DeployDraft,
  );
}

describe("TestDraftComponent", () => {
  for (const { name, changes, expected } of [
    {
      name: "the canvas value of a required input",
      changes: {
        strictInputs: true,
        launchRequest: { inputs: { topic: "Cats" } },
      },
      expected: { topic: "Cats" },
    },
    {
      name: "null for a required input without a value the tester must send",
      changes: { strictInputs: true },
      expected: { topic: null },
    },
    {
      name: "no required input without a value on a Draft frozen before",
      changes: {},
      expected: {},
    },
  ]) {
    it(`starts from ${name}`, () => {
      configureAppTestingModule();
      const fixture = TestBed.createComponent(TestDraftComponent);
      fixture.componentRef.setInput("draft", draftOf(changes));

      fixture.detectChanges();

      expect(JSON.parse(fixture.componentInstance.inputs.value)).toEqual(
        expected,
      );
    });
  }

  it("offers no test to a viewer of the project's Team", () => {
    configureAppTestingModule();
    const viewed = projectA();
    viewed.access = toInstance(viewerAccessPlain(), ProjectAccess);
    const fixture = TestBed.createComponent(TestDraftComponent);
    const run = () =>
      fixture.nativeElement.querySelector("[data-testid=draft-test-run]");
    fixture.componentRef.setInput("draft", draftOf({}));
    fixture.componentRef.setInput("project", projectA());
    fixture.detectChanges();
    const member = !!run();

    fixture.componentRef.setInput("project", viewed);
    fixture.detectChanges();

    expect({ member, viewer: !!run() }).toEqual({
      member: true,
      viewer: false,
    });
  });
});
