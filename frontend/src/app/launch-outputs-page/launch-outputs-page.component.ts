import { Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { map } from "rxjs";
import { ShownOutput } from "src/app/launch-outputs/launch-outputs.component";
import { Launch } from "src/models/launch";
import { LaunchOutputsComponent } from "../launch-outputs/launch-outputs.component";

@Component({
  selector: "app-launch-outputs-page",
  templateUrl: "./launch-outputs-page.component.html",
  styleUrls: ["./launch-outputs-page.component.scss"],
  imports: [LaunchOutputsComponent],
})
export class LaunchOutputsPageComponent {
  private readonly route = inject(ActivatedRoute);

  readonly launch = toSignal(
    this.route.data.pipe(map(({ launch }) => launch as Launch)),
    { requireSync: true },
  );

  /** The output in the query (`?id=…&index=…`), shown first. */
  readonly active = toSignal(
    this.route.queryParams.pipe(
      map(({ id, index }): ShownOutput | undefined =>
        id ? { id, index: Number(index) || 0 } : undefined,
      ),
    ),
    { requireSync: true },
  );
}
