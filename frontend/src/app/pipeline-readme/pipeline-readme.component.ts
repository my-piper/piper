import { Component, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Project } from "src/models/project";
import { TuiChip } from "@taiga-ui/kit";
import { TagColorDirective } from "../../directives/tag-color.directive";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MarkdownPipe } from "src/pipes/markdown";

@Component({
  selector: "pipeline-readme",
  templateUrl: "./pipeline-readme.component.html",
  styleUrls: ["./pipeline-readme.component.scss"],
  imports: [TuiChip, RouterLink, TagColorDirective, I18nPipe, MarkdownPipe],
})
export class PipelineReadmeComponent {
  readonly project = input.required<Project>();
}
