import { Component, ChangeDetectionStrategy, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { map } from "rxjs";
import { Project } from "src/models/project";
import { AssetsComponent } from "../assets/assets.component";

@Component({
  selector: "app-project-assets",
  templateUrl: "./project-assets.component.html",
  styleUrls: ["./project-assets.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AssetsComponent],
})
export class ProjectAssetsComponent {
  readonly project = toSignal(
    inject(ActivatedRoute).data.pipe(map(({ project }) => project as Project)),
    { requireSync: true },
  );
}
