import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { Subscription } from "rxjs";
import { AppConfig } from "src/models/app-config";
import {
  COUNTS_MAX_AGE,
  MenuCountsService,
} from "src/services/menu-counts.service";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { SignalsService } from "src/services/signals.service";
import { userPlain } from "../../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../../helpers/config";
import { expectConsoleError } from "../../helpers/console";
import { provideSocketDouble } from "../../helpers/socket";

const URL = "/api/me/counts";

describe("MenuCountsService", () => {
  let service: MenuCountsService;
  let controller: HttpTestingController;
  let now: number;
  let watching: Subscription;

  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    seedAuthorization(userPlain("admin"));
    TestBed.configureTestingModule({
      providers: [
        provideTestConfig(),
        provideSocketDouble(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: "**", children: [] }]),
      ],
    });
    service = TestBed.inject(MenuCountsService);
    controller = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    watching.unsubscribe();
    // MeManager loads the signed-in user on its own
    controller.match("/api/me");
    controller.verify();
  });

  /** Starts watching and answers the first load. */
  function watch() {
    watching = service.watch().subscribe();
    TestBed.tick();
    controller.expectOne(URL).flush({ projects: 2, drafts: 1 });
  }

  function change() {
    TestBed.inject(SignalsService).emit(new MenuCountsChangedSignal());
  }

  it("loads the counts of the signed-in user", () => {
    watch();

    expect(service.counts()).toMatchObject({ projects: 2, drafts: 1 });
  });

  it("asks for nothing while no menu watches", () => {
    watch();
    watching.unsubscribe();

    change();

    controller.expectNone(URL);
    expect(service.counts()?.projects).toBe(2);
  });

  it("loads again at once after a change", () => {
    watch();

    change();
    controller.expectOne(URL).flush({ projects: 3, drafts: 1 });

    expect(service.counts()?.projects).toBe(3);
  });

  it("loads again on navigation only when the counts are old", async () => {
    watch();
    const router = TestBed.inject(Router);

    await router.navigateByUrl("/one");
    const fresh = controller.match(URL).length;
    now += COUNTS_MAX_AGE;
    await router.navigateByUrl("/two");
    const old = controller.match(URL).length;

    expect(fresh).toBe(0);
    expect(old).toBe(1);
  });

  it("loads old counts again when the tab becomes visible", () => {
    watch();
    now += COUNTS_MAX_AGE;

    document.dispatchEvent(new Event("visibilitychange"));

    expect(controller.match(URL)).toHaveLength(1);
  });

  it("keeps the last counts when a load fails, and loads again later", () => {
    expectConsoleError(/Process HTTP error/);
    watch();

    change();
    controller
      .expectOne(URL)
      .flush("down", { status: 500, statusText: "Server Error" });
    const kept = service.counts()?.projects;
    change();
    controller.expectOne(URL).flush({ projects: 5 });

    expect(kept).toBe(2);
    expect(service.counts()?.projects).toBe(5);
  });

  it("forgets the counts when the user signs out", () => {
    watch();

    TestBed.inject(AppConfig).authorization = null;
    TestBed.tick();

    expect(service.counts()).toBeNull();
    controller.expectNone(URL);
  });
});
