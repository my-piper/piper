import {
  Component,
  ElementRef,
  EventEmitter,
  HostBinding,
  Output,
  ChangeDetectionStrategy,
  input,
} from "@angular/core";
import { LaunchRequest } from "src/models/launch-request";
import { PipelineInput } from "src/models/pipeline";
import { Project } from "src/models/project";
import { Primitive } from "src/types/primitive";
import { UI } from "src/consts/ui";
import { SizeChange, WidthChange } from "src/directives/resize-edge.directive";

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
  templateUrl: "./pipeline-input.component.html",
  styleUrls: ["./pipeline-input.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class PipelineInputComponent {
  ui = UI;

  readonly id = input.required<string>();

  readonly input = input.required<PipelineInput>();

  readonly value = input.required<Primitive>();

  readonly project = input.required<Project>();

  readonly launchRequest = input.required<LaunchRequest>();

  @HostBinding("attr.data-type")
  get type() {
    return this.input().type;
  }

  @HostBinding("class.multiline")
  get multiline() {
    return this.input().multiline;
  }

  @Output()
  output = new EventEmitter<string>();

  /** Shows the left edge that resizes the input (#525). */
  readonly resizable = input(false);

  /**
   * Widths while the left edge is dragged: `done` on release, when the
   * canvas saves; `null` goes back to the size of the content.
   */
  @Output()
  widthChange = new EventEmitter<{ width: number | null; done: boolean }>();

  /**
   * Sizes while the bottom-left corner of an input is dragged (#629, #669):
   * the box's width and its editor's height; `null`s go back to the size of
   * the content.
   */
  @Output()
  sizeChange = new EventEmitter<{
    width: number | null;
    height: number | null;
    done: boolean;
  }>();

  /** The width shown beside the edge while it is dragged. */
  resizing: number | null = null;

  /** The size shown beside the corner while it is dragged. */
  sizing: { width: number; height: number } | null = null;

  /**
   * Only an editor that holds more than a line takes a height: JSON (#629),
   * multiline text and string[] choices (#669).
   */
  get cornered() {
    return this.resizable() && takesHeight(this.input());
  }

  /** The editor height set on the canvas (#629); absent: it fits the text. */
  get height(): number | null {
    const input = this.input();
    return takesHeight(input) ? (input.arrange?.h ?? null) : null;
  }

  @HostBinding("style.width.px")
  get width(): number | null {
    return this.input().arrange?.w ?? null;
  }

  @HostBinding("class.sized")
  get sized() {
    return !!this.input().arrange?.w;
  }

  onResize({ width, done }: WidthChange) {
    this.resizing = done ? null : width;
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: null, done: true });
  }

  onSize({ width, height, done }: SizeChange) {
    this.sizing = done ? null : { width, height };
    this.sizeChange.emit({ width, height, done });
  }

  resetSize() {
    this.sizeChange.emit({ width: null, height: null, done: true });
  }

  constructor(private hostRef: ElementRef) {}

  pin() {
    this.output.emit();
  }
}
