import {
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { LaunchRequest } from "src/models/launch-request";
import { PipelineInput } from "src/models/pipeline";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { Primitive } from "src/types/primitive";
import { UI } from "src/consts/ui";
import { SizeChange, WidthChange } from "src/directives/resize-edge.directive";
import { EditPipelineInputComponent } from "../edit-pipeline-input/edit-pipeline-input.component";
import { ResizeEdgeDirective } from "../../directives/resize-edge.directive";
import { I18nPipe } from "src/pipes/i18n.pipe";

/**
 * Whether a canvas input's editor can be given a height: a string with
 * choices is a one-line select even when it is multiline.
 */
export function takesHeight({
  type,
  multiline,
  enum: choices,
}: PipelineInput): boolean {
  const plainText = type === "string" && !!multiline && !choices?.length;
  return type === "json" || type === "string[]" || plainText;
}

@Component({
  selector: "app-pipeline-input",
  host: {
    "[attr.data-type]": "input().type",
    "[class.multiline]": "input().multiline",
    "[style.width.px]": "width()",
    "[class.sized]": "!!width()",
  },
  templateUrl: "./pipeline-input.component.html",
  styleUrls: ["./pipeline-input.component.scss"],
  imports: [EditPipelineInputComponent, ResizeEdgeDirective, I18nPipe],
})
export class PipelineInputComponent {
  private readonly projectManager = inject(ProjectManager);

  ui = UI;

  readonly id = input.required<string>();

  protected readonly model = input.required<PipelineInput>({ alias: "input" });

  /**
   * The Pipeline input, reread after each edit of the project: the canvas
   * and the input's editor change it (title, arrange) in place.
   */
  readonly input = computed(
    () => {
      this.projectManager.edits();
      return this.model();
    },
    { equal: () => false },
  );

  readonly value = input.required<Primitive>();

  readonly project = input.required<Project>();

  readonly launchRequest = input.required<LaunchRequest>();

  readonly output = output<void>();

  /** Shows the left edge that resizes the input (#525). */
  readonly resizable = input(false);

  /**
   * Widths while the left edge is dragged: `done` on release, when the
   * canvas saves; `null` goes back to the size of the content.
   */
  readonly widthChange = output<{
    width: number | null;
    done: boolean;
  }>();

  /**
   * Sizes while the bottom-right grip of an input is dragged (#629, #669,
   * #839): the box's width and, for an input that takes one, its editor's
   * height; `null`s go back to the size of the content. `grown` is how far
   * the box has grown since the press, for the canvas to keep its top-left
   * corner in place.
   */
  readonly sizeChange = output<{
    width: number | null;
    height: number | null;
    done: boolean;
    grown?: SizeChange["grown"];
  }>();

  /** The width shown beside the edge while it is dragged. */
  readonly resizing = signal<number | null>(null);

  /** The size shown beside the corner while it is dragged. */
  readonly sizing = signal<{ width: number; height: number | null } | null>(
    null,
  );

  /**
   * Only an editor that holds more than a line takes a height: JSON (#629),
   * multiline text and string[] choices (#669). Other inputs' grip sets
   * their width alone (#839).
   */
  readonly tall = computed(() => takesHeight(this.input()));

  /**
   * The editor height set on the canvas (#629), or being dragged; absent: it
   * fits the text.
   */
  readonly height = computed<number | null>(() => {
    const input = this.input();
    if (!takesHeight(input)) {
      return null;
    }
    return this.sizing()?.height ?? input.arrange?.h ?? null;
  });

  /** The width being dragged, else the stored one. */
  readonly width = computed<number | null>(
    () =>
      this.resizing() ??
      this.sizing()?.width ??
      this.input().arrange?.w ??
      null,
  );

  onResize({ width, done }: WidthChange) {
    this.resizing.set(done ? null : width);
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: null, done: true });
  }

  onSize({ width, height, done, grown }: SizeChange) {
    this.sizing.set(done ? null : { width, height });
    this.sizeChange.emit({ width, height, done, grown });
  }

  resetSize() {
    this.sizeChange.emit({ width: null, height: null, done: true });
  }

  pin() {
    this.output.emit();
  }
}
