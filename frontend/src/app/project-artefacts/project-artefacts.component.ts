import { Component, ChangeDetectionStrategy, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { map } from "rxjs";
import { Project } from "src/models/project";
import { ArtefactsComponent } from "../artefacts/artefacts.component";

@Component({
  selector: "app-project-artefacts",
  templateUrl: "./project-artefacts.component.html",
  styleUrls: ["./project-artefacts.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ArtefactsComponent],
})
export class ProjectArtefactsComponent {
  readonly project = toSignal(
    inject(ActivatedRoute).data.pipe(map(({ project }) => project as Project)),
    { requireSync: true },
  );
}
