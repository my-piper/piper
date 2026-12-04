import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  forwardRef,
  Inject,
  Input,
  OnChanges,
  OnInit,
  SimpleChanges,
  ViewChild,
  input,
} from "@angular/core";
import {
  ControlValueAccessor,
  FormBuilder,
  FormControl,
  FormGroup,
  NG_VALUE_ACCESSOR,
} from "@angular/forms";
import { plainToInstance } from "class-transformer";
import { delay, finalize, map } from "rxjs";
import { Artefact } from "src/models/artefacts";
import { HttpService } from "src/services/http.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { getLabel } from "src/utils/i18n";
import { Choice, ChoiceGroup, choiceGroups } from "src/utils/input-choices";
import { TuiNumberFormatSettings } from "@taiga-ui/core";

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
    "[class.compact]": "compact",
    "[class.empty]": "empty",
    "[class.fit]": "fitChoices()",
    "[class.disabled]": "disabled",
  },
  templateUrl: "./edit-input.component.html",
  styleUrls: ["./edit-input.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => EditInputComponent),
      multi: true,
    },
  ],
  standalone: false,
})
export class EditInputComponent
  implements OnInit, OnChanges, ControlValueAccessor
{
  i18n = {
    generated: $localize`:@@label.generated:Generated`,
    assets: $localize`:@@label.assets:Assets`,
    selectImage: $localize`:@@label.select_image:Select image`,
    expand: $localize`:@@action.expand:Expand`,
    apply: $localize`:@@action.apply:Apply`,
    cancel: $localize`:@@action.cancel:Cancel`,
  };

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
  jsonError: string | null = null;
  /** The height the inline JSON editor's content asks for, within bounds. */
  fitHeight = JSON_MIN_HEIGHT;

  /**
   * A fixed height for the inline editor, set on the canvas: a JSON editor
   * (#629), a multiline text or a string[] choice list (#669) keeps that
   * height and scrolls. Absent: it grows with its content.
   */
  readonly height = input<number | null>();

  get jsonHeight(): number {
    return this.height() || this.fitHeight;
  }
  /** Whether the large JSON editor is open; it edits a copy, the draft. */
  expanded = false;
  draftControl = new FormControl<string>("");
  draftError: string | null = null;

  error!: Error;
  progress: { uploading: boolean } = { uploading: false };
  /** Tab of the asset picker: generated artefacts or uploaded assets. */
  assetTab = 0;
  /** Whether the asset picker dialog is open. */
  pickerOpen = false;

  state = { dragging: false };

  /** The input's title, used as the accessible name of its control. */
  readonly label = input<string>();

  readonly type = input.required<string>();

  @Input()
  get compact() {
    if (this.type() === "image[]") {
      const value = this.valueControl.value as string[];
      return value.length > COMPACT_LENGTH;
    }
    return false;
  }

  @Input()
  get empty() {
    if (this.type() === "image[]") {
      const value = this.valueControl.value as string[];
      return value.length <= 0;
    }
    return false;
  }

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
   * inputs, whose values are strings.
   */
  choices: ChoiceGroup[] = [];
  /** Option values of each group, in the order of `choices`. */
  groupValues: string[][] = [];
  /**
   * One control per group of a string[] input. Each holds every selected
   * value: a filter toggles only its own items and keeps the rest, while
   * filters sharing one control would miss each other's changes.
   */
  groupControls: FormControl<string[]>[] = [];
  /** Option values for a native select: flat, or one list per group. */
  selectItems: string[] | string[][] = [];
  selectLabels: string[] = [];
  /** The options a freeform input suggests, ungrouped. */
  suggestions: Choice[] = [];
  private choiceLabels = new Map<string, string>();

  /** Shows an option value by its label. */
  readonly labelOf = (value: string) => this.choiceLabels.get(value) ?? value;
  /**
   * The suggestions whose value or label contains the typed text, ignoring
   * case, as the native datalist matched them; all of them while it's empty.
   */
  suggestionsFor(text: unknown): Choice[] {
    const query = String(text ?? "").toLowerCase();
    return this.suggestions.filter(
      ({ value, label }) =>
        value.toLowerCase().includes(query) ||
        label.toLowerCase().includes(query),
    );
  }

  readonly choiceContent = ({ $implicit }: { $implicit: string }) =>
    this.labelOf($implicit);

  readonly freeform = input<boolean>();

  readonly multiline = input<boolean>();

  readonly default = input<Primitive>();

  readonly placeholder = input<string>();

  readonly min = input<number>();

  readonly max = input<number>();

  readonly step = input<number>();

  get numberFormat() {
    return this.type() === "integer" ? INTEGER_FORMAT : FLOAT_FORMAT;
  }

  /** A step makes a slider; a missing end falls back to a native range's. */
  get slider() {
    return !!this.step();
  }

  get sliderMin() {
    return this.min() ?? RANGE_MIN;
  }

  get sliderMax() {
    return this.max() ?? RANGE_MAX;
  }

  readonly minSafe = Number.MIN_SAFE_INTEGER;
  readonly maxSafe = Number.MAX_SAFE_INTEGER;

  readonly inputs = input<FormGroup>();

  @Input()
  disabled: boolean = false;

  @ViewChild("inputRef")
  set inputRef(inputRef: ElementRef<HTMLElement>) {
    if (inputRef) {
      setTimeout(() => inputRef.nativeElement.focus(), 1);
    }
  }

  valueControl = this.fb.control<boolean | number | string | string[] | null>(
    null,
  );
  form = this.fb.group({
    value: this.valueControl,
  });

  constructor(
    @Inject(CURRENT_LANGUAGE) private language: Languages,
    private fb: FormBuilder,
    private http: HttpService,
    public cd: ChangeDetectorRef,
  ) {}

  ngOnChanges(changes: SimpleChanges) {
    if (changes["enum"]) {
      this.choices = choiceGroups(this.enum() as string[], (label) =>
        getLabel(label, this.language),
      );
      this.choiceLabels = new Map(
        this.choices.flatMap(({ choices }) =>
          choices.map(({ value, label }) => [value, label]),
        ),
      );
      const values = this.choices.map(({ choices }) =>
        choices.map(({ value }) => value),
      );
      this.groupValues = values;
      this.groupControls = values.map(() => {
        const control = this.fb.nonNullable.control<string[]>([]);
        control.valueChanges.subscribe((selected) =>
          this.valueControl.setValue(selected),
        );
        return control;
      });
      this.syncGroups();
      const grouped = this.choices.some(({ name }) => !!name);
      this.selectItems = grouped ? values : values.flat();
      this.suggestions = this.choices.flatMap(({ choices }) => choices);
      this.selectLabels = grouped
        ? this.choices.map(({ name }) => name ?? "")
        : [];
    }
  }

  /** Shows the selected values in every group's filter. */
  private syncGroups() {
    const value = this.valueControl.value;
    const selected = Array.isArray(value) ? value : [];
    for (const control of this.groupControls) {
      control.setValue(selected, { emitEvent: false });
    }
  }

  ngOnInit() {
    this.jsonControl.valueChanges.subscribe((text) => {
      this.jsonError = jsonError(text);
      if (!this.jsonError) {
        this.onChange(text?.trim() ? text : null);
      }
      this.cd.markForCheck();
    });
    this.draftControl.valueChanges.subscribe((text) => {
      this.draftError = jsonError(text);
      this.cd.markForCheck();
    });
    this.valueControl.valueChanges.subscribe((value) => {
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
      this.cd.detectChanges();
    });
  }

  writeValue(value: Primitive): void {
    const type = this.type();
    if (type === "json") {
      const text = value == null ? "" : String(value);
      this.jsonControl.setValue(text, { emitEvent: false });
      this.jsonError = jsonError(text);
      this.cd.markForCheck();
      return;
    }
    this.valueControl.setValue(
      (() => {
        switch (type) {
          case "boolean":
            return !!value;
          case "string[]":
          case "image[]":
            return value ? (value as string).split("|") : [];
          default:
            return value;
        }
      })(),
      { emitEvent: false },
    );
    this.syncGroups();
    this.cd.detectChanges();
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
    this.disabled = disabled;
  }

  /** Grows the inline JSON editor with its content, within the bounds. */
  fitJson(editor: SizedEditor) {
    const fit = () => {
      const height = Math.min(
        JSON_MAX_HEIGHT,
        Math.max(JSON_MIN_HEIGHT, editor.getContentHeight()),
      );
      if (height !== this.fitHeight) {
        this.fitHeight = height;
        this.cd.markForCheck();
      }
    };
    editor.onDidContentSizeChange(fit);
    fit();
  }

  /** Opens the large JSON editor on a copy of the current text. */
  expand() {
    this.draftControl.setValue(this.jsonControl.value ?? "");
    this.expanded = true;
    this.cd.markForCheck();
  }

  /** Takes the draft over; the dialog allows it only while it parses. */
  applyExpand() {
    if (this.draftError) {
      return;
    }
    this.jsonControl.setValue(this.draftControl.value);
    this.expanded = false;
    this.cd.markForCheck();
  }

  /** Closes the large JSON editor and drops the draft. */
  cancelExpand() {
    this.expanded = false;
    this.cd.markForCheck();
  }

  /** Opens the asset picker on its first tab, as each opening did before. */
  openPicker() {
    this.assetTab = 0;
    this.pickerOpen = true;
  }

  putUrl(url: string) {
    this.setValue(url);
    this.pickerOpen = false;
    this.cd.markForCheck();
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

    this.cd.detectChanges();
  }

  removeItem(index: number) {
    const items = this.valueControl.value as string[];
    items.splice(index, 1);
    this.valueControl.setValue([...items]);
    this.cd.detectChanges();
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
    this.progress.uploading = true;
    this.cd.detectChanges();

    const formData = new FormData();
    formData.append("file", file);

    this.http
      .post("artefacts", formData)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.uploading = false;
          this.cd.detectChanges();
        }),
        map((json) => plainToInstance(Artefact, json as object)),
      )
      .subscribe({
        next: ({ url }) => {
          this.setValue(url);
          this.pickerOpen = false;
          this.cd.markForCheck();
        },
        error: (err) => (this.error = err),
      });
  }

  tryDragOver(event: DragEvent) {
    event.preventDefault();
    this.state.dragging = true;
    this.cd.detectChanges();
  }

  leaveDragZone(event: DragEvent) {
    event.preventDefault();
    this.state.dragging = false;
    this.cd.detectChanges();
  }

  dropped(event: DragEvent) {
    event.preventDefault();
    this.state.dragging = false;
    this.cd.detectChanges();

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
