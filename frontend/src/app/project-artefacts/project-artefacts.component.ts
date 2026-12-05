import { Component, input } from "@angular/core";
import { Project } from "src/models/project";
import { ArtefactsComponent } from "../artefacts/artefacts.component";

@Component({
  selector: "app-project-artefacts",
  templateUrl: "./project-artefacts.component.html",
  styleUrls: ["./project-artefacts.component.scss"],
  imports: [ArtefactsComponent],
})
export class ProjectArtefactsComponent {
  readonly project = input.required<Project>();
}
