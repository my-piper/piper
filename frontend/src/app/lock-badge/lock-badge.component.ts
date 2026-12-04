import { DatePipe } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from "@angular/core";
import { TuiBadge } from "@taiga-ui/kit";
import { ProjectLock } from "src/models/project";
import { userLabel } from "src/utils/user-name";

/**
 * The lock an admin set on a Project (ADR 0019), as a small badge naming who
 * locked it and when; an unlocked Project shows nothing.
 */
@Component({
  selector: "app-lock-badge",
  imports: [TuiBadge],
  providers: [DatePipe],
  template: `@if (hint(); as hint) {
    <span
      tuiBadge
      size="s"
      appearance="warning"
      iconStart="@tui.lock"
      data-testid="lock-badge"
      [title]="hint"
      [attr.aria-label]="hint"
      i18n="@@label.locked"
      >Locked</span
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
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LockBadgeComponent {
  readonly lock = input<ProjectLock | null | undefined>(null);

  private readonly date = inject(DatePipe);

  /** "Locked by <name> on <date>", or null when unlocked. */
  readonly hint = computed(() => {
    const lock = this.lock();
    if (!lock) {
      return null;
    }
    const name = userLabel(lock.createdBy);
    const at = this.date.transform(lock.createdAt) ?? "";
    return $localize`:@@message.locked_by:Locked by ${name}:name: on ${at}:date:. Only an admin can deploy or delete it.`;
  });
}
