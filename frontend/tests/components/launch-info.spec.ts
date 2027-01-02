import { HttpRequest } from "@angular/common/http";
import { LAUNCH_INFO_KEY } from "src/app/launch-info/launch-info.component";
import { Launch } from "src/models/launch";
import { toInstance } from "src/utils/models";
import {
  LAUNCH_ID,
  launchPlain,
  PROJECT_A_ID,
  TEAM_ID,
  USER_IDS,
} from "../fixtures/plain";
import { renderEditor } from "../helpers/editor";

type Editor = Awaited<ReturnType<typeof renderEditor>>;
type Status = { state: string } | null;

/** The Launch page's Launch (GET /api/launches/:id) with `overrides`. */
function launchWith(overrides: object = {}): Launch {
  return toInstance(
    {
      ...launchPlain(),
      launchedBy: { _id: USER_IDS.owner },
      comment: "UI call",
      ...overrides,
    },
    Launch,
  );
}

/**
 * Answers the node reads of the canvas (status per node id, null for the
 * rest), the recorded run (GET /api/launches/:id/run, a launch_runs row
 * or null until the launch finished; backend/api/launches/launch-run.ts) and
 * the launch's status (GET /api/launches/status, still running).
 */
async function answerReads(
  { controller }: Editor,
  statuses: Record<string, Status> = {},
  run: object | null = null,
) {
  const reads = controller.match(
    (r: HttpRequest<unknown>) =>
      r.method === "GET" && r.url.startsWith("/api/launches/"),
  );
  for (const read of reads.filter(({ cancelled }) => !cancelled)) {
    const url = read.request.url;
    if (url === "/api/launches/status") {
      const _id = read.request.params.get("ids");
      read.flush([{ _id, status: "running", activeUntil: null }]);
      continue;
    }
    if (url.endsWith("/run")) {
      read.flush(run);
      continue;
    }
    const [, , , , node, kind] = url.split("/");
    read.flush(kind === "status" ? (statuses[node] ?? null) : null);
  }
  await vi.advanceTimersByTimeAsync(0);
}

function byTestId(root: HTMLElement, id: string) {
  return root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

describe("LaunchInfoComponent on the Launch page", () => {
  beforeEach(() => localStorage.removeItem(LAUNCH_INFO_KEY));

  it("puts the Launch's breadcrumbs in the app top bar", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launchWith() });
    const { topbar, detectChanges } = editor;
    await answerReads(editor);
    detectChanges();

    const crumbs = byTestId(topbar, "launch-crumbs");
    const links = [...crumbs.querySelectorAll("tui-breadcrumbs a")].map((a) => [
      a.textContent.trim(),
      a.getAttribute("href"),
    ]);
    const current = crumbs.querySelector<HTMLElement>("[aria-current=page]");

    expect(links).toEqual([
      ["Pipelines", "/projects"],
      ["Project A", `/projects/${PROJECT_A_ID}`],
      ["Launches", `/projects/${PROJECT_A_ID}/launches`],
    ]);
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.textContent.trim()).toMatch(/^1 Mar, \d\d:\d\d$/);
  });

  it("shows who started the Launch, how, and how far its nodes got", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launchWith() });
    const { element, detectChanges } = editor;
    await answerReads(editor, { node_one: { state: "done" } });
    detectChanges();

    const text = (id: string) => byTestId(element, id)?.textContent.trim();
    const total = editor.editor.pipeline().nodes.size;

    expect(text("launch-info-by")).toBe(USER_IDS.owner);
    expect(text("launch-info-source")).toBe("Canvas");
    expect(text("launch-info-nodes")).toContain(`1/${total} done`);
    expect(text("launch-info-id")).toBe(LAUNCH_ID);
    expect(byTestId(element, "launch-info-parent")).toBeNull();
    expect(byTestId(element, "launch-info-errors")).toBeNull();
    expect(byTestId(element, "launch-info-team")).toBeNull();
    expect(byTestId(element, "launch-info-awaited")).toBeNull();
  });

  it("names who started the Launch by their name when they have one", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({
      launch: launchWith({
        launchedBy: { _id: USER_IDS.owner, name: "Olivia Owner" },
      }),
    });
    await answerReads(editor);
    editor.detectChanges();

    expect(byTestId(editor.element, "launch-info-by").textContent.trim()).toBe(
      "Olivia Owner",
    );
  });

  it("leaves out who started a Launch nobody is recorded for", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({
      launch: launchWith({ launchedBy: undefined }),
    });
    await answerReads(editor);
    editor.detectChanges();

    expect(byTestId(editor.element, "launch-info-by")).toBeNull();
  });

  it("names the Team of a Team project", async () => {
    vi.useFakeTimers();
    const launch = launchWith({
      project: {
        _id: PROJECT_A_ID,
        title: "Project A",
        team: { _id: TEAM_ID, name: "Design" },
      },
    });
    const editor = await renderEditor({ launch });
    const { element, detectChanges } = editor;
    await answerReads(editor);
    detectChanges();

    expect(
      byTestId(element, "launch-info-team")
        .querySelector("[data-testid=team-badge]")
        .textContent.trim(),
    ).toBe("Design");
  });

  it("shows the finish time once the run is recorded", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launchWith() });
    const { element, detectChanges } = editor;
    await answerReads(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });
    detectChanges();

    await answerReads(
      editor,
      {},
      {
        launch: LAUNCH_ID,
        status: "done",
        finishedAt: "2026-03-01T12:01:46.500Z",
        durationMs: 105500,
      },
    );
    detectChanges();

    expect(byTestId(element, "launch-info-finished")).not.toBeNull();
    expect(byTestId(element, "launch-info-status").textContent).toContain(
      "1:45",
    );
  });

  it.each([
    { kind: "marks a Launch over", slaSeconds: 60, text: "1m · 45s over" },
    { kind: "keeps quiet about one within", slaSeconds: 120, text: undefined },
  ])("$kind its Project's SLA (#1180)", async ({ slaSeconds, text }) => {
    vi.useFakeTimers();
    const editor = await renderEditor({
      launch: launchWith({
        project: { _id: PROJECT_A_ID, title: "Project A", slaSeconds },
      }),
    });
    const { element, detectChanges } = editor;
    await answerReads(editor, {
      node_one: { state: "done" },
      node_two: { state: "done" },
    });
    detectChanges();

    await answerReads(
      editor,
      {},
      {
        launch: LAUNCH_ID,
        status: "done",
        deploy: "owner/api",
        finishedAt: "2026-03-01T12:01:46.500Z",
        durationMs: 105000,
      },
    );
    detectChanges();

    expect(
      byTestId(element, "launch-info-sla")
        ?.textContent.replace(/\s+/g, " ")
        .trim(),
    ).toBe(text);
  });

  it("links a Child Launch to its parent and its errors to the logs", async () => {
    vi.useFakeTimers();
    const launch = launchWith({
      parent: "launch_parent",
      depth: 1,
      comment: "Child of launch launch_parent node deploy",
      errors: ["Boom"],
    });
    const editor = await renderEditor({ launch });
    const { element, detectChanges } = editor;
    await answerReads(editor);
    detectChanges();

    const parent = byTestId(element, "launch-info-parent");
    const errors = byTestId(element, "launch-info-errors");

    expect(byTestId(element, "launch-info-source").textContent.trim()).toBe(
      "Child launch",
    );
    expect(parent.getAttribute("href")).toBe("/launches/launch_parent");
    expect(errors.textContent.trim()).toBe("1");
    expect(errors.getAttribute("href")).toContain("right:logs");
  });

  it("lists the outputs a Child Launch's caller awaits", async () => {
    vi.useFakeTimers();
    const launch = launchWith({
      parent: "launch_parent",
      depth: 1,
      awaitedOutputs: ["siglip2", "caption"],
    });
    const editor = await renderEditor({ launch });
    const { element, detectChanges } = editor;
    await answerReads(editor);
    detectChanges();

    const awaited = byTestId(element, "launch-info-awaited");

    expect(awaited.textContent.trim()).toBe("siglip2, caption");
  });

  it("collapses the card and remembers it", async () => {
    vi.useFakeTimers();
    const editor = await renderEditor({ launch: launchWith() });
    const { element, detectChanges } = editor;
    await answerReads(editor);
    detectChanges();

    byTestId(element, "launch-info-toggle").click();
    detectChanges();

    expect(byTestId(element, "launch-info-details")).toBeNull();
    expect(
      byTestId(element, "launch-info-toggle").getAttribute("aria-expanded"),
    ).toBe("false");
    expect(localStorage.getItem(LAUNCH_INFO_KEY)).toBe("collapsed");
  });
});
