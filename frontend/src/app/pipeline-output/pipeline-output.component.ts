import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  HostBinding,
  Output,
  input,
} from "@angular/core";
import { WidthChange } from "src/directives/resize-edge.directive";
import { PipelineOutput } from "src/models/pipeline";

@Component({
  selector: "app-pipeline-output",
  templateUrl: "./pipeline-output.component.html",
  styleUrls: ["./pipeline-output.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class PipelineOutputComponent {
  readonly id = input.required<string>();

  readonly output = input.required<PipelineOutput>();

  /** Shows the right edge that resizes the output (#525). */
  readonly resizable = input(false);

  /**
   * Widths while the right edge is dragged: `done` on release, when the
   * canvas saves; `null` goes back to the size of the title.
   */
  @Output()
  widthChange = new EventEmitter<{ width: number | null; done: boolean }>();

  /** The width shown beside the edge while it is dragged. */
  resizing: number | null = null;

  @HostBinding("style.width.px")
  get width(): number | null {
    return this.output().arrange?.w ?? null;
  }

  @HostBinding("class.sized")
  get sized() {
    return !!this.output().arrange?.w;
  }

  onResize({ width, done }: WidthChange) {
    this.resizing = done ? null : width;
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: null, done: true });
  }
}
