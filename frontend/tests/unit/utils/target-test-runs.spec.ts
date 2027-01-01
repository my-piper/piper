import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";
import { TEST_RUN_POLL_INTERVAL } from "src/utils/target-test-runs";
import { testRunPlain } from "../../fixtures/plain";
import { expectConsoleError } from "../../helpers/console";
import {
  DRAFT_ID,
  draftRunPlain,
  RUN_ID,
  runningPlain,
  RUNS_URL,
  setupRuns,
} from "../../helpers/target-test-runs";

const CASE_ID = "01JTESTCASE0000000000000AA";
const EARLIER = "2026-12-30T09:00:00.000Z";
const LATER = "2026-12-30T12:00:00.000Z";

const poll = () => vi.advanceTimersByTimeAsync(TEST_RUN_POLL_INTERVAL);

describe("TargetTestRuns", () => {
  describe("reading", () => {
    it("reads a running run again until it ends, with the opened one", async () => {
      const { runs, list, one, controller } = setupRuns();
      list().flush([runningPlain()]);
      runs.toggle(runs.runs()[0]);
      one().flush(runningPlain());

      await poll();
      list().flush([testRunPlain()]);
      one().flush(testRunPlain());
      await poll();

      expect(runs.running()).toBeNull();
      expect(runs.opened().status).toBe("passed");
      controller.verify();
    });

    it("keeps the runs when reading them again fails, and tries once more", async () => {
      expectConsoleError("Process HTTP error 500");
      const { runs, list } = setupRuns();
      list().flush([runningPlain()]);

      await poll();
      list().flush("Boom", { status: 500, statusText: "Server Error" });
      const kept = runs.running()?._id;
      await poll();
      list().flush([testRunPlain()]);

      expect(kept).toBe(RUN_ID);
      expect(runs.error()).toBeNull();
      expect(runs.runs()[0].status).toBe("passed");
    });

    it("drops the answer about a run closed meanwhile", () => {
      const { runs, list, one } = setupRuns();
      list().flush([testRunPlain()]);
      runs.toggle(runs.runs()[0]);
      const late = one();

      runs.toggle(runs.runs()[0]);
      late.flush(testRunPlain());

      expect(runs.openedId()).toBeNull();
      expect(runs.opened()).toBeNull();
    });
  });

  describe("another target", () => {
    it("starts over with its own runs and drops the answer for the one before", () => {
      const { runs, list, project, controller } = setupRuns();
      const late = list();

      project.set("project_other");
      TestBed.tick();
      late.flush([testRunPlain()]);
      const loadedEarly = runs.loaded();
      controller
        .expectOne((r) => r.url === "/api/projects/project_other/test-runs")
        .flush([]);

      expect(loadedEarly).toBe(false);
      expect(runs.loaded()).toBe(true);
      expect(runs.runs()).toEqual([]);
    });

    it("reads and starts nothing while the target is not known", () => {
      const { runs, list, known, controller } = setupRuns();
      list().flush([testRunPlain()]);

      known.set(false);
      TestBed.tick();
      runs.start();

      expect(runs.runs()).toEqual([]);
      expect(runs.loaded()).toBe(false);
      controller.verify();
    });
  });

  describe("starting", () => {
    it("opens the run it starts and refuses another while one runs", () => {
      const { runs, list, post, controller } = setupRuns();
      list().flush([]);

      runs.start();
      runs.start();
      const starting = runs.starting();
      post().flush(runningPlain());
      runs.start(CASE_ID);

      expect(starting).toBe("");
      expect(runs.starting()).toBeNull();
      expect(runs.running()?._id).toBe(RUN_ID);
      expect(runs.opened()?._id).toBe(RUN_ID);
      controller.verify();
    });

    it("tells why a run could not start and reads the runs again", () => {
      expectConsoleError("Process HTTP error 409");
      const { runs, list, post, onFailure } = setupRuns();
      list().flush([]);

      runs.start();
      post().flush("A test run of this project is already in progress", {
        status: 409,
        statusText: "Conflict",
      });
      list().flush([runningPlain()]);

      expect(runs.running()?._id).toBe(RUN_ID);
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(
        "Could not start the test run",
        expect.objectContaining({
          message: "A test run of this project is already in progress",
        }),
      );
    });

    it("starts nothing when the Project's last changes can't be saved", () => {
      const { runs, list, flush, onFailure, controller } = setupRuns();
      list().flush([]);
      flush.mockReturnValue(of(false));

      runs.start();

      expect(onFailure).toHaveBeenCalledExactlyOnceWith(
        "Could not start the test run",
        expect.objectContaining({
          message:
            "The project's last changes could not be saved: save them, then try again.",
        }),
      );
      // it reads the runs again, and posts no run
      list().flush([]);
      controller.verify();
    });

    it("keeps the run it started when an older list answers late", () => {
      const { runs, list, post } = setupRuns();
      const late = list();

      runs.start();
      post().flush(runningPlain());
      late.flush([]);

      expect(runs.running()?._id).toBe(RUN_ID);
    });

    it("leaves a run started on the target before out of the new one's", () => {
      const { runs, list, post, project, controller } = setupRuns();
      list().flush([]);

      runs.start();
      const started = post();
      project.set("project_other");
      TestBed.tick();
      started.flush(runningPlain());
      controller
        .expectOne((r) => r.url === "/api/projects/project_other/test-runs")
        .flush([]);

      expect(runs.runs()).toEqual([]);
      expect(runs.opened()).toBeNull();
      expect(runs.starting()).toBeNull();
    });

    it("starts a run on a Draft without saving the canvas's edits", () => {
      const { runs, list, post, flush } = setupRuns(EARLIER);
      list().flush([]);

      runs.start();

      expect(post().request.body).toEqual({ draft: DRAFT_ID });
      expect(flush).not.toHaveBeenCalled();
    });
  });

  it("stops the run in progress, and shows it stopped over a late list", async () => {
    const { runs, list, one, controller } = setupRuns();
    list().flush([runningPlain()]);
    runs.toggle(runs.runs()[0]);
    one().flush(runningPlain());
    await poll();
    const late = list();

    runs.stop();
    controller
      .expectOne(`${RUNS_URL}/${RUN_ID}/stop`)
      .flush(testRunPlain({ status: "stopped" }));
    late.flush([runningPlain()]);

    expect(runs.runs()[0].status).toBe("stopped");
    expect(runs.opened().status).toBe("stopped");
    expect(runs.stopping()).toBe(false);
  });

  describe("a Draft saved again", () => {
    it.each([
      { ranOn: LATER, told: 1 },
      { ranOn: EARLIER, told: 0 },
    ])("is told $told time(s) for a run on $ranOn", ({ ranOn, told }) => {
      const { list, onDraftSaved } = setupRuns(EARLIER);

      list().flush([draftRunPlain(ranOn)]);

      expect(onDraftSaved).toHaveBeenCalledTimes(told);
    });

    it("leaves the verdicts of its earlier saves out of the latest", () => {
      const { runs, list } = setupRuns(LATER);
      const listed = list();

      listed.flush([draftRunPlain(EARLIER)]);

      expect(listed.request.params.get("target")).toBe(`draft:${DRAFT_ID}`);
      expect(runs.outdated(runs.runs()[0])).toBe(true);
      expect(runs.latest().size).toBe(0);
    });

    it("counts the verdicts of the save it holds", () => {
      const { runs, list } = setupRuns(LATER);

      list().flush([draftRunPlain(LATER)]);

      expect(runs.outdated(runs.runs()[0])).toBe(false);
      expect(runs.latest().size).toBe(1);
    });
  });
});
