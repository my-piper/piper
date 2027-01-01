import { DatePipe } from "@angular/common";
import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from "@angular/core";
import { TuiButton } from "@taiga-ui/core";
import { TuiTabs } from "@taiga-ui/kit";
import isEqual from "lodash/isEqual";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { DeployDraft, draftAddress } from "src/models/deploy-draft";
import { DraftChanges } from "src/models/draft-changes";
import { Project, accessOf } from "src/models/project";
import { UserRole } from "src/models/user";
import { YamlPipe } from "src/pipes/yaml";
import { MeManager } from "src/services/me.service";

/**
 * Shows what a Deploy Draft changes against the current version at its
 * address (#1122), for its review before it is published: the Pipeline, the
 * launch request and the Environment side by side as YAML. The page that
 * hosts the dialog publishes the Draft, after its own confirmation.
 */
@Component({
  selector: "app-draft-changes",
  templateUrl: "./draft-changes.component.html",
  styleUrl: "./draft-changes.component.scss",
  imports: [DatePipe, MonacoEditorModule, TuiButton, TuiTabs, YamlPipe],
})
export class DraftChangesComponent {
  private readonly me = inject(MeManager);

  readonly changes = input.required<DraftChanges>();
  readonly project = input.required<Project>();

  /** Asks the host to publish the Draft as it is shown here. */
  readonly publish = output<DeployDraft>();

  readonly draft = computed(() => this.changes().draft);
  readonly address = computed(() => draftAddress(this.draft()));

  readonly tabs = computed(() => {
    const { pipeline, launchRequest, environment } = this.changes();
    return [
      { title: "Pipeline", part: pipeline },
      { title: "Launch request", part: launchRequest },
      { title: "Environment", part: environment },
    ];
  });
  readonly changed = computed(() =>
    this.tabs().some(({ part }) => part?.changed),
  );
  /** The open tab, the first changed one at first. */
  readonly active = linkedSignal(() =>
    Math.max(
      0,
      this.tabs().findIndex(({ part }) => part?.changed),
    ),
  );
  readonly part = computed(() => this.tabs()[this.active()]?.part);
  /** Whether there is text to compare: a changed secret alone shows none. */
  readonly differs = computed(() => {
    const part = this.part();
    return !!part && !isEqual(part.current, part.draft);
  });
  /** The changed secrets, on the tab of the Environment. */
  readonly secrets = computed(() =>
    this.part() === this.changes().environment
      ? (this.changes().secrets ?? [])
      : [],
  );

  /** Whoever may deploy the Project; on a locked one an admin (ADR 0019). */
  /**
   * Why the Draft can't be published yet: its Project has Test Cases that
   * did not pass on it (ADR 0040). An admin may publish it anyway, and the
   * host asks them first.
   */
  readonly untested = computed(() => {
    const tests = this.draft()?.tests;
    const admin = !!this.me.current()?.roles?.includes(UserRole.admin);
    return tests && tests.status !== "passed" && !admin
      ? (tests.reason ?? "The tests did not pass")
      : null;
  });

  readonly publishable = computed(
    () =>
      accessOf(this.project()).deploy &&
      // nothing of an Archived Project goes live (ADR 0042)
      !this.project().archive &&
      (!this.project().lock ||
        !!this.me.current()?.roles?.includes(UserRole.admin)),
  );

  // side by side while there is room for it, else inline: Monaco's default
  readonly options = {
    readOnly: true,
    renderSideBySide: true,
    useInlineViewWhenSpaceIsLimited: true,
    hideUnchangedRegions: { enabled: true },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    minimap: { enabled: false },
  };
}
