import {
  Component,
  ElementRef,
  EventEmitter,
  HostBinding,
  Input,
  Output,
  ChangeDetectionStrategy,
} from "@angular/core";
import { LaunchRequest } from "src/models/launch-request";
import { PipelineInput } from "src/models/pipeline";
import { Project } from "src/models/project";
import { Primitive } from "src/types/primitive";
import { UI } from "src/consts/ui";
import { WidthChange } from "src/directives/resize-edge.directive";

@Component({
  selector: "app-pipeline-input",
  templateUrl: "./pipeline-input.component.html",
  styleUrls: ["./pipeline-input.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class PipelineInputComponent {
  ui = UI;

  @Input()
  id!: string;

  @Input()
  input!: PipelineInput;

  @Input()
  value!: Primitive;

  @Input()
  project!: Project;

  @Input()
  launchRequest!: LaunchRequest;

  @HostBinding("attr.data-type")
  get type() {
    return this.input.type;
  }

  @HostBinding("class.multiline")
  get multiline() {
    return this.input.multiline;
  }

  @Output()
  output = new EventEmitter<string>();

  /** Shows the left edge that resizes the input (#525). */
  @Input()
  resizable = false;

  /**
   * Widths while the left edge is dragged: `done` on release, when the
   * canvas saves; `null` goes back to the size of the content.
   */
  @Output()
  widthChange = new EventEmitter<{ width: number | null; done: boolean }>();

  /** The width shown beside the edge while it is dragged. */
  resizing: number | null = null;

  @HostBinding("style.width.px")
  get width(): number | null {
    return this.input.arrange?.w ?? null;
  }

  @HostBinding("class.sized")
  get sized() {
    return !!this.input.arrange?.w;
  }

  onResize({ width, done }: WidthChange) {
    this.resizing = done ? null : width;
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: null, done: true });
  }

  constructor(private hostRef: ElementRef) {}

  pin() {
    this.output.emit();
  }
}
