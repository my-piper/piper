import { Component, ChangeDetectionStrategy, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { map } from "rxjs";
import { Project } from "src/models/project";
import { TuiChip } from "@taiga-ui/kit";
import { TagColorDirective } from "../../directives/tag-color.directive";
import { AsyncPipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MarkdownPipe } from "src/pipes/markdown";

@Component({
  selector: "pipeline-readme",
  templateUrl: "./pipeline-readme.component.html",
  styleUrls: ["./pipeline-readme.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TuiChip,
    RouterLink,
    TagColorDirective,
    AsyncPipe,
    I18nPipe,
    MarkdownPipe,
  ],
})
export class PipelineReadmeComponent {
  readonly project = toSignal(
    inject(ActivatedRoute).data.pipe(map(({ project }) => project as Project)),
  );
}
