import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from "@angular/core";
import { rxResource } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiButton, TuiLoader } from "@taiga-ui/core";
import { DatePipe } from "@angular/common";
import { delay, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { DeployDraft, draftAddress } from "src/models/deploy-draft";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";
import { I18nPipe } from "src/pipes/i18n.pipe";

/**
 * The admins' list of Deploy Drafts awaiting publish across all Projects
 * (ADR 0021), newest first; each links to its Project's Deploy tab, where
 * the Draft is tested and published.
 */
@Component({
  selector: "app-drafts",
  templateUrl: "./drafts.component.html",
  styleUrls: ["./drafts.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, I18nPipe, RouterLink, TuiButton, TuiLoader, ...TuiTable],
})
export class DraftsComponent {
  private readonly http = inject(HttpService);

  private readonly loaded = rxResource({
    stream: () =>
      this.http.get("projects/drafts").pipe(
        delay(UI_DELAY),
        map((arr) => (arr as object[]).map((e) => toInstance(e, DeployDraft))),
      ),
  });
  readonly drafts = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : [],
  );
  readonly loading = this.loaded.isLoading;
  readonly error = this.loaded.error;

  readonly address = draftAddress;

  reload() {
    this.loaded.reload();
  }
}
