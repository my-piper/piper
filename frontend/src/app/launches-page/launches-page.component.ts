import { routeObject } from "src/app/utils/route";
import { Component, input, computed } from "@angular/core";
import { RouterLink } from "@angular/router";
import { LaunchesFilter } from "src/models/launch";
import { Project } from "src/models/project";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { LaunchesComponent } from "../launches/launches.component";

@Component({
  selector: "app-launches-page",
  templateUrl: "./launches-page.component.html",
  styleUrls: ["./launches-page.component.scss"],
  imports: [RoutedDialogComponent, RouterLink, LaunchesComponent],
})
export class LaunchesPageComponent {
  readonly filter = input.required<LaunchesFilter>();

  /** The Project the launches belong to, resolved by a parent route. */
  readonly project = input<Project | undefined, unknown>(undefined, {
    transform: routeObject<Project>,
  });

  /** From a Deploy's calls back to the Project's launches. */
  readonly allLaunches = computed(() => [
    "/projects",
    this.project()?._id,
    "launches",
  ]);
}
