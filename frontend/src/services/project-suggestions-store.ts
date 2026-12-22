import {
  computed,
  inject,
  Injectable,
  linkedSignal,
  signal,
} from "@angular/core";
import { rxResource, toSignal } from "@angular/core/rxjs-interop";
import { filter, map, scan } from "rxjs";
import { ProjectSuggestions } from "src/models/project-suggestions";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";

type Loaded = { project: string; answer: ProjectSuggestions };

/**
 * The open Project's Suggestions (#1073), read again after each save: a
 * suggestion goes once its Node has another execution type. The project page
 * provides one, so the tab's badge and the Suggestions view share a request.
 */
@Injectable()
export class ProjectSuggestionsStore {
  private readonly http = inject(HttpService);

  /** The open Project's id, set by the project page. */
  readonly project = signal<string | undefined>(undefined);

  private readonly saves = toSignal(
    inject(ProjectManager).statusChanges.pipe(
      filter((status) => status === "saved"),
      scan((count) => count + 1, 0),
    ),
    { initialValue: 0 },
  );
  private readonly loaded = rxResource({
    params: () => {
      const project = this.project();
      return project ? { project, saves: this.saves() } : undefined;
    },
    stream: ({ params: { project } }) =>
      this.http.get(`projects/${project}/suggestions`).pipe(
        map(
          (json): Loaded => ({
            project,
            answer: toInstance(json as object, ProjectSuggestions),
          }),
        ),
      ),
  });
  // the last answer stays while a save reads them again, so the tab doesn't blink
  private readonly last = linkedSignal<Loaded | undefined, Loaded | undefined>({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (loaded, previous) => loaded ?? previous?.value,
  });

  /** The Suggestions of the open Project, null until they are known. */
  readonly shown = computed(() => {
    const last = this.last();
    return last && last.project === this.project() ? last.answer : null;
  });
  readonly count = computed(() => this.shown()?.suggestions.length ?? 0);
  readonly loading = this.loaded.isLoading;
  readonly error = computed(
    () => this.loaded.error() as { message?: string } | undefined,
  );
}
