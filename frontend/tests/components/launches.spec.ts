import { HttpTestingController } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { LaunchesPageComponent } from "src/app/launches-page/launches-page.component";
import {
  LaunchesComponent,
  STATUS_POLL_INTERVAL,
} from "src/app/launches/launches.component";
import { MAX_STATUS_IDS } from "src/consts/launch";
import { UI_DELAY } from "src/consts/ui";
import { Launch, LaunchesFilter, StringData } from "src/models/launch";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { LaunchRequestChangedSignal } from "src/models/signals/launch-request";
import { LiveService } from "src/services/live.service";
import { SignalsService } from "src/services/signals.service";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { toInstance } from "src/utils/models";
import { launchResponsePlain } from "../fixtures/launch-results";
import {
  LAUNCH_ID,
  launchEndedEventPlain,
  launchPlain,
  PROJECT_A_ID,
  setErrorsEventPlain,
  setInputsEventPlain,
  setOutputEventPlain,
  USER_IDS,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";
import { openDialog, readHint } from "../helpers/taiga";
import { SocketDouble } from "../helpers/socket";
import { LAUNCH_ROOM, USER_ROOM } from "src/consts/rooms";

/**
 * GET /api/launches?project=… lists launches with their `status`
 * (backend/api/launches/list.ts); `set_inputs`, `set_output` and
 * `set_errors` arrive in the launching user's room
 * (backend/jobs/set-launch-*.ts), and `launch_ended` when a launch ends
 * (backend/packages/launches/run-metrics.ts). Each listed launch carries
 * its duration (`fromStart`) once it finished, so cards ask nothing more
 * (#939); the list polls GET /api/launches/status for the launches that
 * have not ended, at most MAX_STATUS_IDS a request (#940).
 */

/** A listed launch whose `result` output has no data yet. */
function listedLaunch(_id = LAUNCH_ID, status = "done") {
  return {
    ...launchPlain(),
    _id,
    launchedBy: { _id: USER_IDS.owner },
    outputs: { result: { _id: "result", title: "Result", type: "json" } },
    status,
    activeUntil: null as string | null,
  };
}

/** The list renders in the Launches page, which passes it the route's filter. */
const LAUNCHES_ROUTE = {
  path: "launches",
  component: LaunchesPageComponent,
  data: {
    filter: new LaunchesFilter({ project: PROJECT_A_ID }),
    originFilter: true,
  },
};

describe("LaunchesComponent", () => {
  let fixture: ComponentFixture<AppComponent>;
  let component: LaunchesComponent;
  let controller: HttpTestingController;
  let socket: SocketDouble;
  let element: HTMLElement;

  /** Renders the launches inside the real app root, where Taiga popups live. */
  async function setup(
    launches: object[] = [listedLaunch()],
    url = "/launches",
  ) {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule([LAUNCHES_ROUTE]);
    controller = TestBed.inject(HttpTestingController);
    socket = TestBed.inject(SocketDouble);
    fixture = TestBed.createComponent(AppComponent);
    TestBed.inject(Router).navigateByUrl(url);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    const debug = fixture.debugElement.query(By.directive(LaunchesComponent));
    component = debug.componentInstance as LaunchesComponent;
    element = debug.nativeElement as HTMLElement;
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    const list = controller.expectOne((r) => r.url === "/api/launches");
    list.flush(launches);
    fixture.detectChanges();
    return list;
  }

  afterEach(() => controller.verify());

  /** Card pipes poll while rendered: destroying stops them before teardown runs the timers left. */
  function finish() {
    if (!fixture.componentRef.hostView.destroyed) {
      fixture.destroy();
    }
  }

  it("lists launches for the project filter", async () => {
    vi.useFakeTimers();
    const list = await setup();

    expect(list.request.params.get("project")).toBe(PROJECT_A_ID);
    expect(element.querySelectorAll(".card").length).toBe(1);
    expect(component.launches()[0]).toBeInstanceOf(Launch);
    finish();
  });

  it("shows a page as soon as it arrives, without a delay", async () => {
    vi.useFakeTimers();

    await setup([listedLaunch(), listedLaunch("launch_two")]);

    expect(component.loading()).toBe(false);
    expect(element.querySelectorAll(".card").length).toBe(2);
    finish();
  });

  it("asks for 24 launches a page", async () => {
    vi.useFakeTimers();

    const list = await setup();

    expect(list.request.params.get("limit")).toBe("24");
    finish();
  });

  it("says how each Deploy launch was called", async () => {
    vi.useFakeTimers();
    await setup([
      { ...listedLaunch("api_call"), calledVia: "api" },
      { ...listedLaunch("mcp_call"), calledVia: "mcp" },
      {
        ...listedLaunch("nested_call"),
        calledVia: "child",
        parent: "parent_1",
        parentNode: "call_c",
        callers: ["project_p:call_c"],
      },
      { ...listedLaunch("draft_test"), calledVia: "draft" },
      listedLaunch("project_run"),
    ]);

    const labels = Array.from(element.querySelectorAll(".card")).map(
      (card) =>
        card
          .querySelector("[data-testid=launch-called-via]")
          ?.textContent.replace(/\s+/g, " ")
          .trim() ?? null,
    );
    const nested = element.querySelector<HTMLAnchorElement>(
      "a[data-testid=launch-called-via]",
    );

    expect(labels).toEqual([
      "API",
      "MCP",
      "nested, from project_p:call_c",
      "Draft test",
      null,
    ]);
    expect(nested.getAttribute("href")).toBe("/launches/parent_1");
    finish();
  });

  it("shows the empty state when there are no launches", async () => {
    vi.useFakeTimers();
    await setup([]);

    expect(element.querySelectorAll(".card").length).toBe(0);
    expect(
      element.querySelector("[data-testid=launches-empty]").textContent.trim(),
    ).toBe("No launches yet.");
    finish();
  });

  it("redraws a card from a socket event on its own, without zone.js", async () => {
    vi.useFakeTimers();
    await setup([listedLaunch(LAUNCH_ID, "running")]);
    fixture.autoDetectChanges();

    socket.receive("set_output", setOutputEventPlain());
    socket.receive("launch_ended", launchEndedEventPlain(LAUNCH_ID, "done"));
    await vi.advanceTimersByTimeAsync(16);

    expect(
      JSON.parse(element.querySelector(".results pre").textContent),
    ).toEqual({ answer: 42 });
    expect(
      element
        .querySelector("[data-testid=launch-status]")
        .getAttribute("data-state"),
    ).toBe("done");
    finish();
  });

  it("fills an output of a listed launch from set_output", async () => {
    vi.useFakeTimers();
    await setup();

    socket.receive("set_output", setOutputEventPlain("launch_other"));
    const before = component.launches()[0].outputs.get("result").data;
    socket.receive("set_output", setOutputEventPlain());
    fixture.detectChanges();

    const output = component.launches()[0].outputs.get("result");
    expect(before).toBeUndefined();
    expect(output.data).toEqual(
      expect.objectContaining({ value: { answer: 42 } }),
    );
    expect(
      JSON.parse(element.querySelector(".results pre").textContent),
    ).toEqual({ answer: 42 });
    finish();
  });

  it("replaces the inputs of a listed launch from set_inputs", async () => {
    vi.useFakeTimers();
    await setup();

    socket.receive("set_inputs", setInputsEventPlain("launch_other"));
    socket.receive("set_inputs", setInputsEventPlain());
    fixture.detectChanges();
    const button = element.querySelector<HTMLElement>(
      "button[aria-label=Inputs]",
    );

    const hint = await readHint(
      button,
      () => fixture.detectChanges(),
      (shown) => shown.textContent,
    );

    const topic = component.launches()[0].inputs.get("topic");
    expect(topic.data).toBeInstanceOf(StringData);
    expect(hint).toContain("Dogs");
    expect(hint).not.toContain("Cats");
    finish();
  });

  it("adds an output the listed launch did not know yet", async () => {
    vi.useFakeTimers();
    await setup();
    const event = setOutputEventPlain() as {
      id: string;
      output: Record<string, unknown>;
    };
    event.id = "summary";
    event.output = {
      _id: "summary",
      title: "Summary",
      type: "string",
      data: { value: "Done", length: 4 },
    };

    socket.receive("set_output", event);
    fixture.detectChanges();

    const output = component.launches()[0].outputs.get("summary");
    expect(output?.data).toBeInstanceOf(StringData);
    expect((output.data as StringData).value).toBe("Done");
    finish();
  });

  it("shows launch errors from set_errors for its launch only", async () => {
    vi.useFakeTimers();
    await setup([listedLaunch(LAUNCH_ID, "running")]);

    socket.receive("set_errors", setErrorsEventPlain("launch_other"));
    socket.receive(
      "launch_ended",
      launchEndedEventPlain("launch_other", "error"),
    );
    const before = element.querySelector(
      "[data-testid=launch-status][data-state=failed]",
    );
    socket.receive("set_errors", setErrorsEventPlain());
    socket.receive("launch_ended", launchEndedEventPlain(LAUNCH_ID, "error"));
    fixture.detectChanges();

    const button = element.querySelector<HTMLElement>(
      "[data-testid=launch-status][data-state=failed]",
    );

    const hint = await readHint(
      button,
      () => fixture.detectChanges(),
      (shown) => shown.textContent,
    );

    expect(before).toBeNull();
    expect(component.launches()[0].errors).toEqual(["node_two: failed"]);
    expect(hint).toContain("node_two: failed");
    finish();
  });

  it("prepends a launch announced by the playground", async () => {
    vi.useFakeTimers();
    await setup();

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(
        toInstance(launchResponsePlain("launch_new"), Launch),
      ),
    );
    fixture.detectChanges();

    expect(component.launches().map((l) => l._id)).toEqual([
      "launch_new",
      LAUNCH_ID,
    ]);
    finish();
  });

  it("keeps a list filtered by status to the launches it read", async () => {
    vi.useFakeTimers();
    const list = await setup(
      [listedLaunch(LAUNCH_ID, "error")],
      "/launches?status=error",
    );

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(
        toInstance(launchResponsePlain("launch_new"), Launch),
      ),
    );
    fixture.detectChanges();

    expect(list.request.params.get("status")).toBe("error");
    expect(component.launches().map((l) => l._id)).toEqual([LAUNCH_ID]);
    finish();
  });

  it("keeps a list of Child Launches to the launches it read", async () => {
    vi.useFakeTimers();
    const list = await setup(
      [listedLaunch(LAUNCH_ID)],
      "/launches?origin=called",
    );

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(
        toInstance(launchResponsePlain("launch_new"), Launch),
      ),
    );
    fixture.detectChanges();

    expect(list.request.params.get("parent")).toBe("child");
    expect(component.launches().map((l) => l._id)).toEqual([LAUNCH_ID]);
    finish();
  });

  function cardButton(card: number, testId: string) {
    const cards = element.querySelectorAll(".card");
    return cards[card].querySelector<HTMLElement>(`[data-testid=${testId}]`);
  }

  function dialogButton(label: string) {
    return Array.from(openDialog().querySelectorAll("button")).find(
      (b) => b.textContent.trim() === label,
    );
  }

  async function click(target: HTMLElement) {
    target.click();
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  }

  it("puts Open pipeline and Delete on the card instead of a menu", async () => {
    vi.useFakeTimers();
    await setup();

    const open = cardButton(0, "launch-open");
    const remove = cardButton(0, "launch-delete");

    expect(open.getAttribute("href")).toBe(`/launches/${LAUNCH_ID}`);
    expect(open.getAttribute("target")).toBe("_blank");
    expect(remove).not.toBeNull();
    expect(element.querySelector("[aria-label=Actions]")).toBeNull();
    finish();
  });

  it("names who started each launch, falling back to their ID", async () => {
    vi.useFakeTimers();
    await setup([
      {
        ...listedLaunch(),
        launchedBy: { _id: USER_IDS.owner, name: "Olivia" },
      },
      { ...listedLaunch("launch_two"), launchedBy: { _id: USER_IDS.editor } },
      { ...listedLaunch("launch_three"), launchedBy: undefined },
    ]);

    const by = Array.from(element.querySelectorAll(".card")).map(
      (card) => card.querySelector(".launched-by")?.textContent.trim() ?? null,
    );

    expect(by).toEqual(["by Olivia", `by ${USER_IDS.editor}`, null]);
    finish();
  });

  it("hides Delete on launches started by someone else", async () => {
    vi.useFakeTimers();
    await setup([{ ...listedLaunch(), launchedBy: { _id: USER_IDS.editor } }]);

    const remove = cardButton(0, "launch-delete");

    expect(remove).toBeNull();
    finish();
  });

  it("links an ended launch of a project to a new test case drafted from it", async () => {
    vi.useFakeTimers();
    await setup();

    const save = cardButton(0, "launch-save-as-test");

    expect(save.getAttribute("href")).toBe(
      `/projects/${PROJECT_A_ID}/tests/new?launch=${LAUNCH_ID}`,
    );
    finish();
  });

  it.each([
    { why: "still runs", launch: () => listedLaunch(LAUNCH_ID, "running") },
    {
      why: "someone else started",
      launch: () => ({
        ...listedLaunch(),
        launchedBy: { _id: USER_IDS.editor },
      }),
    },
    {
      why: "a test run made",
      launch: () => ({ ...listedLaunch(), calledVia: "test" }),
    },
    {
      why: "called a deploy",
      launch: () => ({ ...listedLaunch(), deploy: { slug: "summary" } }),
    },
    {
      why: "belongs to no project",
      launch: () => ({ ...listedLaunch(), project: null as object | null }),
    },
  ])("offers no test case from a launch that $why", async ({ launch }) => {
    vi.useFakeTimers();
    await setup([launch()]);

    const save = cardButton(0, "launch-save-as-test");

    expect(save).toBeNull();
    finish();
  });

  it("offers no delete while a launch still runs: interrupt it first", async () => {
    vi.useFakeTimers();
    await setup([listedLaunch(LAUNCH_ID, "running")]);

    const remove = cardButton(0, "launch-delete") as HTMLButtonElement;

    expect(remove.disabled).toBe(true);
    finish();
  });

  it("removes a launch after the user confirms and the server agrees", async () => {
    vi.useFakeTimers();
    await setup([listedLaunch(), listedLaunch("launch_two")]);

    await click(cardButton(0, "launch-delete"));
    await click(dialogButton("Delete"));
    const request = controller.expectOne(`/api/launches/${LAUNCH_ID}`);
    request.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(request.request.method).toBe("DELETE");
    expect(component.launches().map((l) => l._id)).toEqual(["launch_two"]);
    expect(component.removing()[LAUNCH_ID]).toBeUndefined();
    finish();
  });

  it("keeps the launch when the user cancels the confirmation", async () => {
    vi.useFakeTimers();
    await setup();

    await click(cardButton(0, "launch-delete"));
    await click(dialogButton("Cancel"));

    controller.expectNone(`/api/launches/${LAUNCH_ID}`);
    expect(component.launches().map((l) => l._id)).toEqual([LAUNCH_ID]);
    finish();
  });

  it("stops reacting and releases its rooms when destroyed", async () => {
    vi.useFakeTimers();
    await setup();
    const live = TestBed.inject(LiveService);

    fixture.destroy();
    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(
        toInstance(launchResponsePlain("late"), Launch),
      ),
    );

    expect(component.launches().map((l) => l._id)).toEqual([LAUNCH_ID]);
    expect(socket.listenerCount()).toBe(0);
    expect(live.rooms.get(USER_ROOM(USER_IDS.owner)).size).toBe(1);
    expect(live.rooms.has(LAUNCH_ROOM(LAUNCH_ID))).toBe(false);
    finish();
  });
  describe("as cards", () => {
    const IMAGE = {
      format: "png",
      url: "https://cdn.test/a.png",
      width: 640,
      height: 480,
    };

    function withOutputs(_id: string, outputs: object) {
      return { ...listedLaunch(_id), outputs };
    }

    function cards() {
      return Array.from(
        element.querySelectorAll<HTMLElement>(
          "[data-testid=launches-cards] .card",
        ),
      );
    }

    function states() {
      return cards().map(
        (card) =>
          card.querySelector<HTMLElement>("[data-testid=launch-status]")
            .dataset["state"],
      );
    }

    it("previews each launch's image, video, image array or text output", async () => {
      vi.useFakeTimers();
      await seedCards([
        withOutputs("l_image", {
          image: { _id: "image", title: "Image", type: "image", data: IMAGE },
        }),
        withOutputs("l_video", {
          video: {
            _id: "video",
            title: "Video",
            type: "video",
            data: {
              format: "mp4",
              url: "https://cdn.test/v.mp4",
              poster: "https://cdn.test/v.jpg",
              width: 1280,
              height: 720,
            },
          },
        }),
        withOutputs("l_images", {
          images: {
            _id: "images",
            title: "Images",
            type: "image[]",
            data: { images: [IMAGE, IMAGE, IMAGE], count: 3 },
          },
        }),
        withOutputs("l_text", {
          text: {
            _id: "text",
            title: "Caption",
            type: "string",
            data: { value: "A heron at dusk", length: 15 },
          },
        }),
      ]);

      const [image, video, images, text] = cards();

      expect(
        image.querySelector(".results[data-type=image] img"),
      ).not.toBeNull();
      expect(image.querySelector("app-launch-outputs footer")).toBeNull();
      expect(video.querySelector("[data-testid=video-badge]")).not.toBeNull();
      expect(video.querySelector(".results img")).not.toBeNull();
      expect(video.querySelector(".results video")).toBeNull();
      expect(
        images.querySelector("[data-testid=images-count]").textContent,
      ).toMatch(/1\s*\/\s*3/);
      expect(
        images.querySelectorAll("app-launch-outputs footer button").length,
      ).toBe(3);
      expect(text.querySelector(".kind").textContent).toBe("string");
      expect(text.querySelector(".results").textContent).toContain(
        "A heron at dusk",
      );
      const media = [
        image.querySelector(".results img"),
        video.querySelector(".results img"),
        images.querySelector(".results img"),
        ...Array.from(images.querySelectorAll("footer img")),
      ];
      expect(media.map((img) => img.getAttribute("loading"))).toEqual(
        Array(media.length).fill("lazy"),
      );
      expect(media.map((img) => img.getAttribute("decoding"))).toEqual(
        Array(media.length).fill("async"),
      );
      finish();
    });

    it("fetches nothing up front for a card video without a poster", async () => {
      vi.useFakeTimers();
      await seedCards([
        withOutputs("l_video", {
          video: {
            _id: "video",
            title: "Video",
            type: "video",
            data: { format: "mp4", url: "https://cdn.test/v.mp4" },
          },
        }),
      ]);

      const video = cards()[0].querySelector(".results video");

      expect(video.getAttribute("preload")).toBe("none");
      finish();
    });

    it("shows the inputs hint while the page overflows", async () => {
      vi.useFakeTimers();
      await setup();
      const tall = document.createElement("div");
      tall.style.height = "3000px";
      element.appendChild(tall);
      // Taiga's overlay scrollbar covers the button a few frames later (#1084).
      for (let frame = 0; frame < 4; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }

      const hint = await readHint(
        element.querySelector<HTMLElement>("button[aria-label=Inputs]"),
        () => fixture.detectChanges(),
        (shown) => shown.textContent,
      );

      expect(hint).toContain("Cats");
      finish();
    });

    it("shows an image[] input as at most four thumbnails and a +N chip in the inputs hint", async () => {
      vi.useFakeTimers();
      const image = (n: number) => ({
        ...IMAGE,
        url: `https://cdn.test/${n}.png`,
      });
      await setup([
        {
          ...listedLaunch(),
          inputs: {
            photos: {
              title: "Photos",
              type: "image[]",
              order: 1,
              data: {
                images: [1, 2, 3, 4, 5, 6].map(image),
                count: 6,
              },
            },
          },
        },
      ]);

      const button = element.querySelector<HTMLElement>(
        "button[aria-label=Inputs]",
      );

      const { thumbnails, more } = await readHint(
        button,
        () => fixture.detectChanges(),
        (hint) => {
          const thumbnails = Array.from(
            hint.querySelectorAll<HTMLImageElement>(
              "[data-testid=input-images] img",
            ),
          ).map((img) => img.getAttribute("src"));
          const more = hint
            .querySelector("[data-testid=input-images-more]")
            ?.textContent.trim();
          return { thumbnails, more };
        },
      );

      expect(thumbnails.length).toBe(4);
      expect(thumbnails).toEqual(
        [1, 2, 3, 4].map((n) =>
          new ImageProxyPipe().transform(`https://cdn.test/${n}.png`, {
            width: 120,
          }),
        ),
      );
      expect(more).toBe("+2");
      finish();
    });

    it("shows a video input's poster, a json input on one line and clamps text in the inputs hint", async () => {
      vi.useFakeTimers();
      // Shaped like the backend's getIOData: data carries no type of its own.
      await setup([
        {
          ...listedLaunch(),
          inputs: {
            clip: {
              title: "Clip",
              type: "video",
              order: 1,
              data: {
                url: "https://cdn.test/v.mp4",
                poster: "https://cdn.test/v.jpg",
                width: 1280,
                height: 720,
              },
            },
            options: {
              title: "Options",
              type: "json",
              order: 2,
              data: { value: { steps: 20, tags: ["a", "b"] } },
            },
            prompt: {
              title: "Prompt",
              type: "string",
              order: 3,
              data: { value: "A heron at dusk", length: 15 },
            },
          },
        },
      ]);

      const button = element.querySelector<HTMLElement>(
        "button[aria-label=Inputs]",
      );

      const { poster, play, jsonText, jsonClamp, promptClamp } = await readHint(
        button,
        () => fixture.detectChanges(),
        (hint) => {
          const video = hint.querySelector("[data-testid=input-video]");
          const poster = video?.querySelector("img").getAttribute("src");
          const play = video?.querySelector(".play tui-icon");
          const json = hint.querySelector<HTMLElement>(
            "[data-testid=input-json]",
          );
          const jsonText = json?.textContent.trim();
          const jsonClamp = json && getComputedStyle(json).webkitLineClamp;
          const prompt = Array.from(
            hint.querySelectorAll<HTMLElement>(".text"),
          ).find((text) => text.textContent.includes("A heron at dusk"));
          const promptClamp =
            prompt && getComputedStyle(prompt).webkitLineClamp;
          return {
            poster,
            play,
            jsonText,
            jsonClamp,
            promptClamp,
          };
        },
      );

      expect(poster).toBe(
        new ImageProxyPipe().transform("https://cdn.test/v.jpg", {
          width: 300,
        }),
      );
      expect(play).not.toBeNull();
      expect(jsonText).toBe('{"steps":20,"tags":["a","b"]}');
      expect(jsonClamp).toBe("3");
      expect(promptClamp).toBe("3");
      finish();
    });

    it("shows an input given by its default as default in the inputs hint (#950)", async () => {
      vi.useFakeTimers();
      await setup([
        {
          ...listedLaunch(),
          inputs: {
            labels: {
              title: "Labels",
              type: "json",
              order: 1,
              fromDefault: true,
            },
          },
        },
      ]);

      const button = element.querySelector<HTMLElement>(
        "button[aria-label=Inputs]",
      );

      const { shown, json, hintText } = await readHint(
        button,
        () => fixture.detectChanges(),
        (hint) => {
          const shown = hint.querySelector("[data-testid=input-default]");
          const json = hint.querySelector("[data-testid=input-json]");
          const hintText = hint.textContent;
          return { shown, json, hintText };
        },
      );

      expect(shown?.textContent.trim()).toBe("default");
      expect(json).toBeNull();
      expect(hintText).toContain("Labels");
      expect(hintText).not.toContain("Inputs are not filled yet.");
      finish();
    });

    it("shows an audio or archive input as its icon and format in the inputs hint (#918)", async () => {
      vi.useFakeTimers();
      await setup([
        {
          ...listedLaunch(),
          inputs: {
            voice: {
              title: "Voice",
              type: "audio",
              order: 1,
              data: { url: "https://cdn.test/a1.mp3", format: "mp3" },
            },
            bundle: {
              title: "Bundle",
              type: "archive",
              order: 2,
              data: { url: "https://cdn.test/b1" },
            },
          },
        },
      ]);

      const button = element.querySelector<HTMLElement>(
        "button[aria-label=Inputs]",
      );

      const { audioIcon, audioText, archiveIcon, archiveText, players } =
        await readHint(
          button,
          () => fixture.detectChanges(),
          (hint) => {
            const audio = hint.querySelector("[data-testid=input-audio]");
            const audioIcon = audio
              ?.querySelector("tui-icon")
              .getAttribute("icon");
            const audioText = audio?.textContent.trim();
            const archive = hint.querySelector("[data-testid=input-archive]");
            const archiveIcon = archive
              ?.querySelector("tui-icon")
              .getAttribute("icon");
            const archiveText = archive?.textContent.trim();
            const players = hint.querySelectorAll("audio, a").length;
            return {
              audioIcon,
              audioText,
              archiveIcon,
              archiveText,
              players,
            };
          },
        );

      expect(audioIcon).toBe("audio");
      expect(audioText).toBe("MP3");
      expect(archiveIcon).toBe("archive");
      expect(archiveText).toBe("");
      expect(players).toBe(0);
      finish();
    });

    it("previews the first output that fills, even after the first render", async () => {
      vi.useFakeTimers();
      await seedCards([
        withOutputs(LAUNCH_ID, {
          caption: { _id: "caption", title: "Caption", type: "string" },
          image: { _id: "image", title: "Image", type: "image" },
        }),
      ]);
      const before = cards()[0].querySelector("[data-testid=no-outputs]");

      socket.receive("set_output", {
        launch: LAUNCH_ID,
        id: "image",
        output: { _id: "image", title: "Image", type: "image", data: IMAGE },
      });
      fixture.detectChanges();

      expect(before).not.toBeNull();
      expect(
        cards()[0].querySelector(".results")?.getAttribute("data-type"),
      ).toBe("image");
      finish();
    });

    describe("with a Launch Thumbnail", () => {
      const caption = {
        _id: "caption",
        title: "Caption",
        type: "string",
        data: { value: "A heron", length: 7 },
      };
      const image = {
        _id: "image",
        title: "Image",
        type: "image",
        launchThumbnail: true,
      };
      const shownType = () =>
        cards()[0].querySelector(".results").getAttribute("data-type");
      const fillImage = () => {
        // the event carries the stored artefact, without the flag
        socket.receive("set_output", {
          launch: LAUNCH_ID,
          id: "image",
          output: { _id: "image", title: "Image", type: "image", data: IMAGE },
        });
        fixture.detectChanges();
      };

      it("previews it once it fills, the first filled output until then", async () => {
        vi.useFakeTimers();
        await seedCards([withOutputs(LAUNCH_ID, { caption, image })]);
        const before = shownType();

        fillImage();

        expect(before).toBe("string");
        expect(shownType()).toBe("image");
        expect(cards()[0].querySelectorAll("footer .thumb")).toHaveLength(2);
        finish();
      });

      it("keeps the output the user picked when it fills", async () => {
        vi.useFakeTimers();
        await seedCards([withOutputs(LAUNCH_ID, { caption, image })]);

        cards()[0]
          .querySelector<HTMLButtonElement>(
            "app-launch-outputs footer button[aria-label=Caption]",
          )
          .click();
        fillImage();

        expect(shownType()).toBe("string");
        finish();
      });

      it("previews the first filled one by order when several are flagged", async () => {
        vi.useFakeTimers();
        await seedCards([
          withOutputs(LAUNCH_ID, {
            image: { ...image, order: 2, data: IMAGE },
            caption: { ...caption, order: 1, launchThumbnail: true },
            empty: { type: "json", order: 0, launchThumbnail: true },
          }),
        ]);

        const type = shownType();

        expect(type).toBe("string");
        finish();
      });
    });

    it("switches the preview with the thumbnail strip", async () => {
      vi.useFakeTimers();
      await seedCards([
        withOutputs(LAUNCH_ID, {
          image: { _id: "image", title: "Image", type: "image", data: IMAGE },
          caption: {
            _id: "caption",
            title: "Caption",
            type: "string",
            data: { value: "A heron", length: 7 },
          },
        }),
      ]);
      const [card] = cards();
      const before = card.querySelector(".results").getAttribute("data-type");

      card
        .querySelector<HTMLButtonElement>(
          "app-launch-outputs footer button[aria-label=Caption]",
        )
        .click();
      fixture.detectChanges();

      expect(before).toBe("image");
      expect(card.querySelector(".results").getAttribute("data-type")).toBe(
        "string",
      );
      finish();
    });

    it("shows a placeholder while a launch has no outputs", async () => {
      vi.useFakeTimers();
      await seedCards([
        { ...listedLaunch(), status: "running" },
        withOutputs("launch_two", {}),
      ]);

      const placeholders = cards().map((card) =>
        card.querySelector("[data-testid=no-outputs]")?.textContent.trim(),
      );

      expect(states()).toEqual(["running", "done"]);
      expect(placeholders).toEqual(["No outputs yet", "No outputs"]);
      finish();
    });

    it("shows the state, duration and a link to the launch", async () => {
      vi.useFakeTimers();
      const failed = {
        ...listedLaunch("launch_two", "error"),
        errors: ["Boom"],
      };
      await seedCards([{ ...listedLaunch(), fromStart: 12 }, failed]);

      const [first, second] = cards();

      expect(states()).toEqual(["done", "failed"]);
      expect(
        first.querySelector("[data-testid=launch-duration]").textContent.trim(),
      ).toBe("12 s");
      expect(second.querySelector("[data-testid=launch-duration]")).toBeNull();
      expect(
        controller.match((r) => r.url.endsWith("/metrics/finished")),
      ).toEqual([]);
      expect(first.querySelector("a.time").getAttribute("href")).toContain(
        `/launches/${LAUNCH_ID}`,
      );
      finish();
    });

    it("labels each status with its badge", async () => {
      vi.useFakeTimers();
      await seedCards(
        ["running", "stalled", "done", "error", "interrupted"].map((status) =>
          listedLaunch(`launch_${status}`, status),
        ),
      );

      const labels = cards().map((card) =>
        card.querySelector("[data-testid=launch-status]").textContent.trim(),
      );

      expect(states()).toEqual([
        "running",
        "stalled",
        "done",
        "failed",
        "interrupted",
      ]);
      expect(labels).toEqual([
        "Running",
        "Stalled",
        "Done",
        "Failed",
        "Interrupted",
      ]);
      finish();
    });

    /** What hovering the card's status pill shows, "" for no hint. */
    async function pillHint(card: HTMLElement) {
      const pill = card.querySelector<HTMLElement>(
        "[data-testid=launch-status]",
      );

      const hint = await readHint(
        pill,
        () => fixture.detectChanges(),
        (shown) => shown.textContent.trim(),
        { optional: true },
      );
      return hint ?? "";
    }

    it("tells why a launch was interrupted in the hint of its badge", async () => {
      vi.useFakeTimers();
      await seedCards([
        {
          ...listedLaunch("launch_dropped", "interrupted"),
          interruptCause: "caller_ended",
        },
        // interrupted before causes were kept
        listedLaunch("launch_old", "interrupted"),
      ]);
      const [dropped, old] = cards();

      const hints = [await pillHint(dropped), await pillHint(old)];

      expect(hints).toEqual(["Dropped by its caller", ""]);
      expect(
        [dropped, old].map((card) =>
          card
            .querySelector("[data-testid=launch-status]")
            .getAttribute("tabindex"),
        ),
      ).toEqual(["0", null]);
      finish();
    });

    it("tells why a launch was interrupted as soon as launch_ended says so", async () => {
      vi.useFakeTimers();
      await seedCards([listedLaunch("launch_a", "running")]);

      socket.receive("launch_ended", {
        ...launchEndedEventPlain("launch_a", "interrupted"),
        interruptCause: "user",
      });
      fixture.detectChanges();
      const hint = await pillHint(cards()[0]);

      expect(states()).toEqual(["interrupted"]);
      expect(hint).toBe("Stopped by a user");
      finish();
    });

    it("reads a launch just started from the playground as running", async () => {
      vi.useFakeTimers();
      await seedCards([]);

      TestBed.inject(SignalsService).emit(
        new PipelineLaunchedSignal(
          toInstance(launchResponsePlain("launch_new"), Launch),
        ),
      );
      fixture.detectChanges();

      expect(states()).toEqual(["running"]);
      finish();
    });

    it("ends a card at once on launch_ended", async () => {
      vi.useFakeTimers();
      await seedCards([listedLaunch(LAUNCH_ID, "stalled")]);

      socket.receive("launch_ended", launchEndedEventPlain(LAUNCH_ID, "done"));
      fixture.detectChanges();

      expect(states()).toEqual(["done"]);
      expect(component.launches()[0].activeUntil).toBeNull();
      finish();
    });

    it("asks every 30 s for the status of the cards that have not ended", async () => {
      vi.useFakeTimers();
      await seedCards([
        listedLaunch("launch_a", "running"),
        listedLaunch("launch_b", "done"),
        listedLaunch("launch_c", "stalled"),
      ]);

      await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL - 1);
      controller.expectNone((r) => r.url === "/api/launches/status");
      await vi.advanceTimersByTimeAsync(1);
      const poll = controller.expectOne(
        (r) => r.url === "/api/launches/status",
      );
      poll.flush([
        {
          _id: "launch_a",
          status: "running",
          activeUntil: "2026-03-01T12:10:00.000Z",
        },
        { _id: "launch_c", status: "interrupted", activeUntil: null },
      ]);
      fixture.detectChanges();

      expect(poll.request.params.get("ids")).toBe("launch_a,launch_c");
      expect(states()).toEqual(["running", "done", "interrupted"]);
      expect(component.launches()[0].activeUntil).toEqual(
        new Date("2026-03-01T12:10:00.000Z"),
      );
      finish();
    });

    /** A status poll's answer for a launch that ended. */
    function endedAs(_id: string, status: string) {
      return { _id, status, activeUntil: null as string | null };
    }

    it("asks for at most MAX_STATUS_IDS launches a request", async () => {
      vi.useFakeTimers();
      const ids = Array.from(
        { length: MAX_STATUS_IDS + 50 },
        (_, i) => `launch_${i}`,
      );
      await seedCards(ids.map((id) => listedLaunch(id, "running")));

      await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL);
      const polls = controller.match((r) => r.url === "/api/launches/status");
      const asked = polls.map((p) => p.request.params.get("ids").split(","));
      polls[0].flush(asked[0].map((_id) => endedAs(_id, "done")));
      polls[1].flush(asked[1].map((_id) => endedAs(_id, "error")));
      fixture.detectChanges();

      expect(asked.map((batch) => batch.length)).toEqual([MAX_STATUS_IDS, 50]);
      expect(asked.flat()).toEqual(ids);
      expect(states().filter((s) => s === "done").length).toBe(MAX_STATUS_IDS);
      expect(states().filter((s) => s === "failed").length).toBe(50);
      finish();
    });

    it("applies the other batches when one fails and asks again on the next poll", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 500");
      const ids = Array.from(
        { length: MAX_STATUS_IDS + 1 },
        (_, i) => `launch_${i}`,
      );
      await seedCards(ids.map((id) => listedLaunch(id, "running")));

      await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL);
      const [first, second] = controller.match(
        (r) => r.url === "/api/launches/status",
      );
      first.flush(
        { message: "Status unavailable" },
        { status: 500, statusText: "Error" },
      );
      second.flush([
        { _id: ids[MAX_STATUS_IDS], status: "done", activeUntil: null },
      ]);
      fixture.detectChanges();
      const afterFailure = states();
      await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL);
      const again = controller.expectOne(
        (r) => r.url === "/api/launches/status",
      );
      again.flush(
        ids.slice(0, MAX_STATUS_IDS).map((_id) => endedAs(_id, "done")),
      );
      fixture.detectChanges();

      expect(afterFailure.at(-1)).toBe("done");
      expect(afterFailure.slice(0, -1).every((s) => s === "running")).toBe(
        true,
      );
      expect(again.request.params.get("ids")).toBe(
        ids.slice(0, MAX_STATUS_IDS).join(","),
      );
      expect(states().every((s) => s === "done")).toBe(true);
      finish();
    });

    it("stops asking once every card has ended", async () => {
      vi.useFakeTimers();
      await seedCards([listedLaunch("launch_a", "running")]);

      await vi.advanceTimersByTimeAsync(STATUS_POLL_INTERVAL);
      controller
        .expectOne((r) => r.url === "/api/launches/status")
        .flush([{ _id: "launch_a", status: "error", activeUntil: null }]);
      await vi.advanceTimersByTimeAsync(2 * STATUS_POLL_INTERVAL);

      controller.expectNone((r) => r.url === "/api/launches/status");
      expect(states()).toEqual(["failed"]);
      finish();
    });

    it("never asks when every card has ended", async () => {
      vi.useFakeTimers();
      await seedCards([listedLaunch("launch_a", "done")]);

      await vi.advanceTimersByTimeAsync(2 * STATUS_POLL_INTERVAL);

      controller.expectNone((r) => r.url === "/api/launches/status");
      expect(states()).toEqual(["done"]);
      finish();
    });

    it("stops asking when the list is destroyed", async () => {
      vi.useFakeTimers();
      await seedCards([listedLaunch("launch_a", "running")]);

      fixture.destroy();
      await vi.advanceTimersByTimeAsync(2 * STATUS_POLL_INTERVAL);

      expect(controller.match((r) => r.url === "/api/launches/status")).toEqual(
        [],
      );
      finish();
    });

    /** Renders the cards. */
    async function seedCards(launches: object[]) {
      seedAuthorization(userPlain("owner"));
      configureAppTestingModule([LAUNCHES_ROUTE]);
      controller = TestBed.inject(HttpTestingController);
      socket = TestBed.inject(SocketDouble);
      fixture = TestBed.createComponent(AppComponent);
      TestBed.inject(Router).navigateByUrl("/launches");
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      const debug = fixture.debugElement.query(By.directive(LaunchesComponent));
      component = debug.componentInstance as LaunchesComponent;
      element = debug.nativeElement as HTMLElement;
      controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
      controller.expectOne((r) => r.url === "/api/launches").flush(launches);
      fixture.detectChanges();
    }
  });
});

describe("LaunchesComponent before its filter is bound", () => {
  it("ignores events other than a launch", () => {
    vi.useFakeTimers();
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule();
    const fixture = TestBed.createComponent(LaunchesComponent);

    // the Playground form announces its request while the list is created
    TestBed.inject(SignalsService).emit(new LaunchRequestChangedSignal());
    fixture.componentRef.setInput(
      "filter",
      new LaunchesFilter({ project: PROJECT_A_ID }),
    );
    fixture.detectChanges();
    const controller = TestBed.inject(HttpTestingController);
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    controller.expectOne((r) => r.url === "/api/launches").flush([]);

    // RxJS rethrows a handler's error from a timer
    expect(() => vi.runOnlyPendingTimers()).not.toThrow();
    controller.verify();
    fixture.destroy();
  });
});
