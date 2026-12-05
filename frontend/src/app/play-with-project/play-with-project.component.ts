import { Component, computed, inject } from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toSignal,
} from "@angular/core/rxjs-interop";
import {
  ActivatedRoute,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from "@angular/router";
import { delay, map } from "rxjs";
import { Project, ProjectSummary } from "src/models/project";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { HttpService } from "src/services/http.service";
import { SignalsService } from "src/services/signals.service";
import { UI_DELAY } from "src/consts/ui";
import { toInstance } from "src/utils/models";
import { TuiButton } from "@taiga-ui/core";
import { ProjectPlaygroundComponent } from "../project-playground/project-playground.component";
import { TuiBadge, TuiTabs } from "@taiga-ui/kit";
import { I18nPipe } from "src/pipes/i18n.pipe";

@Component({
  selector: "app-play-with-project",
  templateUrl: "./play-with-project.component.html",
  styleUrls: ["./play-with-project.component.scss"],
  imports: [
    TuiButton,
    RouterLink,
    ProjectPlaygroundComponent,
    RouterLinkActive,
    TuiBadge,
    RouterOutlet,
    I18nPipe,
    TuiTabs,
  ],
})
export class PlayWithProjectComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpService);
  private readonly signals = inject(SignalsService);

  readonly project = toSignal(
    this.route.data.pipe(map(({ project }) => project as Project)),
    { requireSync: true },
  );

  private readonly summary = rxResource({
    params: () => this.project()._id,
    stream: ({ params: id }) =>
      this.http.get(`projects/${id}/summary`).pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, ProjectSummary)),
      ),
  });

  /** The Comments tab's badge; nothing while the summary loads or failed. */
  readonly comments = computed(() =>
    this.summary.hasValue() ? this.summary.value()?.comments : null,
  );

  constructor() {
    this.signals.feed.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof PipelineLaunchedSignal) {
        this.back();
      }
    });
  }

  back() {
    this.router.navigate(["./"], { relativeTo: this.route });
  }
}
