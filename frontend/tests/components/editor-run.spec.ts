import { HttpRequest } from "@angular/common/http";
import { TestBed } from "@angular/core/testing";
import { LiveService } from "src/services/live.service";
import { launchResponsePlain } from "../fixtures/launch-results";
import { launch } from "../fixtures/models";
import {
  LAUNCH_ID,
  launchPlain,
  PROJECT_A_ID,
  patchResponsePlain,
  SOCKET_EVENTS,
  USER_IDS,
} from "../fixtures/plain";
import { nodeElement, renderEditor } from "../helpers/editor";
import { Inclusive } from "src/models/launch-request";
import { toInstance } from "src/utils/models";
import { OUTCOME_POLL_INTERVAL } from "src/utils/launch-outcome";
import { expectConsoleError } from "../helpers/console";
import {
  answerChildLaunches,
  answerLaunchStatus,
} from "../helpers/launch-events";
import { isLoading, iconName, openDialog } from "../helpers/taiga";
import { LAUNCH_ROOM, USER_ROOM } from "src/consts/rooms";

/**
 * Wire contracts: POST /api/projects/:_id/launch merges the body into the
 * project's stored launch request and returns the launch without `pipeline`
 * (backend/api/projects/launch-project.ts); POST /api/launches/:id/interrupt
 * returns null (backend/api/launches/interrupt-launch.ts).
 */
const LAUNCH_URL = `/api/projects/${PROJECT_A_ID}/launch`;
const INTERRUPT_URL = `/api/launches/${LAUNCH_ID}/interrupt`;
const NODE_INTERRUPT_URL = "/api/launches/launch_node_two/interrupt";
const UI_DELAY = 250;

type Editor = Awaited<ReturnType<typeof renderEditor>>;

function runButton(element: HTMLElement): HTMLButtonElement {
  return element.querySelector('[data-testid="run-pipeline"]');
}

function nodeRunButton(element: HTMLElement, id: string): HTMLButtonElement {
  const node = element.querySelector(`[data-testid="node-${id}"]`);
  return node.querySelector(".item-actions > button.run");
}

/** Makes `window.open` return a stand-in browser tab and records its use. */
function tabDouble() {
  const tab = {
    location: { href: "" },
    closed: false,
    window: null as unknown as Window,
    open: null as unknown as ReturnType<typeof vi.spyOn>,
  };
  tab.window = {
    location: tab.location,
    opener: {},
    close: () => (tab.closed = true),
  } as unknown as Window;
  tab.open = vi.spyOn(window, "open").mockReturnValue(tab.window);
  return tab;
}

/**
 * Answers the node result reads a launched `app-node` performs; a `null`
 * status (node not started yet) stops further polling.
 */
function answerNodeReads({ controller }: Editor) {
  const reads = controller.match(
    (r: HttpRequest<unknown>) => r.method === "GET" && isNodeRead(r.url),
  );
  for (const read of reads) {
    read.flush(read.request.url.endsWith("/status") ? null : {});
  }
  return reads.map((r) => r.request.url);
}

/** A node's read; the launch's recorded run (`/run`) is answered by the test. */
function isNodeRead(url: string) {
  return (
    url.startsWith(`/api/launches/`) &&
    !url.endsWith("/run") &&
    url !== "/api/launches/status"
  );
}

/**
 * Answers the launch's recorded run read (`GET /api/launches/:id/run`, a
 * launch_runs row or null; backend/api/launches/launch-run.ts) and returns
 * how many there were.
 */
async function answerRun({ controller }: Editor, run: object | null = null) {
  const reads = controller.match(
    (r: HttpRequest<unknown>) =>
      r.method === "GET" && r.url === `/api/launches/${LAUNCH_ID}/run`,
  );
  for (const read of reads) {
    read.flush(run);
  }
  await vi.advanceTimersByTimeAsync(0);
  return reads.length;
}

/** A launch_runs row as the backend sends it. */
function launchRunPlain(status: string, durationMs: number) {
  return {
    launch: LAUNCH_ID,
    status,
    launchedAt: "2026-11-27 10:00:00.000",
    startedAt: "2026-11-27 10:00:02.000",
    finishedAt: "2026-11-27T10:01:46.500Z",
    durationMs,
  };
}

type Status = { state: string; error?: string } | null;

/** Answers every pending node read, with `statuses` per node id. */
async function answerStatuses(
  { controller }: Editor,
  statuses: Record<string, Status> = {},
) {
  const reads = controller.match(
    (r: HttpRequest<unknown>) => r.method === "GET" && isNodeRead(r.url),
  );
  for (const read of reads) {
    const [, , , , node, kind] = read.request.url.split("/");
    if (kind === "status") {
      read.flush(statuses[node] ?? null);
    } else if (kind === "progress") {
      read.flush(null);
    } else {
      read.flush({});
    }
  }
  await vi.advanceTimersByTimeAsync(0);
}

/** Flushes saves `kick()` sends for the sanitized fixture. */
async function answerSaves({ controller }: Editor, revision = "rev_a_2") {
  for (const save of controller.match((r) => r.method === "PATCH")) {
    save.flush(patchResponsePlain(revision));
  }
  await vi.advanceTimersByTimeAsync(UI_DELAY);
}

describe("EditPipelineVisualComponent runs", () => {
  it("launches the whole pipeline in a new tab and keeps the canvas free", async () => {
    vi.useFakeTimers();
    const tab = tabDouble();
    const editor = await renderEditor();
    const { controller, detectChanges, topbar } = editor;

    runButton(topbar).click();
    detectChanges();
    const openedBeforeResponse = tab.open.mock.calls.length;
    await answerSaves(editor);
    const request = controller.expectOne(LAUNCH_URL);
    const busy = isLoading(runButton(topbar));
    request.flush(launchResponsePlain());
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(openedBeforeResponse).toBe(1);
    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({ options: { bucket: "outputs" } });
    expect(busy).toBe(true);
    expect(tab.location.href).toBe(`/launches/${LAUNCH_ID}`);
    expect(tab.window.opener).toBeNull();
    expect(tab.closed).toBe(false);
    expect(editor.editor.launch()).toBeFalsy();
    expect(editor.editor.launching()).toBe(false);
    expect(editor.router.url).not.toContain("launch=");
    expect(iconName(runButton(topbar))).toBe("play");
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("abandons the launch and closes the tab when the save fails", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    const tab = tabDouble();
    const editor = await renderEditor();
    const { controller, manager, detectChanges, topbar } = editor;
    manager.project.pipeline.nodes.get("node_one").title = "Renamed";
    manager.markDirty();

    runButton(topbar).click();
    detectChanges();
    controller
      .expectOne((r) => r.method === "PATCH")
      .flush("Conflict", { status: 409, statusText: "Conflict" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(controller.match(LAUNCH_URL).length).toBe(0);
    expect(manager.status()).toBe("error");
    // The project shows the failed save; the editor opens no dialog of its own.
    expect(openDialog()).toBeNull();
    expect(tab.closed).toBe(true);
    expect(editor.editor.launching()).toBe(false);
    expect(isLoading(runButton(topbar))).toBe(false);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("shows a launch failure, closes the tab and clears progress", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const tab = tabDouble();
    const editor = await renderEditor();
    const { controller, detectChanges, topbar } = editor;

    runButton(topbar).click();
    await answerSaves(editor);
    controller.expectOne(LAUNCH_URL).flush("Launch request is invalid", {
      status: 400,
      statusText: "Bad Request",
    });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(openDialog()?.textContent).toContain("Launch request is invalid");
    expect(tab.closed).toBe(true);
    expect(editor.editor.launching()).toBe(false);
    expect(isLoading(runButton(topbar))).toBe(false);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("runs a single node with inclusive options after kicking the save", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor();
    const { element, controller, detectChanges, manager } = editor;
    manager.project.pipeline.nodes.get("node_two").title = "Edited";

    nodeRunButton(element, "node_two").click();
    detectChanges();
    const patch = controller.expectOne((r) => r.method === "PATCH");
    const early = controller.match(LAUNCH_URL);
    patch.flush(patchResponsePlain("rev_a_2"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    const launch = controller.expectOne(LAUNCH_URL);
    launch.flush(launchResponsePlain("launch_node_two"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();
    const reads = answerNodeReads(editor);

    expect(early.length).toBe(0);
    expect(launch.request.body).toEqual({
      options: { bucket: "outputs" },
      inclusive: { nodes: ["node_two"] },
    });
    expect(editor.editor.launches()["node_two"]._id).toBe("launch_node_two");
    expect(editor.editor.launchingNodes()["node_two"]).toBe(false);
    expect(decodeURIComponent(editor.router.url)).toContain(
      "launches=node_two:launch_node_two",
    );
    expect(reads.every((url) => url.includes("launch_node_two"))).toBe(true);
    expect(editor.socket.emittedEvents(SOCKET_EVENTS.joinRoom)).toContain(
      LAUNCH_ROOM("launch_node_two"),
    );
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("stops running a node when the save before it fails", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    const editor = await renderEditor();
    const { element, controller, detectChanges, manager } = editor;
    manager.project.pipeline.nodes.get("node_two").title = "Edited";

    nodeRunButton(element, "node_two").click();
    detectChanges();
    const launching = editor.editor.launchingNodes()["node_two"];
    controller
      .expectOne((r) => r.method === "PATCH")
      .flush("Conflict", { status: 409, statusText: "Conflict" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(launching).toBe(true);
    expect(controller.match(LAUNCH_URL).length).toBe(0);
    expect(manager.status()).toBe("error");
    expect(openDialog()).toBeNull();
    expect(editor.editor.launchingNodes()["node_two"]).toBe(false);
    expect(editor.editor.launches()["node_two"]).toBeUndefined();
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  /** Runs node_two alone, as launch `launch_node_two`. */
  async function runNodeTwo(editor: Editor) {
    const { element, controller, detectChanges } = editor;
    nodeRunButton(element, "node_two").click();
    detectChanges();
    await answerSaves(editor);
    controller
      .expectOne(LAUNCH_URL)
      .flush(launchResponsePlain("launch_node_two"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();
    answerNodeReads(editor);
  }

  it("names the node's stop button for stopping its run", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor();
    await runNodeTwo(editor);

    const button = nodeRunButton(editor.element, "node_two");

    expect(button.getAttribute("aria-label")).toBe("Stop this run");
    answerChildLaunches(editor.controller);
    editor.controller.verify();
  });

  it("interrupts a single-node run's launch, then hides it and leaves its room", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor();
    const { element, controller, detectChanges, socket } = editor;
    await runNodeTwo(editor);

    nodeRunButton(element, "node_two").click();
    detectChanges();
    const interrupt = controller.expectOne(NODE_INTERRUPT_URL);
    const busy = isLoading(nodeRunButton(element, "node_two"));
    interrupt.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(interrupt.request.method).toBe("POST");
    expect(busy).toBe(true);
    expect(editor.editor.launches()["node_two"]).toBeUndefined();
    expect(editor.editor.launchingNodes()["node_two"]).toBe(false);
    expect(editor.router.url).not.toContain("launches=");
    expect(socket.emittedEvents(SOCKET_EVENTS.leaveRoom)).toContain(
      LAUNCH_ROOM("launch_node_two"),
    );
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("keeps a node's run shown and shows the error when interrupting it fails", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    const editor = await renderEditor();
    const { element, controller, detectChanges } = editor;
    await runNodeTwo(editor);

    nodeRunButton(element, "node_two").click();
    controller
      .expectOne(NODE_INTERRUPT_URL)
      .flush("Failed", { status: 500, statusText: "Server Error" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(editor.editor.launches()["node_two"]._id).toBe("launch_node_two");
    expect(editor.editor.launchingNodes()["node_two"]).toBe(false);
    expect(isLoading(nodeRunButton(element, "node_two"))).toBe(false);
    expect(decodeURIComponent(editor.router.url)).toContain(
      "launches=node_two:launch_node_two",
    );
    expect(openDialog()).not.toBeNull();
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("hides a node's run whose launch the backend no longer holds", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 404");
    const editor = await renderEditor();
    const { element, controller, detectChanges } = editor;
    await runNodeTwo(editor);

    nodeRunButton(element, "node_two").click();
    controller
      .expectOne(NODE_INTERRUPT_URL)
      .flush("Not found", { status: 404, statusText: "Not Found" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(editor.editor.launches()["node_two"]).toBeUndefined();
    expect(editor.router.url).not.toContain("launches=");
    expect(openDialog()).toBeNull();
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("releases its rooms and socket listeners when destroyed", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor();
    const { element, controller, detectChanges, socket, fixture } = editor;
    const live = TestBed.inject(LiveService);
    nodeRunButton(element, "node_two").click();
    detectChanges();
    await answerSaves(editor);
    controller.expectOne(LAUNCH_URL).flush(launchResponsePlain());
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();
    answerNodeReads(editor);
    const userRefs = live.rooms.get(USER_ROOM(USER_IDS.owner)).size;

    fixture.destroy();
    socket.receive("node_done", { launch: LAUNCH_ID, node: "node_one" });

    // The editor holds no user room; only MeManager's remains.
    expect(userRefs).toBe(1);
    expect(socket.listenerCount()).toBe(0);
    expect(live.rooms.get(USER_ROOM(USER_IDS.owner)).size).toBe(1);
    expect(live.rooms.has(LAUNCH_ROOM(LAUNCH_ID))).toBe(false);
    expect(socket.emittedEvents(SOCKET_EVENTS.leaveRoom)).toEqual([
      LAUNCH_ROOM(LAUNCH_ID),
    ]);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("refreshes a re-launched node once per event, ignoring stale launches", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor();
    const { element, controller, detectChanges, socket } = editor;
    const launchNode = async (id: string) => {
      nodeRunButton(element, "node_two").click();
      detectChanges();
      await answerSaves(editor);
      controller.expectOne(LAUNCH_URL).flush(launchResponsePlain(id));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      detectChanges();
      answerNodeReads(editor);
    };
    await launchNode("launch_first");
    nodeRunButton(element, "node_two").click();
    controller.expectOne("/api/launches/launch_first/interrupt").flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();
    await launchNode("launch_second");

    socket.receive("node_running", {
      launch: "launch_second",
      node: "node_two",
    });
    const current = controller.match((r) => r.url.endsWith("/status"));
    socket.receive("node_running", {
      launch: "launch_first",
      node: "node_two",
    });
    const stale = controller.match((r) => r.url.endsWith("/status"));

    expect(current.map((r) => r.request.url)).toEqual([
      "/api/launches/launch_second/node_two/status",
    ]);
    expect(stale.length).toBe(0);
    current.forEach((r) => r.flush(null));
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });
});

describe("EditPipelineVisualComponent launch page", () => {
  function interruptButton(element: HTMLElement): HTMLButtonElement | null {
    return element.querySelector('[data-testid="interrupt-launch"]');
  }

  const RUNNING = {
    node_one: { state: "done" },
    node_two: { state: "running" },
  };

  it("interrupts the running launch and hides the interrupt button", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { controller, detectChanges, topbar } = editor;
    await answerStatuses(editor, RUNNING);
    detectChanges();

    interruptButton(topbar).click();
    detectChanges();
    const interrupt = controller.expectOne(INTERRUPT_URL);
    const busy = isLoading(interruptButton(topbar));
    interrupt.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(interrupt.request.method).toBe("POST");
    expect(busy).toBe(true);
    expect(interruptButton(topbar)).toBeNull();
    expect(editor.editor.launch()._id).toBe(LAUNCH_ID);
    await answerStatuses(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
    // a running node's status is polled while the page lives
    editor.fixture.destroy();
  });

  it("keeps the interrupt button and shows the error when interrupting fails", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 404");
    const editor = await renderEditor({ launch: launch() });
    const { controller, detectChanges, topbar } = editor;
    await answerStatuses(editor, RUNNING);
    detectChanges();

    interruptButton(topbar).click();
    controller
      .expectOne(INTERRUPT_URL)
      .flush("Not found", { status: 404, statusText: "Not Found" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    expect(interruptButton(topbar)).not.toBeNull();
    expect(isLoading(interruptButton(topbar))).toBe(false);
    expect(openDialog()).not.toBeNull();
    await answerStatuses(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
    // a running node's status is polled while the page lives
    editor.fixture.destroy();
  });

  const loaded: [string, Record<string, Status>, boolean][] = [
    ["a running node", RUNNING, true],
    [
      "a finished launch",
      { node_one: { state: "done" }, node_two: { state: "done" } },
      false,
    ],
    [
      "a failed launch",
      { node_one: { state: "error", error: "Boom" }, node_two: null },
      false,
    ],
    ["no node states, e.g. expired", {}, false],
  ];
  for (const [name, statuses, offered] of loaded) {
    it(`offers Stop on load only for ${name}`, async () => {
      vi.useFakeTimers();
      const editor = await renderEditor({ launch: launch() });
      const { controller, detectChanges, topbar } = editor;

      await answerStatuses(editor, statuses);
      detectChanges();

      expect(interruptButton(topbar) !== null).toBe(offered);
      await answerStatuses(editor);
      await answerRun(editor);
      answerChildLaunches(controller);
      answerLaunchStatus(controller);
      controller.verify();
      // a running node's status is polled while the page lives
      editor.fixture.destroy();
    });
  }

  it("marks the nodes the launch started from", async () => {
    vi.useFakeTimers();
    const started = launch();
    started.launchRequest.inclusive = toInstance(
      { nodes: ["node_two"] },
      Inclusive,
    );
    const editor = await renderEditor({ launch: started });
    const { controller, detectChanges, element } = editor;
    await answerStatuses(editor);
    detectChanges();

    const marks = ["node_one", "node_two"].map(
      (id) =>
        nodeElement(element, id)
          .querySelector('[data-testid="node-auto-start"]')
          ?.getAttribute("aria-label") ?? null,
    );

    expect(marks).toEqual([null, "Started here"]);
    await answerStatuses(editor);
    await answerRun(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("hides Stop once the last running node finishes", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { controller, detectChanges, topbar } = editor;
    await answerStatuses(editor, RUNNING);
    detectChanges();
    const running = interruptButton(topbar) !== null;

    await vi.advanceTimersByTimeAsync(2000);
    await answerStatuses(editor, { node_two: { state: "done" } });
    await answerStatuses(editor);
    detectChanges();

    expect(running).toBe(true);
    expect(interruptButton(topbar)).toBeNull();
    // the end of a Launch watched live asks for its recorded run (#1182)
    controller
      .expectOne(`/api/launches/${LAUNCH_ID}/run`)
      .flush(null, { status: 204, statusText: "No Content" });
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });
});

describe("EditPipelineVisualComponent run feedback", () => {
  function pill(element: HTMLElement) {
    return element.querySelector<HTMLElement>('[data-testid="launch-state"]');
  }

  /** The fixture's only node-to-node wire, node_one → node_two. */
  function nodeWire(element: HTMLElement) {
    return element.querySelector(".pane > svg path:not(.param):not(.pending)");
  }

  it("shows a failed node inline, marks the launch failed and opens its log", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { element, detectChanges, router, controller, topbar } = editor;

    await answerStatuses(editor, {
      node_one: { state: "error", error: "Boom" },
      node_two: { state: "done" },
    });
    detectChanges();
    const node = element.querySelector('[data-testid="node-node_one"]');
    const message = node.querySelector('[role="alert"] p')?.textContent;
    const retry = node.querySelector('[data-testid="node-retry"]');
    node.querySelector<HTMLElement>('[data-testid="node-show-log"]').click();
    await vi.advanceTimersByTimeAsync(0);
    detectChanges();

    expect(node.querySelector('[data-testid="node-failed"]')).not.toBeNull();
    expect(message?.trim()).toBe("Boom");
    expect(retry).toBeNull();
    expect(pill(topbar).dataset["state"]).toBe("failed");
    expect(pill(topbar).textContent).toContain("Failed");
    expect(router.url).toContain("(right:nodes/node_one/logs)");
    await answerStatuses(editor);
    await answerRun(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("marks a launch stopped when its run was recorded interrupted with every node done", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { detectChanges, controller, topbar } = editor;

    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });
    detectChanges();
    const before = pill(topbar).dataset["state"];
    await answerRun(editor, launchRunPlain("interrupted", 9_195));
    detectChanges();

    expect(before).toBe("done");
    expect(pill(topbar).dataset["state"]).toBe("stopped");
    expect(pill(topbar).textContent).toContain("Stopped");
    await answerStatuses(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  /** The launch's status as GET /api/launches/status answers it. */
  function ended(status: string, interruptCause?: string) {
    return {
      _id: LAUNCH_ID,
      status,
      activeUntil: null as string | null,
      ...(interruptCause && { interruptCause }),
    };
  }

  it("marks a launch stopped from its status before its run is recorded", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { detectChanges, controller, topbar } = editor;
    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });

    answerLaunchStatus(controller, ended("interrupted", "caller_ended"));
    await vi.advanceTimersByTimeAsync(0);
    await answerRun(editor);
    detectChanges();

    expect(pill(topbar).dataset["state"]).toBe("stopped");
    expect(
      topbar
        .querySelector('[data-testid="launch-stopped"]')
        .getAttribute("title"),
    ).toBe("Dropped by its caller");
    await answerStatuses(editor);
    answerChildLaunches(controller);
    controller.verify();
  });

  it("marks a launch that never ran a node stopped", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { detectChanges, controller, topbar } = editor;
    await answerStatuses(editor);
    detectChanges();
    const before = pill(topbar);

    answerLaunchStatus(controller, ended("interrupted", "parent_failed"));
    await vi.advanceTimersByTimeAsync(0);
    await answerRun(editor);
    detectChanges();

    expect(before).toBeNull();
    expect(pill(topbar).dataset["state"]).toBe("stopped");
    expect(pill(topbar).textContent).toContain("Stopped");
    answerChildLaunches(controller);
    controller.verify();
  });

  it("reads the status again when the launch ends", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { detectChanges, controller, topbar, socket } = editor;
    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });
    await answerStatuses(editor);
    answerLaunchStatus(controller);
    await vi.advanceTimersByTimeAsync(0);
    detectChanges();
    const before = pill(topbar).dataset["state"];

    socket.receive("launch_ended", {
      launch: LAUNCH_ID,
      status: "interrupted",
    });
    await vi.advanceTimersByTimeAsync(0);
    await answerStatuses(editor);
    answerLaunchStatus(controller, ended("interrupted"));
    await vi.advanceTimersByTimeAsync(0);
    await answerRun(editor);
    detectChanges();

    expect(before).toBe("done");
    expect(pill(topbar).dataset["state"]).toBe("stopped");
    answerChildLaunches(controller);
    controller.verify();
  });

  it("polls the status while nothing runs until the launch ended", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { detectChanges, controller, topbar } = editor;
    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });
    answerLaunchStatus(controller);
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);
    const polled = answerLaunchStatus(controller, ended("error"));
    await vi.advanceTimersByTimeAsync(0);
    await answerRun(editor);
    detectChanges();
    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);
    const after = answerLaunchStatus(controller);

    expect(polled).toBe(1);
    expect(pill(topbar).dataset["state"]).toBe("failed");
    expect(after).toBe(0);
    await answerStatuses(editor);
    answerChildLaunches(controller);
    controller.verify();
  });

  it("shows the nodes an interrupt stopped and marks the launch stopped", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { element, detectChanges, controller, topbar } = editor;

    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "stopped" },
    });
    detectChanges();
    const marks = ["node_one", "node_two"].map(
      (id) =>
        nodeElement(element, id)
          .querySelector('[data-testid="node-stopped"]')
          ?.textContent?.trim() ?? null,
    );

    expect(marks).toEqual([null, "Stopped"]);
    expect(pill(topbar).dataset["state"]).toBe("stopped");
    expect(pill(topbar).textContent).toContain("Stopped");
    expect(topbar.querySelector('[data-testid="interrupt-launch"]')).toBeNull();
    await answerStatuses(editor);
    await answerRun(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it.each([
    {
      name: "tells why in the pill's hint and the info card",
      run: { interruptCause: "caller_ended" },
      title: "Dropped by its caller",
      row: "Dropped by its caller",
    },
    {
      name: "tells nothing for a launch interrupted before causes were kept",
      run: {},
      title: null,
      row: null,
    },
  ])("of an interrupted launch $name", async ({ run, title, row }) => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { element, detectChanges, controller, topbar } = editor;
    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "stopped" },
    });
    await answerStatuses(editor);

    await answerRun(editor, { ...launchRunPlain("interrupted", 1000), ...run });
    detectChanges();

    const stopped = topbar.querySelector('[data-testid="launch-stopped"]');
    expect(stopped.textContent.trim()).toBe("Stopped");
    expect(stopped.getAttribute("title")).toBe(title);
    expect(
      element
        .querySelector('[data-testid="launch-info-interrupt-cause"]')
        ?.textContent.trim() ?? null,
    ).toBe(row);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("counts the elapsed time while a node runs and animates its wires", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { element, detectChanges, controller, topbar } = editor;
    editor.editor.launch().startedAt = new Date(Date.now() - 42_000);

    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "running" },
    });
    detectChanges();
    const running = {
      state: pill(topbar).dataset["state"],
      elapsed: topbar.querySelector('[data-testid="launch-elapsed"]')
        .textContent,
      wire: nodeWire(element).classList.contains("running"),
    };
    await vi.advanceTimersByTimeAsync(1000);
    detectChanges();
    const ticked = topbar.querySelector(
      '[data-testid="launch-elapsed"]',
    ).textContent;
    await vi.advanceTimersByTimeAsync(1000);
    await answerStatuses(editor, { node_two: { state: "done" } });
    await answerStatuses(editor);
    detectChanges();
    const finished = () =>
      element.querySelector('[data-testid="launch-info-finished"]');
    const unrecorded = finished();
    // the recorded run shows without a reload (#1182)
    controller.expectOne(`/api/launches/${LAUNCH_ID}/run`).flush({
      launch: LAUNCH_ID,
      status: "done",
      finishedAt: new Date().toISOString(),
      durationMs: 44_000,
    });
    await vi.advanceTimersByTimeAsync(5000);
    detectChanges();

    expect(running).toEqual({ state: "running", elapsed: "0:42", wire: true });
    expect(ticked).toBe("0:43");
    expect(pill(topbar).dataset["state"]).toBe("done");
    expect(
      topbar.querySelector('[data-testid="launch-elapsed"]').textContent,
    ).toBe("0:44");
    expect(nodeWire(element).classList.contains("running")).toBe(false);
    expect(unrecorded).toBeNull();
    expect(finished()).not.toBeNull();
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("counts from the start of a launch that waited in its scope and shows it", async () => {
    vi.useFakeTimers();
    const queued = launch();
    queued.launchedAt = new Date(Date.now() - 60_000);
    queued.startedAt = undefined;
    const editor = await renderEditor({ launch: queued });
    const { element, detectChanges, controller, topbar, socket } = editor;
    const started = () =>
      element.querySelector('[data-testid="launch-info-started"]');
    await answerStatuses(editor);
    detectChanges();
    const before = started();

    socket.receive("launch_started", {
      launch: LAUNCH_ID,
      startedAt: new Date(Date.now() - 5_000).toISOString(),
    });
    socket.receive("node_running", { launch: LAUNCH_ID, node: "node_one" });
    await answerStatuses(editor, { node_one: { state: "running" } });
    detectChanges();

    expect(before).toBeNull();
    expect(started()).not.toBeNull();
    expect(
      topbar.querySelector('[data-testid="launch-elapsed"]').textContent,
    ).toBe("0:05");
    await vi.advanceTimersByTimeAsync(2000);
    await answerStatuses(editor, { node_one: { state: "done" } });
    await answerStatuses(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("reads the start of a waiting launch again when its room is joined", async () => {
    vi.useFakeTimers();
    const queued = launch();
    queued.startedAt = undefined;
    const editor = await renderEditor({ launch: queued });
    const { element, detectChanges, controller } = editor;
    const read = () =>
      controller.match(
        (r: HttpRequest<unknown>) =>
          r.method === "GET" && r.url === `/api/launches/${LAUNCH_ID}`,
      );

    const reads = read();
    reads.forEach((r) =>
      r.flush({ ...launchPlain(), startedAt: "2026-03-01T12:00:07.000Z" }),
    );
    await vi.advanceTimersByTimeAsync(0);
    detectChanges();

    expect(reads.length).toBe(1);
    expect(
      element.querySelector('[data-testid="launch-info-started"]'),
    ).not.toBeNull();
    expect(read().length).toBe(0);
    await answerStatuses(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("shows the recorded total of a finished launch it opens", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { detectChanges, controller, topbar } = editor;

    await answerStatuses(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });
    const reads = await answerRun(editor, launchRunPlain("done", 104_500));
    detectChanges();
    await answerStatuses(editor);
    await vi.advanceTimersByTimeAsync(5000);
    detectChanges();

    expect(reads).toBe(1);
    expect(pill(topbar).dataset["state"]).toBe("done");
    expect(
      topbar.querySelector('[data-testid="launch-elapsed"]').textContent,
    ).toBe("1:44");
    expect(await answerRun(editor)).toBe(0);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("follows a node through the queue and waiting for its inputs", async () => {
    vi.useFakeTimers();
    const shown = launch();
    shown.launchRequest.inclusive = undefined;
    const editor = await renderEditor({ launch: shown });
    const { detectChanges, controller, socket, topbar } = editor;
    const event = { launch: LAUNCH_ID, node: "node_two" };

    await answerStatuses(editor, { node_one: { state: "done" } });
    await answerRun(editor);
    detectChanges();
    const skipped = pill(topbar).dataset["state"];
    socket.receive("node_flow", event);
    await answerStatuses(editor);
    detectChanges();
    const queued = pill(topbar).dataset["state"];
    socket.receive("node_not_ready", event);
    await answerStatuses(editor);
    detectChanges();
    const waiting = {
      state: pill(topbar).dataset["state"],
      title: pill(topbar).querySelector("[title]")?.getAttribute("title"),
    };

    expect(skipped).toBe("done");
    expect(queued).toBe("running");
    expect(waiting).toEqual({
      state: "idle",
      title: "Nothing is running and the workflow isn't finished",
    });
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("says on a node card that the archive did not keep values too large", async () => {
    vi.useFakeTimers();
    const shown = launch();
    shown.pipeline.nodes.get("node_one").outputs.get("text").featured = true;
    const editor = await renderEditor({ launch: shown });
    const { detectChanges, controller, element } = editor;
    const tooLarge = { truncated: true, size: 1_468_006 };

    for (let round = 0; round < 2; round++) {
      for (const read of controller.match(
        (r) => r.method === "GET" && isNodeRead(r.url),
      )) {
        const [, , , , node, kind] = read.request.url.split("/");
        if (kind === "status") {
          read.flush(node === "node_one" ? { state: "done" } : null);
        } else {
          read.flush(node === "node_one" ? tooLarge : {});
        }
      }
      await vi.advanceTimersByTimeAsync(0);
    }
    await answerRun(editor);
    detectChanges();

    const card = nodeElement(element, "node_one");
    const notices = [
      ...card.querySelectorAll('[data-testid="truncated-value"]'),
    ].map((n) => n.textContent.trim());
    expect(notices).toEqual([
      "Too large to keep (1.4 MB)",
      "Too large to keep (1.4 MB)",
    ]);
    expect(card.querySelector("ul.widgets").classList).toContain("concealed");
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("links a script node to the Child Launches it started", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launch() });
    const { element, detectChanges, controller } = editor;

    await answerStatuses(editor, { node_one: { state: "done" } });
    await answerRun(editor);
    answerChildLaunches(controller, ["node_one"]);
    detectChanges();
    const link = (node: string) =>
      nodeElement(element, node).querySelector<HTMLAnchorElement>(
        '[data-testid="node-child-launch"]',
      );

    expect(link("node_one")?.getAttribute("href")).toBe(
      `/launches/${LAUNCH_ID}/child/node_one`,
    );
    expect(link("node_two")).toBeNull();
    answerNodeReads(editor);
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });

  it("offers Retry on a node that failed in the editor and runs it again", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor();
    const { element, detectChanges, controller, topbar } = editor;
    editor.editor.launches.set({ node_one: launch() });
    detectChanges();

    await answerStatuses(editor, {
      node_one: { state: "error", error: "Boom" },
    });
    detectChanges();
    element
      .querySelector<HTMLElement>(
        '[data-testid="node-node_one"] [data-testid="node-retry"]',
      )
      .click();
    detectChanges();
    await answerSaves(editor);
    const request = controller.expectOne(LAUNCH_URL);
    request.flush(launchResponsePlain("launch_retry"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();
    await answerStatuses(editor);
    detectChanges();

    expect(request.request.body).toEqual({
      options: { bucket: "outputs" },
      inclusive: { nodes: ["node_one"] },
    });
    expect(editor.editor.launches()["node_one"]._id).toBe("launch_retry");
    expect(element.querySelector('[data-testid="node-failed"]')).toBeNull();
    expect(topbar.querySelector('[data-testid="launch-state"]')).toBeNull();
    answerChildLaunches(controller);
    answerLaunchStatus(controller);
    controller.verify();
  });
});
