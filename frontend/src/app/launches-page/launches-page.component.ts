import { Component, ChangeDetectionStrategy } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { LaunchesFilter } from "src/models/launch";
import { Project } from "src/models/project";

@Component({
  selector: "app-launches-page",
  templateUrl: "./launches-page.component.html",
  styleUrls: ["./launches-page.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class LaunchesPageComponent {
  filter!: LaunchesFilter;

  constructor(private route: ActivatedRoute) {}

  /** From a Deploy's calls back to the Project's launches. */
  allLaunches: string[] = [];

  ngOnInit() {
    this.route.data.subscribe(({ filter }) => (this.filter = filter));
    const { _id } = (this.route.parent?.snapshot.data["project"] ??
      {}) as Project;
    this.allLaunches = ["/projects", _id, "launches"];
  }
}
