import {
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
  WritableSignal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiDropdown,
  TuiHint,
} from "@taiga-ui/core";
import { plainToInstance } from "class-transformer";
import escape from "lodash/escape";
import { delay, finalize, map, Observable, timer } from "rxjs";
import { PackageUpdatedEvent } from "src/models/events";
import { NodePackage, NodePackageUpdatesState } from "src/models/node-package";
import { HttpService } from "src/services/http.service";
import { LiveService } from "src/services/live.service";
import { UI_DELAY } from "src/consts/ui";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { confirmDelete } from "src/utils/confirm-delete";
import { getLabel } from "src/utils/i18n";
import { EditPackageComponent } from "./edit/edit-package.component";
import { ImportPackageComponent } from "./import/import-package.component";
import { PACKAGES_ROOM } from "src/consts/rooms";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { TuiButtonLoading, TuiBadge } from "@taiga-ui/kit";
import { TuiTable } from "@taiga-ui/addon-table";
import { AsyncPipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MarkdownPipe } from "src/pipes/markdown";
import {
  PackagesForUpdateCountPipe,
  PackagesUpdateErrorsCountPipe,
} from "./pipes";

/** Delay between update-state polls while checking or updating. */
const POLL_DELAY = 2000;

@Component({
  selector: "app-node-packages",
  templateUrl: "./node-packages.component.html",
  styleUrls: ["./node-packages.component.scss"],
  imports: [
    RoutedDialogComponent,
    TuiButton,
    TuiButtonLoading,
    RouterLink,
    TuiBadge,
    TuiLink,
    TuiLoader,
    AsyncPipe,
    I18nPipe,
    MarkdownPipe,
    PackagesForUpdateCountPipe,
    PackagesUpdateErrorsCountPipe,
    TuiNotification,
    TuiDropdown,
    TuiTable,
    TuiHint,
  ],
})
export class NodePackagesComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);
  private readonly language = inject(CURRENT_LANGUAGE);
  private readonly http = inject(HttpService);
  private readonly live = inject(LiveService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly error = signal<Error | null>(null);
  readonly progress = {
    loading: { packages: signal(false), state: signal(false) },
    checking: signal(false),
    updating: signal(false),
    deleting: signal(false),
  };

  readonly state = signal<NodePackageUpdatesState | null>(null);
  readonly updatesOpen = signal(false);

  readonly packages = signal<NodePackage[]>([]);

  activate(modal: unknown) {
    if (modal) {
      if (modal instanceof EditPackageComponent) {
        modal.added.subscribe((nodePackage) => {
          nodePackage.nodeCount = 0;
          this.packages.update((packages) => [nodePackage, ...packages]);
        });
        modal.saved.subscribe((nodePackage) => {
          // metadata edits don't touch the nodes: keep the listed count
          this.packages.update((packages) =>
            packages.map((p) => {
              if (p._id !== nodePackage._id) {
                return p;
              }
              nodePackage.nodeCount = p.nodeCount;
              return nodePackage;
            }),
          );
        });

        const back = () =>
          this.router.navigate(["./"], { relativeTo: this.route });
        modal.added.subscribe(back);
        modal.saved.subscribe(back);
      } else if (modal instanceof ImportPackageComponent) {
        modal.imported.subscribe(() => this.load());
      }
    }
  }

  ngOnInit() {
    this.load();
    this.loadUpdatesState();
    this.listen();
  }

  private listen() {
    this.destroyRef.onDestroy(this.live.subscribe(PACKAGES_ROOM));
    this.live
      .onEvent<object>("package_updated")
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        map((json) => plainToInstance(PackageUpdatedEvent, json)),
      )
      .subscribe(() => this.load());
  }

  private load() {
    this.progress.loading.packages.set(true);

    this.http
      .get("node-packages")
      .pipe(
        delay(UI_DELAY),
        map((arr) =>
          (arr as object[]).map((plain) => plainToInstance(NodePackage, plain)),
        ),
        finalize(() => this.progress.loading.packages.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (packages) => this.packages.set(packages),
        error: (err) => this.error.set(err),
      });
  }

  private loadUpdatesState() {
    this.progress.loading.state.set(true);
    this.followState(
      this.http.get("node-packages/updates/state"),
      this.progress.loading.state,
      false,
    );
  }

  checkUpdates() {
    this.updatesOpen.set(false);
    this.progress.checking.set(true);
    this.followState(
      this.http.post("node-packages/updates/check"),
      this.progress.checking,
      true,
    );
  }

  update() {
    this.progress.updating.set(true);
    this.followState(
      this.http.post("node-packages/updates/apply"),
      this.progress.updating,
      true,
    );
  }

  /**
   * Shows the update state a request answers and polls it again while a
   * check or an update runs (`always`: after a check or apply request).
   */
  private followState(
    request: Observable<unknown>,
    busy: WritableSignal<boolean>,
    always: boolean,
  ) {
    request
      .pipe(
        delay(UI_DELAY),
        map((plain) => plainToInstance(NodePackageUpdatesState, plain)),
        // a check or an update started here finishes and reports its error
        // even if the page closes meanwhile
        finalize(() => busy.set(false)),
      )
      .subscribe({
        next: (state) => {
          this.state.set(state);
          if (
            always ||
            state.status === "checking" ||
            state.status === "updating"
          ) {
            timer(POLL_DELAY)
              .pipe(takeUntilDestroyed(this.destroyRef))
              .subscribe(() => this.loadUpdatesState());
          }
        },
        error: (err) => this.error.set(err),
      });
  }

  confirmRemove(nodePackage: NodePackage) {
    const title = escape(getLabel(nodePackage.title, this.language));
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete_package_label:Delete node package?`,
      $localize`:@@message.confirm_delete_package:Node package «${title}:title:» will be deleted. This can't be undone.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // the list may have changed while the dialog was open
        if (this.packages().some(({ _id }) => _id === nodePackage._id)) {
          this.remove(nodePackage);
        }
      });
  }

  remove({ _id }: NodePackage) {
    this.progress.deleting.set(true);

    this.http
      .delete(`node-packages/${_id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.deleting.set(false)),
      )
      .subscribe({
        next: () =>
          this.packages.update((packages) =>
            packages.filter((p) => p._id !== _id),
          ),
        error: (err) => this.error.set(err),
      });
  }
}
