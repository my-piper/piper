import { Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { map } from "rxjs";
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
  private readonly route = inject(ActivatedRoute);

  readonly filter = toSignal(
    this.route.data.pipe(map(({ filter }) => filter as LaunchesFilter)),
    { requireSync: true },
  );

  /** From a Deploy's calls back to the Project's launches. */
  readonly allLaunches = [
    "/projects",
    (this.route.parent?.snapshot.data["project"] as Project | undefined)?._id,
    "launches",
  ];
}
