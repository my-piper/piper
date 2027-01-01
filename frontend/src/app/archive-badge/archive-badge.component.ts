import { DatePipe } from "@angular/common";
import { Component, computed, inject, input } from "@angular/core";
import { TuiBadge } from "@taiga-ui/kit";
import { ProjectArchive } from "src/models/project";
import { userLabel } from "src/utils/user-name";

/** What archiving does, for the badge's hint and the Project page. */
export const ARCHIVED_EFFECT =
  "It is hidden from the projects list and its deploys can't be called.";

/** "Archived by <name> on <date>", with what that means. */
export function archivedHint(archive: ProjectArchive, at: string): string {
  return `Archived by ${userLabel(archive.createdBy)} on ${at}. ${ARCHIVED_EFFECT}`;
}

/**
 * The archive of an Archived Project (ADR 0042), as a small badge naming who
 * archived it and when; any other Project shows nothing.
 */
@Component({
  selector: "app-archive-badge",
  imports: [TuiBadge],
  providers: [DatePipe],
  template: `@if (hint(); as hint) {
    <span
      tuiBadge
      size="s"
      appearance="neutral"
      iconStart="@tui.archive"
      data-testid="archive-badge"
      [title]="hint"
      [attr.aria-label]="hint"
      >Archived</span
    >
  }`,
  styles: `
    :host {
      display: contents;
    }

    [tuiBadge] {
      flex: none;
    }
  `,
})
export class ArchiveBadgeComponent {
  readonly archive = input<ProjectArchive | null | undefined>(null);

  private readonly date = inject(DatePipe);

  readonly hint = computed(() => {
    const archive = this.archive();
    return archive
      ? archivedHint(archive, this.date.transform(archive.createdAt) ?? "")
      : null;
  });
}
