import { Component, input } from "@angular/core";
import { Project } from "src/models/project";
import { AssetsComponent } from "../assets/assets.component";

@Component({
  selector: "app-project-assets",
  templateUrl: "./project-assets.component.html",
  styleUrls: ["./project-assets.component.scss"],
  imports: [AssetsComponent],
})
export class ProjectAssetsComponent {
  readonly project = input.required<Project>();
}
