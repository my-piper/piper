import { HttpTestingController } from "@angular/common/http/testing";
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { ProjectStatsComponent } from "src/app/project-stats/project-stats.component";
import { PROJECT_A_ID, userPlain } from "../fixtures/plain";
import { projectA } from "../fixtures/models";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule, finish } from "../helpers/editor";

/**
 * GET /api/projects/:_id/stats?days=7|30|90 summarises finished launches,
 * runs per day and the slowest nodes of the last week
 * (backend/api/projects/stats/get-project-stats.ts).
 */
const UI_DELAY = 250;

function statsPlain(days: number, overrides: object = {}) {
  return {
    days,
    runs: 4,
    succeeded: 3,
    failed: 1,
    interrupted: 0,
    successRate: 0.75,
    avgDurationMs: 1500,
    lastRunAt: "2026-11-09T10:00:00.000Z",
    p50DurationMs: 1200,
    p95DurationMs: 3000,
    maxDurationMs: 3100,
    avgQueuedMs: 250,
    daily: [
      {
        day: "2026-11-09",
        succeeded: 3,
        failed: 1,
        interrupted: 0,
        avgDurationMs: 1500,
      },
    ],
    nodes: [
      {
        node: "node_one",
        runs: 4,
        failed: 1,
        avgDurationMs: 900,
        p95DurationMs: 2000,
        avgWaitMs: 40,
      },
    ],
    ...overrides,
  };
}

function callPlain(overrides: object = {}) {
  return {
    hop: `${PROJECT_A_ID}:node_one`,
    node: "node_one",
    deploy: "team/summarize",
    pipeline: "Summarize",
    calls: 3,
    succeeded: 2,
    failed: 1,
    interrupted: 0,
    avgDurationMs: 2000,
    p95DurationMs: 2900,
    avgQueuedMs: 200,
    locked: false,
    ...overrides,
  };
}

describe("ProjectStatsComponent", () => {
  let fixture: ComponentFixture<ProjectStatsComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup() {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule();
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { data: of({ project: projectA() }) },
    });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ProjectStatsComponent);
    element = fixture.nativeElement;
    fixture.detectChanges();
  }

  function answer(days: number, body: object, calls: object[] = []) {
    const request = controller.expectOne(
      (r) => r.url === `/api/projects/${PROJECT_A_ID}/stats`,
    );
    request.flush(body);
    tick(UI_DELAY);
    fixture.detectChanges();
    answerCalls(days, [], { days, nodes: [], calls });
    return request;
  }

  function answerCalls(days: number, path: string[], body: object) {
    const request = controller.expectOne(
      (r) =>
        r.url === `/api/projects/${PROJECT_A_ID}/stats/calls` &&
        (r.params.getAll("path") ?? []).join() === path.join(),
    );
    expect(request.request.params.get("days")).toBe(String(days));
    request.flush(body);
    fixture.detectChanges();
    return request;
  }

  function text(testId: string): string {
    return element
      .querySelector(`[data-testid=${testId}]`)
      ?.textContent.replace(/\s+/g, " ")
      .trim();
  }

  afterEach(() => controller.verify());

  it("loads 30 days and shows the summary tiles", fakeAsync(() => {
    setup();

    const request = answer(30, statsPlain(30));

    expect(request.request.params.get("days")).toBe("30");
    expect(text("stats-runs")).toBe("4");
    expect(text("stats-success-rate")).toBe("75%");
    expect(text("stats-avg-duration")).toBe("1.5s");
    expect(text("stats-avg-queue")).toBe("250ms");
    fixture.destroy();
    finish();
  }));

  it("draws a column for every day of the period", fakeAsync(() => {
    setup();

    answer(30, statsPlain(30));

    const days = element.querySelectorAll("[data-testid=stats-daily] .day");
    expect(days.length).toBe(30);
    fixture.destroy();
    finish();
  }));

  it("names the slowest nodes by their pipeline title", fakeAsync(() => {
    setup();

    answer(30, statsPlain(30));

    const row = element.querySelector("[data-testid=stats-nodes] tbody tr");
    expect(row.textContent).toContain("Generate text");
    expect(row.textContent).toContain("node_one");
    expect(row.textContent).toContain("900ms");
    fixture.destroy();
    finish();
  }));

  it("reloads for another period", fakeAsync(() => {
    setup();
    answer(30, statsPlain(30));

    element
      .querySelector<HTMLButtonElement>("[data-testid=stats-period-7]")
      .click();
    const request = answer(7, statsPlain(7));

    expect(request.request.params.get("days")).toBe("7");
    expect(
      element.querySelectorAll("[data-testid=stats-daily] .day").length,
    ).toBe(7);
    expect(
      element
        .querySelector("[data-testid=stats-period-7]")
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fixture.destroy();
    finish();
  }));

  it("explains an empty period", fakeAsync(() => {
    setup();

    answer(
      30,
      statsPlain(30, {
        runs: 0,
        succeeded: 0,
        failed: 0,
        successRate: null,
        avgDurationMs: null,
        lastRunAt: null,
        daily: [],
        nodes: [],
      }),
    );

    expect(text("stats-empty")).toBe("No finished runs in this period.");
    expect(element.querySelector("[data-testid=stats-tiles]")).toBeNull();
    fixture.destroy();
    finish();
  }));

  it("lists the calls of the project's nodes as external calls", fakeAsync(() => {
    setup();

    answer(30, statsPlain(30), [callPlain()]);

    const row = element.querySelector("[data-testid=calls] [data-testid=call]");
    expect(row.textContent).toContain("Generate text");
    expect(row.textContent).toContain("team/summarize");
    expect(row.textContent).toContain("Summarize");
    expect(row.textContent).toContain("2.0s");
    fixture.destroy();
    finish();
  }));

  it("expands a call into the called pipeline's nodes and calls", fakeAsync(() => {
    setup();
    answer(30, statsPlain(30), [callPlain()]);

    element
      .querySelector<HTMLButtonElement>("[data-testid=call-toggle-node_one]")
      .click();
    fixture.detectChanges();
    answerCalls(30, [`${PROJECT_A_ID}:node_one`], {
      days: 30,
      nodes: [
        {
          node: "summarize",
          runs: 3,
          failed: 0,
          avgDurationMs: 1800,
          p95DurationMs: 2500,
          avgWaitMs: 10,
        },
      ],
      calls: [callPlain({ hop: "project-child:call_d", node: "call_d" })],
    });

    expect(text("calls-nodes")).toContain("summarize");
    expect(
      element.querySelectorAll("[data-testid=calls] [data-testid=call]").length,
    ).toBe(2);
    expect(
      element
        .querySelector("[data-testid=call-toggle-node_one]")
        .getAttribute("aria-expanded"),
    ).toBe("true");
    fixture.destroy();
    finish();
  }));

  it("keeps a call into a project the viewer can't open closed", fakeAsync(() => {
    setup();
    answer(30, statsPlain(30), [callPlain({ locked: true })]);

    const toggle = element.querySelector<HTMLButtonElement>(
      "[data-testid=call-toggle-node_one]",
    );
    toggle.click();
    fixture.detectChanges();

    expect(toggle.disabled).toBe(true);
    expect(toggle.querySelector("tui-icon").getAttribute("icon")).toBe(
      "@tui.lock",
    );
    fixture.destroy();
    finish();
  }));

  it("explains a project without external calls", fakeAsync(() => {
    setup();

    answer(30, statsPlain(30));

    expect(text("calls-empty")).toBe("No calls to Deploys recorded.");
    fixture.destroy();
    finish();
  }));
});
