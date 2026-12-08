import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { LaunchesPageComponent } from "src/app/launches-page/launches-page.component";
import { UI_DELAY } from "src/consts/ui";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";

/**
 * Renders the launches page in a real router, with a stub for the launch
 * outputs child route. Call on a fake clock (`vi.useFakeTimers()`).
 */
async function setup(url: string, filter: object = {}, data: object = {}) {
  const asked: URLSearchParams[] = [];
  seedAuthorization(userPlain("owner"));
  configureAppTestingModule([
    {
      path: "launches",
      component: LaunchesPageComponent,
      data: { filter, ...data },
      children: [
        {
          path: "outputs/:id",
          component: OutletStubComponent,
          data: { dialogLabel: "Launch outputs" },
        },
      ],
    },
  ]);
  const controller = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl(url);
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();
  controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
  answerLists(controller, asked);
  await vi.advanceTimersByTimeAsync(UI_DELAY);
  fixture.detectChanges();
  return { fixture, controller, router, asked };
}

/** Answers the pending list reads with no launches, noting their query. */
function answerLists(
  controller: HttpTestingController,
  asked: URLSearchParams[],
) {
  controller
    .match((r) => r.url === "/api/launches")
    .forEach((r) => {
      asked.push(new URLSearchParams(r.request.params.toString()));
      r.flush([]);
    });
}

/** Renders the page on a fake clock and goes back to the real one. */
async function render(url: string, filter: object = {}, data: object = {}) {
  vi.useFakeTimers();
  const page = await setup(url, filter, data);
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
  return page;
}

describe("LaunchesPageComponent", () => {
  it("shows launch outputs in a dialog and returns to the launches on close", async () => {
    const page = await (async () => {
      vi.useFakeTimers();
      const page = await setup("/launches/outputs/launch_1");
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
      return page;
    })();
    const dialog = () => document.querySelector("tui-dialog");

    await expect
      .poll(() => {
        page.fixture.detectChanges();
        return dialog()?.textContent;
      })
      .toContain("outlet");
    expect(dialog().querySelector("header h2").textContent.trim()).toBe(
      "Launch outputs",
    );

    dialog().querySelector<HTMLElement>("button[tuiButtonX]").click();

    await expect
      .poll(() => {
        page.fixture.detectChanges();
        return page.router.url;
      })
      .toBe("/launches");
    await expect.poll(dialog).toBeNull();
  });

  it("names the Deploy whose calls it lists", async () => {
    const page = await (async () => {
      vi.useFakeTimers();
      const page = await setup("/launches", { deploy: "team/summary" });
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
      return page;
    })();

    const header = page.fixture.nativeElement.querySelector(
      "[data-testid=deploy-calls]",
    );

    expect(header.textContent).toContain("Calls of deploy");
    expect(header.querySelector("code").textContent).toBe("team/summary");
    expect(
      page.fixture.nativeElement.querySelector("[data-testid=all-launches]"),
    ).not.toBeNull();
  });

  it("names no Deploy for the Project's launches", async () => {
    const page = await (async () => {
      vi.useFakeTimers();
      const page = await setup("/launches");
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
      return page;
    })();

    expect(
      page.fixture.nativeElement.querySelector("[data-testid=deploy-calls]"),
    ).toBeNull();
  });

  it("lists wide cards without the Playground hint by default", async () => {
    const page = await render("/launches");

    const list = page.fixture.nativeElement.querySelector("app-launches");
    const empty = list.querySelector("[data-testid=launches-empty]");
    expect(list.classList.contains("compact")).toBe(false);
    expect(empty.textContent.trim()).toBe("No launches yet.");
  });

  it("lists compact cards with the Playground hint when the route asks", async () => {
    const page = await render("/launches", {}, { compact: true });

    const list = page.fixture.nativeElement.querySelector("app-launches");
    const empty = list.querySelector("[data-testid=launches-empty]");
    expect(list.classList.contains("compact")).toBe(true);
    expect(empty.textContent.trim()).toBe(
      "No launches yet. Fill in the form and press Run.",
    );
  });

  it("lists the launches with the status in the URL", async () => {
    const page = await render("/launches?status=error");

    const checked = page.fixture.nativeElement.querySelector(
      "[data-testid=status-filter] input:checked",
    );

    expect(page.asked.map((q) => q.get("status"))).toEqual(["error"]);
    expect(checked.closest("label").textContent.trim()).toBe("Failed");
  });

  it("lists all launches for a status it does not know", async () => {
    const page = await render("/launches?status=bogus");

    expect(page.asked.map((q) => q.has("status"))).toEqual([false]);
  });

  it("puts the chosen status in the URL and lists its launches", async () => {
    vi.useFakeTimers();
    const page = await setup("/launches");
    const element = page.fixture.nativeElement as HTMLElement;

    element
      .querySelector<HTMLInputElement>("[data-status=error] input")
      .click();
    await vi.advanceTimersByTimeAsync(0);
    page.fixture.detectChanges();
    answerLists(page.controller, page.asked);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(page.router.url).toBe("/launches?status=error");
    expect(page.asked.map((q) => q.get("status"))).toEqual([null, "error"]);
    expect(
      element.querySelector("[data-testid=status-filter] input:checked")
        .parentElement.dataset["status"],
    ).toBe("error");
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
  });

  it("keeps the status when the outputs dialog closes", async () => {
    const page = await render("/launches/outputs/launch_1?status=error&id=out");
    const dialog = () => document.querySelector("tui-dialog");
    await expect
      .poll(() => {
        page.fixture.detectChanges();
        return dialog()?.textContent;
      })
      .toContain("outlet");

    dialog().querySelector<HTMLElement>("button[tuiButtonX]").click();

    await expect
      .poll(() => {
        page.fixture.detectChanges();
        return page.router.url;
      })
      .toBe("/launches?status=error");
  });

  describe("the origin filter", () => {
    const WITH_ORIGIN = { originFilter: true };

    it("is not offered without the route's flag", async () => {
      const page = await render("/launches");

      expect(
        page.fixture.nativeElement.querySelector("[data-testid=origin-filter]"),
      ).toBeNull();
      expect(page.asked.map((q) => q.has("parent"))).toEqual([false]);
    });

    it("lists top-level and Child Launches by default", async () => {
      const page = await render("/launches", {}, WITH_ORIGIN);

      const checked = page.fixture.nativeElement.querySelector(
        "[data-testid=origin-filter] input:checked",
      );

      expect(page.asked.map((q) => q.get("parent"))).toEqual(["any"]);
      expect(checked.closest("label").dataset["origin"]).toBe("all");
    });

    it("lists the Child Launches for the called origin in the URL", async () => {
      const page = await render(
        "/launches?origin=called&status=error",
        {},
        WITH_ORIGIN,
      );

      const asked = page.asked.map((q) => [q.get("parent"), q.get("status")]);

      expect(asked).toEqual([["child", "error"]]);
    });

    it("lists all launches for an origin it does not know", async () => {
      const page = await render("/launches?origin=bogus", {}, WITH_ORIGIN);

      expect(page.asked.map((q) => q.get("parent"))).toEqual(["any"]);
    });

    it("puts the chosen origin in the URL and lists its launches", async () => {
      vi.useFakeTimers();
      const page = await setup("/launches?status=error", {}, WITH_ORIGIN);
      const element = page.fixture.nativeElement as HTMLElement;

      element
        .querySelector<HTMLInputElement>("[data-origin=direct] input")
        .click();
      await vi.advanceTimersByTimeAsync(0);
      page.fixture.detectChanges();
      answerLists(page.controller, page.asked);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      page.fixture.detectChanges();

      expect(page.router.url).toBe("/launches?status=error&origin=direct");
      expect(page.asked.map((q) => q.get("parent"))).toEqual(["any", "null"]);
      await vi.runOnlyPendingTimersAsync();
      vi.useRealTimers();
    });

    it("keeps the origin when the outputs dialog closes", async () => {
      const page = await render(
        "/launches/outputs/launch_1?origin=called&id=out",
        {},
        WITH_ORIGIN,
      );
      const dialog = () => document.querySelector("tui-dialog");
      await expect
        .poll(() => {
          page.fixture.detectChanges();
          return dialog()?.textContent;
        })
        .toContain("outlet");

      dialog().querySelector<HTMLElement>("button[tuiButtonX]").click();

      await expect
        .poll(() => {
          page.fixture.detectChanges();
          return page.router.url;
        })
        .toBe("/launches?origin=called");
    });
  });
});
