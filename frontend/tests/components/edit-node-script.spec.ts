import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { TuiRoot } from "@taiga-ui/core";
import { BehaviorSubject } from "rxjs";
import { EditNodeScriptComponent } from "src/app/edit-node-script/edit-node-script.component";
import { UI_DELAY } from "src/consts/ui";
import { NodeExecution } from "src/enums/node-execution";
import { projectA } from "../fixtures/models";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";
import { typeInto } from "../helpers/editor-stubs";
import {
  activeSegment,
  pickSegment,
  segmentLabels,
  openDialog,
  popupRoot,
  hover,
  unhover,
} from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

const REFERENCE = "registry:artworks@3/echo_node/script.js";
const SOURCE =
  'import { next } from "../node.js";\nexport function run() { return next({}); }';

function setup(
  script = REFERENCE,
  { role = "editor" as "editor" | "owner", source = "catalog" } = {},
) {
  seedAuthorization(userPlain(role));
  const project = projectA();
  const node = project.pipeline.nodes.values().next().value;
  node.script = script;
  node.source = source;
  const data = new BehaviorSubject({ project, node: { id: "node_one", node } });
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, { useValue: { data } });
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(EditNodeScriptComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const save = () =>
    Array.from(element.querySelectorAll("button")).find(
      (b) => b.textContent.trim() === "Save",
    );
  const editor = () => element.querySelector("textarea") as HTMLTextAreaElement;
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };
  const load = async () => {
    controller.expectOne("/api/nodes/script-source").flush({ source: SOURCE });
    await settle();
  };
  const execution = () => element.querySelector("tui-segmented");
  return {
    fixture,
    controller,
    node,
    editor,
    save,
    settle,
    load,
    data,
    execution,
  };
}

describe("pipeline node script editor", () => {
  it("loads script contents and blocks saving until they arrive", async () => {
    vi.useFakeTimers();
    const page = setup();

    expect(page.save().disabled).toBe(true);
    await page.load();

    expect(page.editor().value).toBe(SOURCE);
    expect(page.node.script).toBe(REFERENCE);
    expect(page.save().disabled).toBe(false);
    page.controller.verify();
  });

  it("shows the node's execution mode in the toggle", async () => {
    vi.useFakeTimers();
    const page = setup();

    await page.load();

    expect(segmentLabels(page.execution())).toEqual([
      "Rapid",
      "Regular",
      "Deferred",
      "Protracted",
    ]);
    expect(activeSegment(page.execution())).toBe("Regular");
    page.controller.verify();
  });

  it("marks the picked execution mode with the active pill", async () => {
    vi.useFakeTimers();
    const page = setup();
    document.body.appendChild(page.fixture.nativeElement);
    await page.load();
    // the pill's box in the page: its left/top are relative to the padding
    // box of tui-segmented, its containing block
    const pill = () => {
      const segmented = page.execution();
      const style = getComputedStyle(segmented, "::before");
      const box = segmented.getBoundingClientRect();
      return {
        left: Math.round(
          box.left + segmented.clientLeft + parseFloat(style.left),
        ),
        top: Math.round(box.top + segmented.clientTop + parseFloat(style.top)),
        width: Math.round(parseFloat(style.width)),
        height: Math.round(parseFloat(style.height)),
      };
    };
    const activeItem = () => {
      const box = page
        .execution()
        .querySelector(".tui-segmented_active")
        .getBoundingClientRect();
      return {
        left: Math.round(box.left),
        top: Math.round(box.top),
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
    };

    // the pill slides to the new item: measure where it ends up
    (page.execution() as HTMLElement).style.setProperty("--tui-duration", "0s");

    pickSegment(page.execution(), "Protracted");
    page.fixture.detectChanges();

    expect(page.fixture.componentInstance.form.controls.execution.value).toBe(
      NodeExecution.protracted,
    );
    expect(activeSegment(page.execution())).toBe("Protracted");
    // the pill covers the active item: tuiHint must not override the
    // item's anchor-name, or the pill collapses in a corner (#831)
    expect(pill()).toEqual(activeItem());
    page.controller.verify();
  });

  it("colours each execution mode like the canvas node's edge", async () => {
    vi.useFakeTimers();
    const page = setup();
    document.body.appendChild(page.fixture.nativeElement);
    await page.load();
    // component tests load no global theme: give each token its own colour
    const tokens = {
      "--exec-rapid": "rgb(1, 1, 1)",
      "--exec-regular": "rgb(2, 2, 2)",
      "--exec-deferred": "rgb(3, 3, 3)",
      "--exec-protracted": "rgb(4, 4, 4)",
    };
    for (const [token, colour] of Object.entries(tokens)) {
      page
        .execution()
        .setAttribute(
          "style",
          `${page.execution().getAttribute("style") ?? ""};${token}:${colour}`,
        );
    }

    const dots = Array.from(
      page.execution().querySelectorAll<HTMLElement>(".exec-dot"),
    ).map((dot) => getComputedStyle(dot).backgroundColor);

    expect(dots).toEqual(Object.values(tokens));
    page.controller.verify();
  });

  it("explains each execution mode in a hint", async () => {
    vi.useFakeTimers();
    const page = setup();
    const root = popupRoot();
    await page.load();
    const hintOf = async (label: string) => {
      const item = Array.from(page.execution().children)
        .find((child) => child.textContent.trim() === label)
        .querySelector("input");
      hover(item);
      await vi.advanceTimersByTimeAsync(1000);
      page.fixture.detectChanges();
      root.detectChanges();
      const text = document.querySelector("tui-hint")?.textContent.trim();
      unhover(item);
      await vi.advanceTimersByTimeAsync(1000);
      page.fixture.detectChanges();
      root.detectChanges();
      return text;
    };

    const hints = {
      rapid: await hintOf("Rapid"),
      regular: await hintOf("Regular"),
      deferred: await hintOf("Deferred"),
      protracted: await hintOf("Protracted"),
    };

    expect(hints.rapid).toContain("within 3 s");
    expect(hints.regular).toContain("The default for most nodes");
    expect(hints.regular).toContain("within 20 s");
    expect(hints.deferred).toContain("within 60 s");
    expect(hints.protracted).toContain("within 5 min");
    page.controller.verify();
  });

  it("shows a mode's hint when its radio gets keyboard focus", async () => {
    vi.useFakeTimers();
    const page = setup();
    const root = popupRoot();
    // popupRoot() detaches the component, and a detached radio can't take focus.
    document.body.appendChild(page.fixture.nativeElement);
    await page.load();
    const radio = page
      .execution()
      .querySelector<HTMLInputElement>("#execution-deferred");
    // Taiga shows focus hints only while the page has focus, which a
    // headless test browser running in the background doesn't.
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    radio.focus();
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Tab" }));
    await vi.advanceTimersByTimeAsync(1500);
    page.fixture.detectChanges();
    root.detectChanges();

    expect(document.querySelector("tui-hint")?.textContent).toContain(
      "within 60 s",
    );
    radio.blur();
    page.controller.verify();
  });

  it("keeps the original reference when saving only an execution change", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.load();
    pickSegment(page.execution(), "Rapid");
    page.fixture.detectChanges();

    page.save().click();
    const request = page.controller.expectOne("/api/nodes/prepare-script");
    request.flush({ script: REFERENCE });
    await page.settle();

    expect(request.request.body.node.script).toBe(REFERENCE);
    expect(request.request.body.base).toBeUndefined();
    expect(page.node.script).toBe(REFERENCE);
    expect(page.node.execution).toBe(NodeExecution.rapid);
    expect(page.editor().value).toBe(SOURCE);
    page.controller.verify();
  });

  it("saves edited source with the original module as its import base", async () => {
    vi.useFakeTimers();
    const page = setup();
    await page.load();
    const edited = SOURCE.replace("next({})", 'next({ text: "edited" })');
    typeInto(page.editor(), edited);

    page.save().click();
    const request = page.controller.expectOne("/api/nodes/prepare-script");
    request.flush({ script: "normalized source" });
    await page.settle();

    expect(request.request.body.node.script).toBe(edited);
    expect(request.request.body.base).toBe(REFERENCE);
    expect(page.node.script).toBe("normalized source");
    expect(page.editor().value).toBe("normalized source");
    page.controller.verify();
  });

  it("keeps Save disabled when source loading fails", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 404");
    const page = setup();
    const root = popupRoot();

    page.controller
      .expectOne("/api/nodes/script-source")
      .flush("Missing script", { status: 404, statusText: "Not Found" });
    await page.settle();
    root.detectChanges();

    expect(page.save().disabled).toBe(true);
    expect(page.node.script).toBe(REFERENCE);
    expect(openDialog().textContent).toContain("Missing script");
    page.controller.verify();
  });

  it("shows existing inline scripts without fetching them", async () => {
    vi.useFakeTimers();
    const page = setup(SOURCE);

    expect(page.editor().value).toBe(SOURCE);
    expect(page.save().disabled).toBe(false);
    page.controller.verify();
  });

  it("saves a Script Node's script for a regular user as typed", async () => {
    vi.useFakeTimers();
    const page = setup(SOURCE, { role: "owner", source: "script" });
    const edited = SOURCE.replace("next({})", 'next({ text: "edited" })');
    typeInto(page.editor(), edited);
    page.fixture.componentInstance.form.controls.execution.setValue(
      NodeExecution.rapid,
    );

    page.save().click();
    await page.settle();

    expect(page.node.script).toBe(edited);
    expect(page.node.execution).toBe(NodeExecution.rapid);
    page.controller.verify();
  });

  it("opens the script examples from the editor", async () => {
    vi.useFakeTimers();
    const page = setup(SOURCE);
    // the dialog renders into the portal host of the app's tui-root
    const root = TestBed.createComponent(TuiRoot);
    bindRouteData(root, TestBed.inject(ActivatedRoute).data);
    root.detectChanges();
    const element = page.fixture.nativeElement as HTMLElement;
    const examples = Array.from(element.querySelectorAll("button")).find(
      (b) => b.textContent.trim() === "Examples",
    );

    examples.click();
    page.fixture.detectChanges();
    root.detectChanges();
    const dialog = document.querySelector("tui-dialog");

    expect(dialog.textContent).toContain("Script examples");
    expect(
      dialog.querySelector("app-node-script-help pre").textContent,
    ).toContain("export async function run");
    page.controller.verify();
  });
});
