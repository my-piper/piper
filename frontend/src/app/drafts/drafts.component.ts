import { Component, OnInit, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiLoader } from "@taiga-ui/core";
import { DatePipe } from "@angular/common";
import { delay, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { DeployDraft, draftAddress } from "src/models/deploy-draft";
import { HttpService } from "src/services/http.service";
import { CursorPager } from "src/utils/cursor-pager";
import { toInstance } from "src/utils/models";
import { LoadMoreComponent } from "../load-more/load-more.component";
import { DraftTestsComponent } from "../draft-tests/draft-tests.component";

/**
 * How many Drafts a page asks for. A page shorter than this is the last one
 * (ADR 0028).
 */
export const PAGE_SIZE = 20;

/**
 * The admins' list of Deploy Drafts awaiting publish across all Projects
 * (ADR 0021), newest first, loaded page by page as the end scrolls into
 * view; each links to its Project's Deploy tab, where the Draft is tested
 * and published.
 */
@Component({
  selector: "app-drafts",
  templateUrl: "./drafts.component.html",
  styleUrls: ["./drafts.component.scss"],
  imports: [
    DatePipe,
    RouterLink,
    TuiLoader,
    ...TuiTable,
    LoadMoreComponent,
    DraftTestsComponent,
  ],
})
export class DraftsComponent implements OnInit {
  private readonly http = inject(HttpService);

  // the cursor of the next page is the `_id` of the last Draft listed
  readonly pager = new CursorPager<DeployDraft>({
    limit: PAGE_SIZE,
    cursorOf: (draft) => draft._id,
    fetch: (cursor, limit) =>
      this.http
        .get("projects/drafts", { limit, ...(cursor && { cursor }) })
        .pipe(
          delay(UI_DELAY),
          map((arr) =>
            (arr as object[]).map((e) => toInstance(e, DeployDraft)),
          ),
        ),
  });
  readonly drafts = this.pager.items;
  readonly loading = this.pager.loading;
  readonly failed = this.pager.failed;

  readonly address = draftAddress;

  ngOnInit() {
    this.pager.reload();
  }
}
