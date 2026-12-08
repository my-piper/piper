import {
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  OnInit,
  TemplateRef,
  viewChild,
} from "@angular/core";
import { rxResource, takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  ActivatedRoute,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from "@angular/router";
import { TuiButton } from "@taiga-ui/core";
import { TuiBadge, TuiTabs } from "@taiga-ui/kit";
import { delay, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { Project, ProjectSummary } from "src/models/project";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { HttpService } from "src/services/http.service";
import { SignalsService } from "src/services/signals.service";
import { TopbarService } from "src/services/topbar.service";
import { toInstance } from "src/utils/models";
import { getLabel } from "src/utils/i18n";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import {
  BreadcrumbsComponent,
  projectCrumbs,
} from "../breadcrumbs/breadcrumbs.component";
import { ProjectPlaygroundComponent } from "../project-playground/project-playground.component";
import { TeamBadgeComponent } from "../team-badge/team-badge.component";

/**
 * A description longer than this reads badly in a tooltip, so the form shows
 * it above the inputs as well.
 */
const TOOLTIP_DESCRIPTION_MAX = 120;

/**
 * The Playground of a Project (`/play/:id`): breadcrumbs, team, the editor
 * link and the section tabs in the app top bar; the launch form in a column
 * on the left and the active section beside it.
 */
@Component({
  selector: "app-play-with-project",
  templateUrl: "./play-with-project.component.html",
  styleUrls: ["./play-with-project.component.scss"],
  imports: [
    BreadcrumbsComponent,
    TeamBadgeComponent,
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
export class PlayWithProjectComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpService);
  private readonly signals = inject(SignalsService);
  private readonly topbar = inject(TopbarService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly language = inject(CURRENT_LANGUAGE);

  readonly project = input.required<Project>();

  /** Breadcrumbs, the editor link and the section tabs. */
  readonly topbarRef = viewChild.required<TemplateRef<unknown>>("topbar");

  readonly crumbs = computed(() => projectCrumbs(this.project().group));

  /** The description, when it is too long for the title's tooltip alone. */
  readonly longDescription = computed(() => {
    const description = getLabel(
      this.project().pipeline.description,
      this.language,
    );
    return description && description.length > TOOLTIP_DESCRIPTION_MAX
      ? description
      : null;
  });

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

  ngOnInit() {
    const topbar = this.topbarRef();
    this.topbar.set(topbar);
    this.destroyRef.onDestroy(() => this.topbar.clear(topbar));
  }

  back() {
    this.router.navigate(["./"], { relativeTo: this.route });
  }
}
