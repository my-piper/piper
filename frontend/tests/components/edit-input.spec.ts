import { HttpTestingController } from "@angular/common/http/testing";
import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { TuiRoot } from "@taiga-ui/core";
import { EditInputComponent } from "src/app/edit-input/edit-input.component";
import { configureAppTestingModule } from "../helpers/editor";
import { typeInto } from "../helpers/editor-stubs";

/** An enum option is `value|label`; a bare value is its own label. */
const COLORS = ["red|Red", "green|Green", "blue", "#000080|Navy"];

/**
 * A freeform string input with an enum, as the playground and node inputs
 * render it. `<tui-root>` hosts the dropdown Taiga opens for the suggestions.
 */
@Component({
  selector: "app-edit-input-host",
  imports: [TuiRoot, EditInputComponent, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <tui-root>
      <app-edit-input
        type="string"
        label="Color"
        [freeform]="true"
        [enum]="colors"
        [formControl]="control"
      ></app-edit-input>
    </tui-root>
  `,
})
class EditInputHostComponent {
  colors = COLORS;
  control = new FormControl<string>(null);
}

function setup() {
  configureAppTestingModule();
  const fixture = TestBed.createComponent(EditInputHostComponent);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const input = element.querySelector<HTMLInputElement>("app-edit-input input");

  return {
    fixture,
    control: fixture.componentInstance.control,
    input,
    /** Opens the suggestions with ArrowDown, as a keyboard user would. */
    open: () => {
      input.focus();
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      fixture.detectChanges();
    },
    /** Leaves the field, which closes the suggestions. */
    close: () => {
      input.blur();
      fixture.detectChanges();
    },
    type: (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event("input"));
      fixture.detectChanges();
    },
  };
}

/** The suggestions of the open dropdown, which Taiga renders in its portal. */
function suggestions(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      "tui-dropdown:not(.tui-leave) [tuiOption]",
    ),
  );
}

function labels(): string[] {
  return suggestions().map((option) => option.textContent.trim());
}

describe("EditInputComponent suggestions", () => {
  it("suggests every option by its label", async () => {
    vi.useFakeTimers();
    const page = setup();

    page.open();

    expect(labels()).toEqual(["Red", "Green", "blue", "Navy"]);
    page.close();
    page.fixture.destroy();
  });

  it("narrows the suggestions to the typed text", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.open();

    page.type("gr");

    expect(labels()).toEqual(["Green"]);
    page.close();
    page.fixture.destroy();
  });

  it("finds an option by its value as well as its label", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.open();

    page.type("#0000");

    expect(labels()).toEqual(["Navy"]);
    page.close();
    page.fixture.destroy();
  });

  it("puts a picked suggestion's value into the field", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.open();

    suggestions()
      .find((option) => option.textContent.trim() === "Green")
      .click();
    page.fixture.detectChanges();

    expect(page.input.value).toBe("green");
    expect(page.control.value).toBe("green");
    expect(labels()).toEqual([]);
    page.fixture.destroy();
  });

  it("keeps free text that matches no option", async () => {
    vi.useFakeTimers();
    const page = setup();
    page.open();

    page.type("purple");

    expect(page.input.value).toBe("purple");
    expect(page.control.value).toBe("purple");
    expect(labels()).toEqual([]);
    page.fixture.destroy();
  });
});

/** An image input; its asset picker opens in a Taiga dialog. */
@Component({
  selector: "app-edit-image-input-host",
  imports: [TuiRoot, EditInputComponent, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <tui-root>
      <app-edit-input
        type="image"
        label="Picture"
        [formControl]="control"
      ></app-edit-input>
    </tui-root>
  `,
})
class EditImageInputHostComponent {
  control = new FormControl<string>(null);
}

describe("EditInputComponent asset picker", () => {
  function setupPicker() {
    configureAppTestingModule();
    const fixture = TestBed.createComponent(EditImageInputHostComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;

    return {
      fixture,
      element,
      openPicker: () => {
        element.querySelector<HTMLElement>("app-edit-input .container").click();
        fixture.detectChanges();
      },
      /** A tab of the picker, found by its label whatever renders the tab bar. */
      tab: (label: string) =>
        Array.from(
          element.querySelectorAll<HTMLElement>(
            "tui-dialog a, tui-dialog button",
          ),
        ).find((t) => t.textContent.trim() === label),
    };
  }

  it("shows an image the form writes after the first render", async () => {
    vi.useFakeTimers();
    const page = setupPicker();
    const before = page.element.querySelector("app-edit-input .container img");

    page.fixture.componentInstance.control.setValue("https://cdn.test/a.png");
    page.fixture.detectChanges();

    expect(before).toBeNull();
    expect(
      page.element.querySelector("app-edit-input .container img"),
    ).not.toBeNull();
    page.fixture.destroy();
  });

  it("focuses the picker's text field when it opens", async () => {
    vi.useFakeTimers();
    const page = setupPicker();

    page.openPicker();
    await vi.advanceTimersByTimeAsync(1);

    expect(document.activeElement).toBe(
      page.element.querySelector("tui-dialog textarea"),
    );
    TestBed.inject(HttpTestingController)
      .match(() => true)
      .forEach((r) => r.flush([]));
    page.fixture.destroy();
  });

  it("shows generated artefacts first and switches to the assets", async () => {
    vi.useFakeTimers();
    const page = setupPicker();
    page.openPicker();

    expect(page.tab("Generated")).toBeTruthy();
    expect(
      page.element.querySelector("tui-dialog app-artefacts"),
    ).not.toBeNull();
    expect(page.element.querySelector("tui-dialog app-assets")).toBeNull();

    page.tab("Assets").click();
    page.fixture.detectChanges();

    expect(page.element.querySelector("tui-dialog app-assets")).not.toBeNull();
    expect(page.element.querySelector("tui-dialog app-artefacts")).toBeNull();
    // the artefacts tab's request ended with its tab
    TestBed.inject(HttpTestingController)
      .match(() => true)
      .filter((r) => !r.cancelled)
      .forEach((r) => r.flush([]));
    page.fixture.destroy();
  });
});

/** A json input holding an object, as the canvas and playground render it. */
@Component({
  selector: "app-edit-json-input-host",
  imports: [TuiRoot, EditInputComponent, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <tui-root>
      <app-edit-input
        type="json"
        label="Payload"
        [formControl]="control"
      ></app-edit-input>
    </tui-root>
  `,
})
class EditJsonInputHostComponent {
  control = new FormControl<string>('{"a":1}');
}

describe("EditInputComponent json", () => {
  function setupJson() {
    configureAppTestingModule();
    const fixture = TestBed.createComponent(EditJsonInputHostComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;

    return {
      fixture,
      element,
      control: fixture.componentInstance.control,
      editor: () =>
        element.querySelector<HTMLTextAreaElement>(
          "app-edit-input > .json textarea.monaco-stub",
        ),
      dialogEditor: () =>
        element.querySelector<HTMLTextAreaElement>(
          "tui-dialog:not(.tui-leave) textarea.monaco-stub",
        ),
      error: () =>
        element.querySelector<HTMLElement>("app-edit-input > .json-error"),
      dialogError: () =>
        element.querySelector<HTMLElement>(
          "tui-dialog:not(.tui-leave) .json-error",
        ),
      button: (label: string) =>
        Array.from(element.querySelectorAll<HTMLButtonElement>("button")).find(
          (b) => b.textContent.trim() === label,
        ),
      type: (textarea: HTMLTextAreaElement, text: string) => {
        typeInto(textarea, text);
        fixture.detectChanges();
      },
    };
  }

  it("shows the stored JSON text", async () => {
    vi.useFakeTimers();
    const page = setupJson();

    const editor = page.editor();

    expect(editor.value).toBe('{"a":1}');
    expect(page.error()).toBeNull();
    page.fixture.destroy();
  });

  it("stores JSON text that parses", async () => {
    vi.useFakeTimers();
    const page = setupJson();

    page.type(page.editor(), '{"a":2}');

    expect(page.control.value).toBe('{"a":2}');
    expect(page.error()).toBeNull();
    page.fixture.destroy();
  });

  it("keeps the last valid value and shows why invalid text doesn't parse", async () => {
    vi.useFakeTimers();
    const page = setupJson();

    page.type(page.editor(), '{"a":');

    expect(page.control.value).toBe('{"a":1}');
    expect(page.error()).not.toBeNull();
    expect(page.error().textContent.trim()).not.toBe("");
    page.fixture.destroy();
  });

  it("unsets the value when the text is cleared", async () => {
    vi.useFakeTimers();
    const page = setupJson();

    page.type(page.editor(), "  ");

    expect(page.control.value).toBeNull();
    expect(page.error()).toBeNull();
    page.fixture.destroy();
  });

  it("applies a valid draft from the large editor", async () => {
    vi.useFakeTimers();
    const page = setupJson();
    page.button("Expand").click();
    page.fixture.detectChanges();
    expect(page.dialogEditor().value).toBe('{"a":1}');

    page.type(page.dialogEditor(), "[1, 2]");
    page.button("Apply").click();
    page.fixture.detectChanges();

    expect(page.control.value).toBe("[1, 2]");
    expect(page.editor().value).toBe("[1, 2]");
    expect(page.dialogEditor()).toBeNull();
    page.fixture.destroy();
  });

  it("blocks Apply while the draft doesn't parse", async () => {
    vi.useFakeTimers();
    const page = setupJson();
    page.button("Expand").click();
    page.fixture.detectChanges();

    page.type(page.dialogEditor(), "[1,");

    expect(page.button("Apply").disabled).toBe(true);
    expect(page.dialogError()).not.toBeNull();
    expect(page.control.value).toBe('{"a":1}');
    page.button("Cancel").click();
    page.fixture.detectChanges();
    page.fixture.destroy();
  });

  it("drops the draft on Cancel", async () => {
    vi.useFakeTimers();
    const page = setupJson();
    page.button("Expand").click();
    page.fixture.detectChanges();

    page.type(page.dialogEditor(), '{"b":2}');
    page.button("Cancel").click();
    page.fixture.detectChanges();

    expect(page.control.value).toBe('{"a":1}');
    expect(page.editor().value).toBe('{"a":1}');
    expect(page.dialogEditor()).toBeNull();
    page.fixture.destroy();
  });
});

/** A multi-choice string[] input whose options the host changes. */
@Component({
  selector: "app-edit-choices-host",
  imports: [TuiRoot, EditInputComponent, ReactiveFormsModule],
  template: `
    <tui-root>
      <app-edit-input
        type="string[]"
        label="Styles"
        [enum]="styles()"
        [formControl]="control"
      ></app-edit-input>
    </tui-root>
  `,
})
class EditChoicesHostComponent {
  styles = signal(["warm|Warm", "cold|Cold <Palette>"]);
  control = new FormControl<string>("warm");
}

describe("EditInputComponent multi-choice", () => {
  function setupChoices() {
    configureAppTestingModule();
    const fixture = TestBed.createComponent(EditChoicesHostComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const checkbox = (label: string) =>
      Array.from(element.querySelectorAll("label"))
        .find((l) => l.textContent.includes(label))
        .querySelector("input");

    return { fixture, element, checkbox };
  }

  it("keeps the selection when the options change, and the new filters store it", async () => {
    const { fixture, element, checkbox } = setupChoices();

    fixture.componentInstance.styles.set([
      "warm|Warm",
      "cold|Cold <Palette>",
      "hot|Hot <Palette>",
    ]);
    fixture.detectChanges();
    await fixture.whenStable();
    const keptWarm = checkbox("Warm").checked;
    checkbox("Hot").click();
    fixture.detectChanges();

    expect(keptWarm).toBe(true);
    expect(element.textContent).toContain("Palette");
    expect(fixture.componentInstance.control.value).toBe("warm|hot");
  });
});

/** An integer input whose options are numbers, as the schema allows. */
@Component({
  selector: "app-edit-number-options-host",
  imports: [TuiRoot, EditInputComponent, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <tui-root>
      <app-edit-input
        type="integer"
        label="FPS"
        [enum]="options"
        [formControl]="control"
      ></app-edit-input>
    </tui-root>
  `,
})
class EditNumberOptionsHostComponent {
  options = [16, 24];
  control = new FormControl<number>(16);
}

describe("EditInputComponent number options", () => {
  it("shows an integer input whose options are numbers", () => {
    configureAppTestingModule();
    const fixture = TestBed.createComponent(EditNumberOptionsHostComponent);

    fixture.detectChanges();

    const input = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLInputElement>("app-edit-input input");
    expect(input.value).toBe("16");
  });
});
