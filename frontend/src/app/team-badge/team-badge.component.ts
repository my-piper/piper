import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { TuiBadge } from "@taiga-ui/kit";
import { ProjectTeam } from "src/models/project";

/**
 * The Team a Project is shared with (ADR 0012), as a small badge; a personal
 * Project, or one whose Team is gone, shows nothing.
 */
@Component({
  selector: "app-team-badge",
  imports: [TuiBadge],
  template: `@if (team()?.name; as name) {
    <span
      tuiBadge
      size="s"
      appearance="neutral"
      iconStart="@tui.users"
      data-testid="team-badge"
      title="Team"
      i18n-title="@@label.team"
      >{{ name }}</span
    >
  }`,
  styles: `
    :host {
      display: contents;
    }

    [tuiBadge] {
      flex: none;
      max-inline-size: 12rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeamBadgeComponent {
  readonly team = input<ProjectTeam | null | undefined>(null);
}
