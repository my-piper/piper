import { DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TuiButton, TuiIcon } from "@taiga-ui/core";
import { TuiBadge, TuiSkeleton } from "@taiga-ui/kit";
import { CHECK_LABELS } from "src/models/test-case";
import {
  TEST_STATUS_APPEARANCES,
  TEST_STATUS_LABELS,
  TestRun,
} from "src/models/test-run";
import { TargetTestRuns } from "src/utils/target-test-runs";

/**
 * Shows the Test Runs of a target (ADR 0040): the kept ones, and the opened
 * one with the verdict of each Check.
 */
@Component({
  selector: "app-test-runs",
  templateUrl: "./test-runs.component.html",
  styleUrls: ["./test-runs.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TuiBadge, TuiButton, TuiIcon, TuiSkeleton],
})
export class TestRunsComponent {
  readonly runs = input.required<TargetTestRuns>();
  /** Whether the target is a Deploy Draft, not the saved Project. */
  readonly onDraft = input(false);

  readonly labels = TEST_STATUS_LABELS;
  readonly appearances = TEST_STATUS_APPEARANCES;
  readonly checkLabels = CHECK_LABELS;

  /** How many cases of the run passed, of how many. */
  summary({ results = [] }: TestRun): string {
    const passed = results.filter(({ status }) => status === "passed").length;
    return `${passed} of ${results.length} passed`;
  }
}
