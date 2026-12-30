import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { TuiBadge } from "@taiga-ui/kit";
import {
  DRAFT_TESTS_LABELS,
  DraftTests,
  DraftTestsStatus,
  testsCount,
} from "src/models/test-gate";

const APPEARANCES: Record<DraftTestsStatus, string> = {
  passed: "positive",
  failed: "negative",
  "not-run": "neutral",
  stale: "warning",
  running: "info",
};

/**
 * What the Project's Test Cases say about a Deploy Draft (ADR 0040): the
 * state, how many cases of its run passed and, unless it passed, why it
 * can't be published. Shows nothing for a Project without Test Cases.
 */
@Component({
  selector: "app-draft-tests",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TuiBadge],
  template: `
    @if (tests(); as t) {
      <span
        tuiBadge
        size="s"
        data-testid="draft-tests-status"
        [appearance]="appearances[t.status]"
        >{{ labels[t.status] }}</span
      >
      @if (t.status === "passed" || t.status === "failed") {
        <small class="muted" data-testid="draft-tests-count">{{
          count(t)
        }}</small>
      }
      @if (t.reason) {
        <small class="muted reason" data-testid="draft-tests-reason">{{
          t.reason
        }}</small>
      }
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-1);
    }

    .reason {
      flex-basis: 100%;
    }
  `,
})
export class DraftTestsComponent {
  readonly tests = input<DraftTests | undefined>();

  readonly labels = DRAFT_TESTS_LABELS;
  readonly appearances = APPEARANCES;
  readonly count = testsCount;
}
