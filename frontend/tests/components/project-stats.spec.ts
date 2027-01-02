import { HttpTestingController } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { accessOf, Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { ProjectSettingsDialog } from "src/services/project-settings-dialog";
import { ProjectStatsComponent } from "src/app/project-stats/project-stats.component";
import { PROJECT_A_ID, userPlain } from "../fixtures/plain";
import { projectA } from "../fixtures/models";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import { bindRouteData } from "../helpers/component";

/**
 * GET /api/projects/:_id/stats?period=24h|3d|7d|30d|90d summarises finished
 * launches, runs per day (per hour for 24h) and the slowest nodes
 * (backend/api/projects/stats/get-project-stats.ts).
 */
const UI_DELAY = 250;

function statsPlain(period: string, overrides: object = {}) {
  return {
    period,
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
    hourly: [] as object[],
    sla: null as object | null,
    slaBreaches: [] as object[],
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

  function setup(project: Project = projectA()) {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule();
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { data: of({ project }) },
    });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ProjectStatsComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    element = fixture.nativeElement;
    fixture.detectChanges();
  }

  // the stats and the calls load in resources: a render starts a request,
  // and an answer lands after a microtask
  async function answer(period: string, body: object, calls: object[] = []) {
    fixture.detectChanges();
    const request = controller.expectOne(
      (r) => r.url === `/api/projects/${PROJECT_A_ID}/stats`,
    );
    request.flush(body);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    await answerCalls(period, [], { period, nodes: [], calls });
    return request;
  }

  async function answerCalls(period: string, path: string[], body: object) {
    const request = controller.expectOne(
      (r) =>
        r.url === `/api/projects/${PROJECT_A_ID}/stats/calls` &&
        (r.params.getAll("path") ?? []).join() === path.join(),
    );
    expect(request.request.params.get("period")).toBe(period);
    request.flush(body);
    await vi.advanceTimersByTimeAsync(0);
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

  it("loads 24 hours and shows the summary tiles", async () => {
    vi.useFakeTimers();
    setup();

    const request = await answer("24h", statsPlain("24h"));

    expect(request.request.params.get("period")).toBe("24h");
    expect(
      element
        .querySelector("[data-testid=stats-period-24h]")
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(text("stats-runs")).toBe("4");
    expect(text("stats-success-rate")).toBe("75%");
    expect(text("stats-avg-duration")).toBe("1.5s");
    expect(text("stats-avg-queue")).toBe("250ms");
    fixture.destroy();
  });

  it("draws a column for every day of the period", async () => {
    vi.useFakeTimers();
    // the fixture day must stay inside the last 30 days
    vi.setSystemTime(new Date("2026-11-10T12:00:00.000Z"));
    setup();
    await answer("24h", statsPlain("24h"));

    element
      .querySelector<HTMLButtonElement>("[data-testid=stats-period-30d]")
      .click();
    await answer("30d", statsPlain("30d"));

    const days = element.querySelectorAll("[data-testid=stats-daily] .day");
    expect(days.length).toBe(30);
    expect(element.querySelector(".max").textContent.trim()).toBe("4");
    fixture.destroy();
  });

  it("names the slowest nodes by their pipeline title", async () => {
    vi.useFakeTimers();
    setup();

    await answer("24h", statsPlain("24h"));

    const row = element.querySelector("[data-testid=stats-nodes] tbody tr");
    expect(row.textContent).toContain("Generate text");
    expect(row.textContent).toContain("node_one");
    expect(row.textContent).toContain("900ms");
    fixture.destroy();
  });

  it("offers the periods from 24 hours to 90 days", async () => {
    vi.useFakeTimers();
    setup();
    await answer("24h", statsPlain("24h"));

    const labels = Array.from(element.querySelectorAll("button.period"), (b) =>
      b.textContent.trim(),
    );

    expect(labels).toEqual([
      "24 hours",
      "3 days",
      "7 days",
      "30 days",
      "90 days",
    ]);
    fixture.destroy();
  });

  for (const { period, days } of [
    { period: "3d", days: 3 },
    { period: "7d", days: 7 },
  ]) {
    it(`reloads ${days} days`, async () => {
      vi.useFakeTimers();
      setup();
      await answer("24h", statsPlain("24h"));

      element
        .querySelector<HTMLButtonElement>(
          `[data-testid=stats-period-${period}]`,
        )
        .click();
      const request = await answer(period, statsPlain(period));

      expect(request.request.params.get("period")).toBe(period);
      expect(
        element.querySelectorAll("[data-testid=stats-daily] .day").length,
      ).toBe(days);
      expect(text("stats-chart-title")).toBe("Runs per day");
      expect(
        element
          .querySelector(`[data-testid=stats-period-${period}]`)
          .getAttribute("aria-pressed"),
      ).toBe("true");
      fixture.destroy();
    });
  }

  it("draws the last 24 hours per hour", async () => {
    vi.useFakeTimers();
    setup();
    const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);

    await answer(
      "24h",
      statsPlain("24h", {
        daily: [],
        hourly: [
          {
            hour: hour.toISOString(),
            succeeded: 3,
            failed: 1,
            interrupted: 0,
            avgDurationMs: 1500,
          },
        ],
      }),
    );

    const bars = element.querySelectorAll("[data-testid=stats-daily] .day");
    expect(bars.length).toBe(24);
    expect(bars[23].getAttribute("aria-label")).toMatch(/\d{2}:00: 4$/);
    expect(bars[22].getAttribute("aria-label")).toMatch(/: 0$/);
    expect(text("stats-chart-title")).toBe("Runs per hour");
    expect(text("stats-nodes-caption")).toBe("last 24 hours");
    expect(text("stats-calls-caption")).toBe("last 24 hours");
    fixture.destroy();
  });

  it("explains an empty period", async () => {
    vi.useFakeTimers();
    setup();

    await answer(
      "24h",
      statsPlain("24h", {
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
  });

  it("lists the calls of the project's nodes as external calls", async () => {
    vi.useFakeTimers();
    setup();

    await answer("24h", statsPlain("24h"), [callPlain()]);

    const row = element.querySelector("[data-testid=calls] [data-testid=call]");
    expect(row.textContent).toContain("Generate text");
    expect(row.textContent).toContain("team/summarize");
    expect(row.textContent).toContain("Summarize");
    expect(row.textContent).toContain("2.0s");
    fixture.destroy();
  });

  it("expands a call into the called pipeline's nodes and calls", async () => {
    vi.useFakeTimers();
    setup();
    await answer("24h", statsPlain("24h"), [callPlain()]);

    element
      .querySelector<HTMLButtonElement>("[data-testid=call-toggle-node_one]")
      .click();
    fixture.detectChanges();
    await answerCalls("24h", [`${PROJECT_A_ID}:node_one`], {
      period: "24h",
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
  });

  it("keeps a call into a project the viewer can't open closed", async () => {
    vi.useFakeTimers();
    setup();
    await answer("24h", statsPlain("24h"), [callPlain({ locked: true })]);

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
  });

  it("explains a project without external calls", async () => {
    vi.useFakeTimers();
    setup();

    await answer("24h", statsPlain("24h"));

    expect(text("calls-empty")).toBe("No calls to Deploys recorded.");
    fixture.destroy();
  });

  describe("the SLA (#1180)", () => {
    const SLA = {
      sla: { seconds: 120, launches: 4, breaches: 1 },
      slaBreaches: [
        {
          launch: "launch_slow",
          deploy: "owner/api",
          launchedAt: "2026-11-09T10:00:00.000Z",
          durationMs: 190000,
        },
      ],
    };

    function withSla(slaSeconds: number | null) {
      return Object.assign(projectA(), { slaSeconds });
    }

    it("shows the share within it and lists the breaches", async () => {
      vi.useFakeTimers();
      setup(withSla(120));

      await answer("24h", statsPlain("24h", SLA));

      expect(text("stats-sla-percent")).toBe("75%");
      expect(text("stats-sla")).toBe("Within SLA75% 2m · 1 breach");
      const row = element.querySelector(
        "[data-testid=stats-breaches] tbody tr",
      );
      expect(row.querySelector("a").getAttribute("href")).toBe(
        "/launches/launch_slow",
      );
      expect(row.textContent).toContain("owner/api");
      expect(row.textContent).toContain("3m 10s");
      expect(row.textContent).toContain("1m 10s");
      fixture.destroy();
    });

    it("counts the breaches of a day in its tooltip", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-10T12:00:00.000Z"));
      setup(withSla(120));
      await answer("24h", statsPlain("24h", SLA));

      element
        .querySelector<HTMLButtonElement>("[data-testid=stats-period-7d]")
        .click();
      const stats = statsPlain("7d", SLA);
      Object.assign(stats.daily[0], { slaBreaches: 1 });
      await answer("7d", stats);

      expect(text("stats-bar-breaches")).toBe("SLA breaches: 1");
      fixture.destroy();
    });

    it("says when nothing ran longer", async () => {
      vi.useFakeTimers();
      setup(withSla(120));

      await answer(
        "24h",
        statsPlain("24h", { sla: { seconds: 120, launches: 0, breaches: 0 } }),
      );

      expect(text("stats-sla-percent")).toBe("—");
      expect(text("stats-breaches-empty")).toBe(
        "No launch ran longer than 2m.",
      );
      fixture.destroy();
    });

    it.each([
      { sla: null, tile: "SLANot set Set in settings" },
      {
        sla: { seconds: 120, launches: 0, breaches: 0 },
        tile: "Within SLA— 2m · 0 breaches",
      },
    ])("shows the tile without runs: $tile", async ({ sla, tile }) => {
      vi.useFakeTimers();
      setup(withSla(sla?.seconds ?? null));

      await answer("24h", statsPlain("24h", { runs: 0, nodes: [], sla }));

      expect(text("stats-empty")).toBe("No finished runs in this period.");
      expect(text("stats-sla")).toBe(tile);
      fixture.destroy();
    });

    it("opens the settings to set one", async () => {
      vi.useFakeTimers();
      setup();
      const dialog = TestBed.inject(ProjectSettingsDialog);

      await answer("24h", statsPlain("24h"));
      element
        .querySelector<HTMLButtonElement>("[data-testid=stats-set-sla]")
        .click();

      expect(text("stats-sla")).toContain("Not set");
      expect(element.querySelector("[data-testid=stats-breaches]")).toBeNull();
      expect(dialog.open()).toBe(true);
      fixture.destroy();
    });

    it("offers no settings to who may not set one", async () => {
      vi.useFakeTimers();
      const project = projectA();
      project.access = Object.assign(accessOf(null), { editSla: false });
      setup(project);

      await answer("24h", statsPlain("24h"));

      expect(text("stats-sla")).toBe("SLANot set");
      expect(element.querySelector("[data-testid=stats-set-sla]")).toBeNull();
      fixture.destroy();
    });

    it("loads the stats again once the settings change it", async () => {
      vi.useFakeTimers();
      const project = withSla(null);
      setup(project);
      await answer("24h", statsPlain("24h"));

      // what the project page does with the saved settings
      project.slaSeconds = 120;
      TestBed.inject(ProjectManager).refresh();
      fixture.detectChanges();
      controller
        .expectOne((r) => r.url === `/api/projects/${PROJECT_A_ID}/stats`)
        .flush(statsPlain("24h", SLA));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();

      expect(text("stats-sla-percent")).toBe("75%");
      fixture.destroy();
    });
  });
});
