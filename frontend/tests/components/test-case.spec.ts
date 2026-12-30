import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { TestCaseComponent } from "src/app/test-case/test-case.component";
import { UI_DELAY } from "src/consts/ui";
import { TestCase } from "src/models/test-case";
import { projectWith, testCase } from "../fixtures/models";
import {
  launchRequestPlain,
  lockedAccessPlain,
  projectAPlain,
  PROJECT_A_ID,
  testedPipelinePlain,
  userPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { setRouteInputs } from "../helpers/component";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

const CASES_URL = `/api/projects/${PROJECT_A_ID}/test-cases`;

/**
 * The editor as its route renders it: `project` is the routed Project and
 * `testCase` the resolved case, absent on `tests/new`.
 */
function setup({
  stored,
  access,
  configured = false,
  form = true,
}: {
  stored?: TestCase;
  access?: object;
  configured?: boolean;
  form?: boolean;
} = {}) {
  if (!configured) {
    seedAuthorization(userPlain());
    // the kind of each Check is a native select; a refusal has no form
    configureAppTestingModule([], { nativeSelect: form });
  }
  const fixture = TestBed.createComponent(TestCaseComponent);
  const project = projectWith(testedPipelinePlain(), {
    ...projectAPlain(),
    launchRequest: launchRequestPlain(),
    ...(access ? { access } : {}),
  });
  setRouteInputs(fixture, { project, testCase: stored });
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
  const component = fixture.componentInstance;
  const element: HTMLElement = fixture.nativeElement;
  const saved: TestCase[] = [];
  component.saved.subscribe((c) => saved.push(c));
  const find = (testid: string) =>
    element.querySelector<HTMLElement>(`[data-testid=${testid}]`);

  return {
    fixture,
    component,
    controller,
    saved,
    find,
    /** Chooses the kind of an output's Check, as its select does. */
    choose: (
      output: string,
      kind: "produced" | "equals" | "contains" | "matches",
    ) => {
      component.checksGroup.controls[output].controls.kind.setValue(kind);
      component.kindChanged(output);
      fixture.detectChanges();
    },
    save: () => {
      find("test-case-save").click();
      fixture.detectChanges();
    },
    settle: async () => {
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();
    },
  };
}

describe("TestCaseComponent", () => {
  it("creates a case from the name, the inputs with a value and the chosen Checks", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.component.name.setValue("  Cats summary ");
    page.component.inputsGroup.controls["topic"].setValue("Cats");
    page.choose("summary", "contains");
    page.component.checksGroup.controls["summary"].controls.expected.setValue(
      "cat",
    );
    page.choose("picture", "produced");

    page.save();
    const request = page.controller.expectOne(
      (r) => r.method === "POST" && r.url === CASES_URL,
    );
    request.flush({ ...request.request.body, _id: "01JNEW" });
    await page.settle();

    expect(request.request.body).toEqual({
      name: "Cats summary",
      description: "",
      inputs: { topic: "Cats" },
      checks: [
        { output: "summary", kind: "contains", expected: "cat" },
        { output: "picture", kind: "produced" },
      ],
    });
    expect(page.saved.map(({ _id }) => _id)).toEqual(["01JNEW"]);
    page.controller.verify();
  });

  it("sends nothing while a required input has no value", () => {
    const page = setup();
    page.component.name.setValue("No topic");

    page.save();

    expect(
      page.find("test-case-input-topic").querySelector(".problem"),
    ).not.toBeNull();
    page.controller.verify();
  });

  it("asks for the expected value of a Check that compares", () => {
    const page = setup();
    page.component.name.setValue("Equals nothing");
    page.component.inputsGroup.controls["topic"].setValue("Cats");
    page.choose("summary", "equals");

    page.save();

    expect(page.find("test-case-problem").textContent).toContain(
      "needs an expected value",
    );
    page.controller.verify();
  });

  it("refuses a regular expression that doesn't compile", () => {
    const page = setup();
    page.component.name.setValue("Bad pattern");
    page.component.inputsGroup.controls["topic"].setValue("Cats");
    page.choose("summary", "matches");
    page.component.checksGroup.controls["summary"].controls.expected.setValue(
      "(cat",
    );

    page.save();

    expect(page.find("test-case-problem").textContent).toContain("is invalid");
    page.controller.verify();
  });

  it("offers an image output only to be produced", () => {
    const page = setup();

    const kinds = page.component
      .outputs()
      .map(({ key, kinds }) => [key, kinds]);

    expect(kinds).toEqual([
      ["summary", ["none", "produced", "equals", "contains", "matches"]],
      ["picture", ["none", "produced"]],
    ]);
  });

  it("opens a stored case with its values and replaces it on save", async () => {
    vi.useFakeTimers();
    const stored = testCase();
    const page = setup({ stored });

    const shown = page.component.form.getRawValue();
    page.component.name.setValue("Cats, renamed");
    page.save();
    const request = page.controller.expectOne(
      (r) => r.method === "PUT" && r.url === `${CASES_URL}/${stored._id}`,
    );
    request.flush({ ...request.request.body, _id: stored._id });
    await page.settle();

    expect(shown).toMatchObject({
      name: "Cats summary",
      inputs: { topic: "Cats", count: null },
      checks: {
        summary: { kind: "contains", expected: "cat" },
        picture: { kind: "produced", expected: null },
      },
    });
    expect(request.request.body.name).toBe("Cats, renamed");
    expect(page.saved).toHaveLength(1);
    page.controller.verify();
  });

  it("starts a boolean input as the value its switch shows", () => {
    const pipeline = testedPipelinePlain();
    (pipeline["inputs"] as Record<string, object>)["loud"] = {
      order: 3,
      title: "Loud",
      type: "boolean",
      required: true,
    };
    seedAuthorization(userPlain());
    configureAppTestingModule([], { nativeSelect: true });
    const fixture = TestBed.createComponent(TestCaseComponent);

    setRouteInputs(fixture, { project: projectWith(pipeline) });
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .match("/api/me")
      .forEach((r) => r.flush(userPlain()));

    const { loud } = fixture.componentInstance.inputsGroup.controls;
    expect(loud.value).toBe(false);
    expect(loud.valid).toBe(true);
  });

  describe("drafted from a launch (?launch=)", () => {
    const DRAFT_URL = "/api/launches/launch-1/test-case";
    const draft = {
      project: PROJECT_A_ID,
      inputs: { topic: "Cats", count: 3 },
      checks: [
        { output: "summary", kind: "equals", expected: "A cat sleeps" },
        { output: "picture", kind: "produced" },
      ],
    };

    async function drafted(
      answer: object | null,
      options: Parameters<typeof setup>[0] = {},
    ) {
      seedAuthorization(userPlain());
      configureAppTestingModule([], { nativeSelect: options.form ?? true });
      await TestBed.inject(Router).navigateByUrl("/?launch=launch-1");
      const page = setup({ ...options, configured: true });
      const request = page.controller.match(
        (r) => r.method === "GET" && r.url === DRAFT_URL,
      );
      if (answer) {
        request.forEach((r) => r.flush(answer));
      } else {
        request.forEach((r) =>
          r.flush("This launch is still running", {
            status: 400,
            statusText: "Bad Request",
          }),
        );
      }
      // a refusal opens the error dialog, which needs the app's root
      if (answer) {
        page.fixture.detectChanges();
      }
      return { ...page, asked: request.length };
    }

    it("fills the inputs and a check per output, and saves them as a new case", async () => {
      vi.useFakeTimers();
      const page = await drafted(draft);
      page.component.name.setValue("Cats from a launch");

      page.save();
      const request = page.controller.expectOne(
        (r) => r.method === "POST" && r.url === CASES_URL,
      );
      request.flush({ ...request.request.body, _id: "01JNEW" });
      await page.settle();

      expect(page.find("test-case-from-launch")).not.toBeNull();
      expect(request.request.body).toEqual({
        name: "Cats from a launch",
        description: "",
        inputs: draft.inputs,
        checks: draft.checks,
      });
      page.controller.verify();
    });

    it("keeps the inputs, the checks and Save waiting for the draft", async () => {
      seedAuthorization(userPlain());
      configureAppTestingModule([], { nativeSelect: true });
      await TestBed.inject(Router).navigateByUrl("/?launch=launch-1");
      const page = setup({ configured: true });
      const waiting = {
        inputs: page.component.inputsGroup.disabled,
        checks: page.component.checksGroup.disabled,
        save: (page.find("test-case-save") as HTMLButtonElement).disabled,
      };

      page.save();
      page.controller
        .expectOne((r) => r.method === "GET" && r.url === DRAFT_URL)
        .flush(draft);
      page.fixture.detectChanges();

      expect(waiting).toEqual({ inputs: true, checks: true, save: true });
      expect(page.component.inputsGroup.enabled).toBe(true);
      expect(page.component.checksGroup.enabled).toBe(true);
      // the save asked for while waiting sent nothing
      page.controller.verify();
    });

    it("leaves the form empty for a draft of another project", async () => {
      const page = await drafted({ ...draft, project: "another" });

      expect(page.find("test-case-from-launch")).toBeNull();
      expect(page.component.inputsGroup.controls["topic"].value).toBeNull();
      page.controller.verify();
    });

    it("says why a launch can't be drafted from, and keeps the empty form", async () => {
      expectConsoleError("Process HTTP error 400");
      const page = await drafted(null);

      expect(page.component.error()?.message).toContain(
        "This launch is still running",
      );
      expect(page.component.inputsGroup.controls["topic"].value).toBeNull();
      page.controller.verify();
    });

    it.each([
      { who: "a stored case", options: () => ({ stored: testCase() }) },
      {
        who: "whoever can't edit",
        options: () => ({ access: viewerAccessPlain(), form: false }),
      },
    ])("asks nothing for $who", async ({ options }) => {
      const page = await drafted(draft, options());

      expect(page.asked).toBe(0);
      page.controller.verify();
    });
  });

  it("fills the inputs from the canvas values", () => {
    const page = setup();

    page.find("test-case-fill").click();

    expect(page.component.inputsGroup.getRawValue()).toEqual({
      topic: "Cats",
      count: null,
    });
  });

  it("says what a stored case names that the pipeline no longer has", () => {
    const stored = testCase({
      inputs: { topic: "Cats", style: "short" },
      checks: [{ output: "video", kind: "produced" }],
    });

    const page = setup({ stored });

    expect(page.find("test-case-gone").textContent).toContain("input «style»");
    expect(page.find("test-case-gone").textContent).toContain("output «video»");
  });

  it("shows a case read-only to whoever can't edit the Project", () => {
    const page = setup({ stored: testCase(), access: viewerAccessPlain() });

    expect(page.find("test-case-save")).toBeNull();
    expect(page.find("test-case-fill")).toBeNull();
    expect(page.component.form.disabled).toBe(true);
  });

  it("shows a case of a locked Project read-only to a non-admin", () => {
    const page = setup({ stored: testCase(), access: lockedAccessPlain() });

    expect(page.find("test-case-name")).not.toBeNull();
    expect(page.find("test-case-save")).toBeNull();
    expect(page.component.form.disabled).toBe(true);
  });

  it.each([
    {
      who: "a non-admin on a locked Project",
      access: lockedAccessPlain(),
      reason: "This project is locked: only an admin can change its tests.",
    },
    {
      who: "a Team viewer",
      access: viewerAccessPlain(),
      reason: "You can only view this project.",
    },
  ])("tells $who why no case can be added", ({ access, reason }) => {
    const page = setup({ access, form: false });

    expect(page.find("test-case-refused").textContent.trim()).toBe(reason);
    expect(page.find("test-case-name")).toBeNull();
  });
});
