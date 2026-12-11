import {
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { WidthChange } from "src/directives/resize-edge.directive";
import { PipelineOutput } from "src/models/pipeline";
import { ProjectManager } from "src/services/project.manager";
import { ResizeEdgeDirective } from "../../directives/resize-edge.directive";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { OUTPUT_MIN_WIDTH } from "src/utils/node-layout";

@Component({
  selector: "app-pipeline-output",
  host: {
    "[style.width.px]": "width()",
    "[class.sized]": "!!width()",
  },
  templateUrl: "./pipeline-output.component.html",
  styleUrls: ["./pipeline-output.component.scss"],
  imports: [ResizeEdgeDirective, I18nPipe],
})
export class PipelineOutputComponent {
  private readonly projectManager = inject(ProjectManager);

  readonly id = input.required<string>();

  protected readonly model = input.required<PipelineOutput>({
    alias: "output",
  });

  /**
   * The Pipeline output, reread after each edit of the project: the canvas
   * changes it (title, arrange) in place.
   */
  readonly output = computed(
    () => {
      this.projectManager.edits();
      return this.model();
    },
    { equal: () => false },
  );

  /** Shows the grip that resizes the output (#525, #855). */
  readonly resizable = input(false);

  /**
   * Widths while the grip is dragged: `done` on release, when the
   * canvas saves; `null` goes back to the size of the title.
   */
  readonly widthChange = output<{
    width: number | null;
    done: boolean;
  }>();

  /** The narrowest width the grip reaches (#870). */
  readonly minWidth = OUTPUT_MIN_WIDTH;

  /** The width shown beside the grip while it is dragged. */
  readonly resizing = signal<number | null>(null);

  /** The width being dragged, else the stored one. */
  readonly width = computed<number | null>(
    () => this.resizing() ?? this.output().arrange?.w ?? null,
  );

  onResize({ width, done }: WidthChange) {
    this.resizing.set(done ? null : width);
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: null, done: true });
  }
}
