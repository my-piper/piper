import { Component, computed, inject, input } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiLink } from "@taiga-ui/core";
import { TuiSkeleton } from "@taiga-ui/kit";
import { SCRIPT_NODE_SOURCE } from "src/models/node";
import { accessOf, Project } from "src/models/project";
import { ExecutionSuggestion } from "src/models/project-suggestions";
import { UserRole } from "src/models/user";
import { CanPipe } from "src/pipes/can";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { formatRunDuration } from "src/pipes/run-duration";
import { ProjectSuggestionsStore } from "src/services/project-suggestions-store";
import { EXECUTION_LABELS } from "src/utils/node-execution";

/** A time limit as the execution hints write it: 3 s, 60 s, 5 min. */
function formatLimit(ms: number): string {
  const seconds = ms / 1000;
  return seconds > 60 ? `${seconds / 60} min` : `${seconds} s`;
}

/** Why the type is suggested, with the numbers behind it. */
function reasonText(s: ExecutionSuggestion): string {
  const limit = formatLimit(s.currentLimitMs);
  switch (s.reason) {
    case "timeouts":
      return `${s.timeouts} of ${s.calls} calls timed out at ${limit}. A timeout fails the whole launch.`;
    case "near_limit":
      return `The slowest 5% of its calls take ${formatRunDuration(s.p95DurationMs)} or more, close to the ${limit} limit.`;
    case "fast":
      return `Each of ${s.calls} calls took ${formatRunDuration(s.maxDurationMs)} or less. ${EXECUTION_LABELS[s.suggested]} allows ${formatLimit(s.suggestedLimitMs)} and starts more calls per minute.`;
  }
}

/**
 * The Project's Suggestions tab (#1073): Nodes whose execution type doesn't
 * fit how long their calls take. It only advises; the user changes the type
 * in the Node's script editor or in the YAML.
 */
@Component({
  selector: "app-project-suggestions",
  templateUrl: "./project-suggestions.component.html",
  styleUrls: ["./project-suggestions.component.scss"],
  imports: [CanPipe, I18nPipe, RouterLink, TuiLink, TuiSkeleton, TuiTable],
})
export class ProjectSuggestionsComponent {
  private readonly router = inject(Router);
  protected readonly store = inject(ProjectSuggestionsStore);

  readonly project = input.required<Project>();

  readonly labels = EXECUTION_LABELS;
  readonly userRole = UserRole;

  readonly canEdit = computed(() => accessOf(this.project()).edit);
  readonly yaml = computed(() => ["/projects", this.project()._id, "yaml"]);

  readonly rows = computed(() => {
    const { _id, pipeline } = this.project();
    return (this.store.shown()?.suggestions ?? []).map((suggestion) => {
      const node = pipeline?.nodes?.get(suggestion.node);
      return {
        suggestion,
        title: node?.title || suggestion.node,
        reason: reasonText(suggestion),
        // the canvas with the node's drawer; only for a node it still has
        canvas: node
          ? this.router.parseUrl(
              `/projects/${encodeURIComponent(_id)}/(right:nodes/${encodeURIComponent(suggestion.node)})`,
            )
          : null,
        catalog: !!node && node.source !== SCRIPT_NODE_SOURCE,
      };
    });
  });
}
