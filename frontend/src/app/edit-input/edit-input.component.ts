import {
  Component,
  DestroyRef,
  ElementRef,
  forwardRef,
  OnInit,
  computed,
  effect,
  untracked,
  inject,
  input,
  model,
  signal,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  ControlValueAccessor,
  FormBuilder,
  FormControl,
  FormGroup,
  NG_VALUE_ACCESSOR,
  ReactiveFormsModule,
} from "@angular/forms";
import { delay, finalize, map } from "rxjs";
import { Artefact } from "src/models/artefacts";
import { HttpService } from "src/services/http.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import { Choice, ChoiceGroup, choiceGroups } from "src/utils/input-choices";
import {
  TuiNumberFormatSettings,
  TuiDialog,
  TuiButton,
  TuiIcon,
  TuiNumberFormat,
  TuiDropdown,
  TuiInput,
  TuiDataList,
} from "@taiga-ui/core";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import {
  TuiSwitch,
  TuiButtonLoading,
  TuiFilter,
  TuiChevron,
  TuiTextarea,
  TuiTabs,
  TuiSelect,
  TuiInputNumber,
  TuiInputSlider,
} from "@taiga-ui/kit";
import { ArtefactsComponent } from "../artefacts/artefacts.component";
import { AssetsComponent } from "../assets/assets.component";
import { NgTemplateOutlet } from "@angular/common";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { ImageFallbackDirective } from "../../directives/image-fall-back.directive";
import { ImageSizeDirective } from "../../directives/image-size";
import { MaskitoDirective } from "@maskito/angular";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { toInstance } from "src/utils/models";

const COMPACT_LENGTH = 3;

// The ends of a native <input type="range"> without min or max.
const RANGE_MIN = 0;
const RANGE_MAX = 100;

// Bounds of the inline JSON editor, which grows with its content (#526).
const JSON_MIN_HEIGHT = 80;
const JSON_MAX_HEIGHT = 300;

/**
 * The reason a JSON text doesn't parse, or null when it does. Empty text is
 * valid: it unsets the value.
 */
export function jsonError(text: string | null): string | null {
  if (!text?.trim()) {
    return null;
  }
  try {
    JSON.parse(text);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** The smallest shape of a Monaco editor that `fitJson` needs. */
interface SizedEditor {
  getContentHeight(): number;
  onDidContentSizeChange(listener: () => void): unknown;
}

const INTEGER_FORMAT: Partial<TuiNumberFormatSettings> = { precision: 0 };
// Show only the decimals a value has: 0.5, not 0.50.
const FLOAT_FORMAT: Partial<TuiNumberFormatSettings> = {
  decimalMode: "not-zero",
};

@Component({
  selector: "app-edit-input",
  host: {
    "[attr.data-type]": "type()",
    "[class.compact]": "compact()",
    "[class.empty]": "empty()",
    "[class.fit]": "fitChoices()",
    "[class.disabled]": "disabled()",
  },
  templateUrl: "./edit-input.component.html",
  styleUrls: ["./edit-input.component.scss"],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => EditInputComponent),
      multi: true,
    },
  ],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    ArtefactsComponent,
    AssetsComponent,
    NgTemplateOutlet,
    TuiDialog,
    MonacoEditorModule,
    TuiButton,
    TuiSwitch,
    ImageFallbackDirective,
    ImageSizeDirective,
    TuiIcon,
    TuiButtonLoading,
    TuiFilter,
    TuiChevron,
    TuiNumberFormat,
    MaskitoDirective,
    ImageProxyPipe,
    TuiDropdown,
    TuiInput,
    TuiTextarea,
    TuiTabs,
    TuiDataList,
    TuiSelect,
    TuiInputNumber,
    TuiInputSlider,
  ],
})
export class EditInputComponent implements OnInit, ControlValueAccessor {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);

  private readonly destroyRef = inject(DestroyRef);

  readonly jsonOptions = {
    language: "json",
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
  };
  /**
   * The text of a json input. It is kept apart from the value: text that
   * doesn't parse stays in the editor but never reaches the form.
   */
  jsonControl = new FormControl<string>("");
  /** Why the JSON text doesn't parse; null while it does. */
  readonly jsonError = signal<string | null>(null);
  /** The height the inline JSON editor's content asks for, within bounds. */
  private readonly fitHeight = signal(JSON_MIN_HEIGHT);

  /**
   * A fixed height for the inline editor, set on the canvas: a JSON editor
   * (#629), a multiline text or a string[] choice list (#669) keeps that
   * height and scrolls. Absent: it grows with its content.
   */
  readonly height = input<number | null>();

  readonly jsonHeight = computed(() => this.height() || this.fitHeight());
  /** Whether the large JSON editor is open; it edits a copy, the draft. */
  readonly expanded = signal(false);
  draftControl = new FormControl<string>("");
  readonly draftError = signal<string | null>(null);

  readonly error = signal<Error | null>(null);
  readonly uploading = signal(false);
  /** Tab of the asset picker: generated artefacts or uploaded assets. */
  readonly assetTab = signal(0);
  /** Whether the asset picker dialog is open. */
  readonly pickerOpen = signal(false);

  /** Whether a file or URL is dragged over the drop zone. */
  readonly dragging = signal(false);

  /** The input's title, used as the accessible name of its control. */
  readonly label = input<string>();

  readonly type = input.required<string>();

  readonly compact = computed(
    () =>
      this.type() === "image[]" &&
      (this.value() as string[]).length > COMPACT_LENGTH,
  );

  readonly empty = computed(
    () => this.type() === "image[]" && (this.value() as string[]).length <= 0,
  );

  readonly enum = input<Primitive[]>([]);

  /**
   * For the canvas input nodes: sizes a field with options to its longest
   * option label, up to its container's max width, instead of to its
   * container; ends a cut-off option with an ellipsis and shows it whole in a
   * tooltip; shows the clear button only on hover or focus.
   */
  readonly fitChoices = input(false);

  /**
   * Enum options, grouped. They are rendered only for string and string[]
   * inputs, but computed for every type, whose options may be numbers or
   * booleans.
   */
  readonly choices = computed<ChoiceGroup[]>(() =>
    choiceGroups((this.enum() ?? []).map(String)),
  );
  /** Option values of each group, in the order of `choices`. */
  readonly groupValues = computed(() =>
    this.choices().map(({ choices }) => choices.map(({ value }) => value)),
  );
  /**
   * One control per group of a string[] input. Each holds every selected
   * value: a filter toggles only its own items and keeps the rest, while
   * filters sharing one control would miss each other's changes. Rebuilt
   * with the options; each starts with the current selection.
   */
  readonly groupControls = computed<FormControl<string[]>[]>(() =>
    this.groupValues().map(() =>
      this.fb.nonNullable.control<string[]>(this.selected()),
    ),
  );
  private readonly grouped = computed(() =>
    this.choices().some(({ name }) => !!name),
  );
  /** Option values for a native select: flat, or one list per group. */
  readonly selectItems = computed<string[] | string[][]>(() =>
    this.grouped() ? this.groupValues() : this.groupValues().flat(),
  );
  readonly selectLabels = computed(() =>
    this.grouped() ? this.choices().map(({ name }) => name ?? "") : [],
  );
  /** The options a freeform input suggests, ungrouped. */
  readonly suggestions = computed<Choice[]>(() =>
    this.choices().flatMap(({ choices }) => choices),
  );
  private readonly choiceLabels = computed(
    () => new Map(this.suggestions().map(({ value, label }) => [value, label])),
  );

  /** Shows an option value by its label. */
  readonly labelOf = (value: string) => this.choiceLabels().get(value) ?? value;
  /**
   * The suggestions whose value or label contains the typed text, ignoring
   * case, as the native datalist matched them; all of them while it's empty.
   */
  readonly suggestionsFor = computed(() => {
    const query = String(this.value() ?? "").toLowerCase();
    return this.suggestions().filter(
      ({ value, label }) =>
        value.toLowerCase().includes(query) ||
        label.toLowerCase().includes(query),
    );
  });

  readonly choiceContent = ({ $implicit }: { $implicit: string }) =>
    this.labelOf($implicit);

  readonly freeform = input<boolean>();

  readonly multiline = input<boolean>();

  readonly default = input<Primitive>();

  readonly placeholder = input<string>();

  readonly min = input<number>();

  readonly max = input<number>();

  readonly step = input<number>();

  readonly numberFormat = computed(() =>
    this.type() === "integer" ? INTEGER_FORMAT : FLOAT_FORMAT,
  );

  /** A step makes a slider; a missing end falls back to a native range's. */
  readonly slider = computed(() => !!this.step());

  readonly sliderMin = computed(() => this.min() ?? RANGE_MIN);

  readonly sliderMax = computed(() => this.max() ?? RANGE_MAX);

  readonly minSafe = Number.MIN_SAFE_INTEGER;
  readonly maxSafe = Number.MAX_SAFE_INTEGER;

  readonly inputs = input<FormGroup>();

  /**
   * A Project whose Assets take the files uploaded here, for values that are
   * kept, like a Test Case's inputs (ADR 0040): an uploaded artefact expires.
   * The picker then offers only Assets. Absent: uploads are artefacts.
   */
  readonly assetsProject = input<string | null>();
  /** The same Project for the picker's Assets, whose uploads it then takes. */
  readonly assetsOwner = computed(() => {
    const _id = this.assetsProject();
    return _id ? { _id } : undefined;
  });

  /** Set by the form through `setDisabledState`. */
  readonly disabled = model(false);

  /** The asset picker's text field, focused when the picker opens. */
  private readonly inputRef = viewChild<ElementRef<HTMLElement>>("inputRef");

  valueControl = this.fb.control<boolean | number | string | string[] | null>(
    null,
  );
  form = this.fb.group({
    value: this.valueControl,
  });
  /**
   * The value of `valueControl` for the view: the form writes it from
   * outside a template event, which an OnPush view only sees in a signal.
   */
  readonly value = signal<boolean | number | string | string[] | null>(null);

  constructor() {
    // focuses the text field once the picker has rendered it
    effect((onCleanup) => {
      const inputRef = this.inputRef();
      if (inputRef) {
        const timer = setTimeout(() => inputRef.nativeElement.focus(), 1);
        onCleanup(() => clearTimeout(timer));
      }
    });
    // a group's filter selects values in the form, until rebuilt
    effect((onCleanup) => {
      const subscriptions = this.groupControls().map((control) =>
        control.valueChanges.subscribe((selected) =>
          this.valueControl.setValue(selected),
        ),
      );
      onCleanup(() => subscriptions.forEach((s) => s.unsubscribe()));
    });
  }

  /** The selected values of a string[] input; the form is not a signal. */
  private selected(): string[] {
    const value = this.valueControl.value;
    return Array.isArray(value) ? value : [];
  }

  /** Shows the selected values in every group's filter. */
  private syncGroups() {
    const selected = this.selected();
    for (const control of untracked(this.groupControls)) {
      control.setValue(selected, { emitEvent: false });
    }
  }

  ngOnInit() {
    this.jsonControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((text) => {
        const error = jsonError(text);
        this.jsonError.set(error);
        if (!error) {
          this.onChange(text?.trim() ? text : null);
        }
      });
    this.draftControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((text) => this.draftError.set(jsonError(text)));
    this.valueControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => {
        this.value.set(value);
        this.syncGroups();
        this.onChange(
          (() => {
            switch (this.type()) {
              case "boolean":
                return !!value;
              case "string[]":
              case "image[]": {
                const values = (value as string[]) || [];
                if (values.length <= 0) {
                  return null;
                }
                return values.join("|");
              }
              default:
                return value;
            }
          })(),
        );
      });
  }

  writeValue(value: Primitive): void {
    const type = this.type();
    if (type === "json") {
      const text = value == null ? "" : String(value);
      this.jsonControl.setValue(text, { emitEvent: false });
      this.jsonError.set(jsonError(text));
      return;
    }
    const written = (() => {
      switch (type) {
        case "boolean":
          return !!value;
        case "string[]":
        case "image[]":
          return value ? (value as string).split("|") : [];
        default:
          return value;
      }
    })();
    this.valueControl.setValue(written, { emitEvent: false });
    this.value.set(written);
    this.syncGroups();
  }

  onChange: any = () => {};
  onTouch: any = () => {};

  registerOnChange(fn: any): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: any): void {
    this.onTouch = fn;
  }

  setDisabledState?(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  /** Grows the inline JSON editor with its content, within the bounds. */
  fitJson(editor: SizedEditor) {
    const fit = () => {
      const height = Math.min(
        JSON_MAX_HEIGHT,
        Math.max(JSON_MIN_HEIGHT, editor.getContentHeight()),
      );
      this.fitHeight.set(height);
    };
    editor.onDidContentSizeChange(fit);
    fit();
  }

  /** Opens the large JSON editor on a copy of the current text. */
  expand() {
    this.draftControl.setValue(this.jsonControl.value ?? "");
    this.expanded.set(true);
  }

  /** Takes the draft over; the dialog allows it only while it parses. */
  applyExpand() {
    if (this.draftError()) {
      return;
    }
    this.jsonControl.setValue(this.draftControl.value);
    this.expanded.set(false);
  }

  /** Closes the large JSON editor and drops the draft. */
  cancelExpand() {
    this.expanded.set(false);
  }

  /** Opens the asset picker on its first tab, as each opening did before. */
  openPicker() {
    this.assetTab.set(0);
    this.pickerOpen.set(true);
  }

  putUrl(url: string) {
    this.setValue(url);
    this.pickerOpen.set(false);
  }

  setValue(value: Primitive) {
    switch (this.type()) {
      case "string[]":
      case "image[]": {
        const items = this.valueControl.value as string[];
        this.valueControl.setValue([...items, value as string]);
        break;
      }
      default:
        this.valueControl.setValue(value);
    }
  }

  removeItem(index: number) {
    const items = this.valueControl.value as string[];
    this.valueControl.setValue(items.filter((_, i) => i !== index));
  }

  async pasteFromClipboard(event: ClipboardEvent) {
    let clipboardItems: Array<ClipboardItem | File> = [];

    if (typeof navigator?.clipboard?.read === "function") {
      try {
        clipboardItems = await navigator.clipboard.read();
      } catch (error) {
        console.error("Failed to read from clipboard", error);
        return;
      }
    } else if (event.clipboardData?.files) {
      clipboardItems = Array.from(event.clipboardData.files);
    }

    for (const item of clipboardItems) {
      if (item instanceof File && item.type.startsWith("image/")) {
        const blob = item;
        this.upload(blob);
      } else if (item instanceof ClipboardItem) {
        const imageTypes = item.types.filter((type) =>
          type.startsWith("image/"),
        );
        for (const imageType of imageTypes) {
          const blob = await item.getType(imageType);
          this.upload(blob);
        }
      }
    }
  }

  upload(file: Blob) {
    this.uploading.set(true);

    const formData = new FormData();
    const project = this.assetsProject();
    if (project) {
      formData.append("project", project);
    }
    if (project && !(file instanceof File)) {
      // an admin's Asset is stored under its file name, and every pasted
      // image is named "blob": a name of its own keeps the earlier ones
      const extension = file.type.split("/")[1] || "bin";
      formData.append("file", file, `pasted-${Date.now()}.${extension}`);
    } else {
      formData.append("file", file);
    }

    // an Asset and an Artefact both answer with their `url`
    this.http
      .post(project ? "assets" : "artefacts", formData)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.uploading.set(false)),
        map((json) => toInstance(json as object, Artefact)),
      )
      .subscribe({
        next: ({ url }) => {
          this.setValue(url);
          this.pickerOpen.set(false);
        },
        error: (err) => this.error.set(err),
      });
  }

  tryDragOver(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(true);
  }

  leaveDragZone(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
  }

  dropped(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);

    const data = event.dataTransfer.getData("text/uri");
    if (data) {
      this.setValue(data);
      return;
    }

    const file = event.dataTransfer.files[0];
    if (file?.type.startsWith("image/")) {
      this.upload(file);
    }
  }
}
