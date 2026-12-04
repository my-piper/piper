import { Component, ChangeDetectionStrategy, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { map } from "rxjs";
import { Project } from "src/models/project";

@Component({
  selector: "pipeline-readme",
  templateUrl: "./pipeline-readme.component.html",
  styleUrls: ["./pipeline-readme.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class PipelineReadmeComponent {
  readonly project = toSignal(
    inject(ActivatedRoute).data.pipe(map(({ project }) => project as Project)),
  );
}
