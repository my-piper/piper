import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideTaiga } from "@taiga-ui/core";
import { LaunchSettingsComponent } from "src/app/settings/launches/launch-settings.component";
import { UI_DELAY } from "src/consts/ui";
import { launchSettingsPlain, Plain, userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";

const SETTINGS_URL = "/api/settings/launches";

/**
 * GET /api/settings/launches shows the Launches section, with `?keepDays=`
 * counting what a lower value deletes; PUT saves it (ADR 0024,
 * backend/api/settings/launches.ts).
 */
function setup(settings: Plain = launchSettingsPlain()) {
  seedAuthorization(userPlain("admin"));
  TestBed.configureTestingModule({
    imports: [LaunchSettingsComponent],
    providers: [
      provideTaiga(),
      provideTestConfig(),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(LaunchSettingsComponent);
  const root = popupRoot();
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  controller
    .expectOne(
      (r) =>
        r.method === "GET" &&
        r.url === SETTINGS_URL &&
        !r.params.has("keepDays"),
    )
    .flush(settings);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const render = async () => {
    fixture.detectChanges();
    root.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
  };
  const days = () =>
    element.querySelector<HTMLInputElement>("[data-cy=launch-keep-days]");
  const typeDays = async (value: string) => {
    days().value = value;
    days().dispatchEvent(new Event("input"));
    await render();
  };
  const runs = () =>
    element.querySelector<HTMLInputElement>("[data-cy=keep-test-runs]");
  const typeRuns = async (value: string) => {
    runs().value = value;
    runs().dispatchEvent(new Event("input"));
    await render();
  };
  const save = async () => {
    element.querySelector<HTMLButtonElement>("[data-cy=launches-save]").click();
    await render();
  };
  const expectSave = () =>
    controller.expectOne((r) => r.method === "PUT" && r.url === SETTINGS_URL);
  const expectCount = (keepDays: number) =>
    controller.expectOne(
      (r) =>
        r.method === "GET" &&
        r.url === SETTINGS_URL &&
        r.params.get("keepDays") === String(keepDays),
    );
  return {
    controller,
    element,
    render,
    days,
    typeDays,
    runs,
    typeRuns,
    save,
    expectSave,
    expectCount,
  };
}

describe("LaunchSettingsComponent", () => {
  it("shows the stored days and who changed them", async () => {
    vi.useFakeTimers();

    const page = setup();

    expect(page.days().value).toBe("7");
    expect(
      page.element.querySelector("[data-cy=launches-changed]").textContent,
    ).toMatch(/Last changed by Ada Admin,\s+Nov 1, 2026/);
    page.controller.verify();
  });

  it("names the env seed as who changed it", async () => {
    vi.useFakeTimers();

    const page = setup({ ...launchSettingsPlain(), updatedBy: { _id: "env" } });

    expect(
      page.element.querySelector("[data-cy=launches-changed]").textContent,
    ).toContain("Last changed by the environment variables");
    page.controller.verify();
  });

  it("saves more days without asking", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeDays("30");

    await page.save();
    const request = page.expectSave();
    request.flush({ ...launchSettingsPlain(), keepDays: 30 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    await page.render();

    expect(openDialog()).toBeNull();
    expect(request.request.body).toEqual({ keepDays: 30 });
    expect(page.days().value).toBe("30");
    page.controller.verify();
  });

  it("confirms how many Launches fewer days delete, then saves", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeDays("3");

    await page.save();
    page.expectCount(3).flush({ ...launchSettingsPlain(), deletable: 42 });
    await page.render();
    const question = openDialog().textContent;
    page.controller.expectNone((r) => r.method === "PUT");
    dialogButton("Save").click();
    await page.render();
    const request = page.expectSave();
    request.flush({ ...launchSettingsPlain(), keepDays: 3 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(question).toContain(
      "42 ended Launches older than 3 days will be deleted within 5 minutes",
    );
    expect(request.request.body).toEqual({ keepDays: 3 });
    page.controller.verify();
  });

  it("saves more test runs without asking", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeRuns("20");

    await page.save();
    page.expectCount(7).flush(launchSettingsPlain());
    await page.render();
    const request = page.expectSave();
    request.flush({ ...launchSettingsPlain(), keepTestRuns: 20 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    await page.render();

    expect(openDialog()).toBeNull();
    expect(request.request.body).toEqual({ keepDays: 7, keepTestRuns: 20 });
    expect(page.runs().value).toBe("20");
    page.controller.verify();
  });

  it("asks before a count that is lower than the one stored since the page loaded", async () => {
    vi.useFakeTimers();
    const page = setup();
    // 5 on this page, raised to 20 by another admin: 8 would delete runs
    await page.typeRuns("8");

    await page.save();
    page.expectCount(7).flush({
      ...launchSettingsPlain(),
      keepTestRuns: 20,
      deletableTestRuns: 3,
    });
    await page.render();

    expect(openDialog()?.textContent).toContain("3 test runs");
    page.controller.verify();
  });

  it("confirms how many test runs keeping fewer deletes, then saves", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeRuns("2");

    await page.save();
    const count = page.expectCount(7);
    count.flush({
      ...launchSettingsPlain(),
      deletable: 9,
      deletableTestRuns: 12,
    });
    await page.render();
    const question = openDialog().textContent;
    dialogButton("Save").click();
    await page.render();
    const request = page.expectSave();
    request.flush({ ...launchSettingsPlain(), keepTestRuns: 2 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(count.request.params.get("keepTestRuns")).toBe("2");
    expect(question).toContain(
      "12 test runs beyond the last 2 of a canvas or a draft will be deleted now",
    );
    // the days did not change: their Launches are not named
    expect(question).not.toContain("ended Launch");
    expect(request.request.body).toEqual({ keepDays: 7, keepTestRuns: 2 });
    page.controller.verify();
  });

  // the field itself keeps a typed number within 1–50
  it("refuses no test runs at all without sending", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeRuns("");

    await page.save();

    expect(page.element.textContent).toContain("Keep 1 to 50 test runs.");
    page.controller.verify();
  });

  it("saves nothing when fewer days are cancelled", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeDays("1");

    await page.save();
    page.expectCount(1).flush({ ...launchSettingsPlain(), deletable: 1 });
    await page.render();
    const question = openDialog().textContent;
    dialogButton("Cancel").click();
    await page.render();

    expect(question).toContain("1 ended Launch older than 1 days");
    page.controller.expectNone((r) => r.method === "PUT");
    expect(
      page.element.querySelector<HTMLButtonElement>("[data-cy=launches-save]")
        .disabled,
    ).toBe(false);
    page.controller.verify();
  });

  it("refuses an empty value without sending", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.typeDays("");

    await page.save();

    page.controller.expectNone(SETTINGS_URL);
    expect(page.element.querySelector("tui-error").textContent).toContain(
      "Keep Launches for 1 to 90 days.",
    );
    page.controller.verify();
  });
});
