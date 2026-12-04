import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  signal,
} from "@angular/core";
import { WidthChange } from "src/directives/resize-edge.directive";
import { PipelineOutput } from "src/models/pipeline";

@Component({
  selector: "app-pipeline-output",
  host: {
    "[style.width.px]": "width",
    "[class.sized]": "sized",
  },
  templateUrl: "./pipeline-output.component.html",
  styleUrls: ["./pipeline-output.component.scss"],
  // Stays Eager with the canvas that renders it (#687): the canvas changes
  // the Pipeline output (title, arrange) in place, which an OnPush view
  // would not see.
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
  readonly widthChange = output<{
    width: number | null;
    done: boolean;
  }>();

  /** The width shown beside the edge while it is dragged. */
  readonly resizing = signal<number | null>(null);

  get width(): number | null {
    return this.output().arrange?.w ?? null;
  }

  get sized() {
    return !!this.output().arrange?.w;
  }

  onResize({ width, done }: WidthChange) {
    this.resizing.set(done ? null : width);
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: null, done: true });
  }
}
