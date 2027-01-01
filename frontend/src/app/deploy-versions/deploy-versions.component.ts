import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import {
  takeUntilDestroyed,
  toObservable,
  toSignal,
} from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { DatePipe } from "@angular/common";
import {
  TuiButton,
  TuiDialogService,
  TuiHint,
  TuiIcon,
  TuiInput,
  TuiLoader,
} from "@taiga-ui/core";
import {
  TUI_CONFIRM,
  TuiBadge,
  TuiButtonLoading,
  type TuiConfirmData,
} from "@taiga-ui/kit";
import { TuiTable } from "@taiga-ui/addon-table";
import { ProjectManager } from "src/services/project.manager";
import escape from "lodash/escape";
import isEqual from "lodash/isEqual";
import last from "lodash/last";
import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  concat,
  debounceTime,
  delay,
  exhaustMap,
  expand,
  filter,
  finalize,
  forkJoin,
  map,
  reduce,
  switchMap,
  takeWhile,
} from "rxjs";
import { Deploy } from "src/models/deploy";
import { Project, accessOf } from "src/models/project";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { UI_DELAY } from "src/consts/ui";
import { confirmDelete } from "src/utils/confirm-delete";
import { toInstance } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import {
  DRAFT_TESTS_LABELS,
  DeployTests,
  testsCount,
} from "src/models/test-gate";

// the backend's page of versions (backend/packages/deploy/versions.ts): a
// shorter page is the last one, as is an empty one
const PAGE_SIZE = 20;
// what the backend's filter takes: "<prefix>/<slug>" or "<slug>"
const ADDRESS_PATTERN = /^([^/\s]{1,40}\/)?[^/\s]{1,40}$/;

type Query = { project: string; deploy: string; reloads: number };
type Page = { rows: Deploy[]; next: boolean };

/** Where a version's Deploy answers: `prefix/slug`, or `slug`. */
export function addressOf({ prefix, slug }: Deploy): string {
  return [prefix, slug].filter(Boolean).join("/");
}

// the inputs and outputs a Deploy Node copies, as the sockets routes send them
type Sockets = { inputs?: object; outputs?: object };

/**
 * The versions of a Project's Deploys, newest first (ADR 0023): each row is
 * one version of an address. A version that isn't current can be made
 * current (a rollback) or deleted; the current one shows its calls, and
 * removing it removes the address with all its versions.
 */
@Component({
  selector: "app-deploy-versions",
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    TuiBadge,
    TuiButton,
    TuiButtonLoading,
    TuiHint,
    TuiIcon,
    TuiInput,
    TuiLoader,
    TuiTable,
    ErrorDialogComponent,
  ],
  templateUrl: "./deploy-versions.component.html",
  styleUrl: "./deploy-versions.component.scss",
})
export class DeployVersionsComponent {
  /**
   * What the tests said when the version was published (ADR 0040): "Tests:
   * 3/3 passed", or that an admin published it though they had not passed.
   */
  testsOf(tests: DeployTests): string {
    const count = testsCount(tests);
    if (!tests.override) {
      return `Tests: ${count} passed`;
    }
    const state = DRAFT_TESTS_LABELS[tests.status].toLowerCase();
    return `Published by override, tests: ${state}${count ? ` (${count} passed)` : ""}`;
  }

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);
  private readonly http = inject(HttpService);
  private readonly me = inject(MeManager);

  private readonly projectManager = inject(ProjectManager);

  readonly project = input.required<Project>();

  /** The address filter: an incomplete address lists everything. */
  readonly address = new FormControl("", { nonNullable: true });
  private readonly deploy = toSignal(
    this.address.valueChanges.pipe(
      debounceTime(300),
      map((value) => value.trim()),
      map((value) => (ADDRESS_PATTERN.test(value) ? value : "")),
    ),
    { initialValue: "" },
  );

  private readonly reloads = signal(0);
  private readonly more = new Subject<void>();

  readonly rows = signal<Deploy[]>([]);
  /** Whether a page may follow the rows listed. */
  readonly next = signal(false);
  readonly error = signal<Error | null>(null);

  readonly progress = {
    loading: signal(false),
    // IDs of the versions being made current, deleted or removed
    changing: signal(new Set<string>()),
  };

  private readonly admin = computed(
    () => !!this.me.current()?.roles?.includes(UserRole.admin),
  );
  /** Whether the user may delete old versions; viewers only read (ADR 0030). */
  readonly deploys = computed(() => accessOf(this.project()).deploy);

  /**
   * Whether the user may change what an address answers: make a version
   * current or delete the Deploy; on a locked Project only admins (ADR 0038).
   */
  readonly changesLive = computed(
    () => this.deploys() && (!this.project().lock || this.admin()),
  );

  /**
   * Whether the user may make a version current: nothing of an Archived
   * Project goes live until it is unarchived (ADR 0042).
   */
  readonly makesCurrent = computed(() => {
    // archived and unarchived in place, on the Project this list holds
    this.projectManager.edits();
    return this.changesLive() && !this.project().archive;
  });

  constructor() {
    // not a resource: pages are appended by cursor; the rows listed stay
    // until the first page of a new query or a reload answers
    const query = computed<Query>(
      () => ({
        project: this.project()._id,
        deploy: this.deploy(),
        reloads: this.reloads(),
      }),
      { equal: isEqual },
    );
    toObservable(query)
      .pipe(
        switchMap((q) =>
          concat(
            this.page(q).pipe(map((page) => ({ page, append: false }))),
            this.more.pipe(
              exhaustMap(() =>
                this.page(q, last(this.rows())?._id).pipe(
                  map((page) => ({ page, append: true })),
                ),
              ),
            ),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ page: { rows, next }, append }) => {
        this.rows.update((listed) => (append ? [...listed, ...rows] : rows));
        this.next.set(next);
      });
  }

  /** Lists the versions again from the first page. */
  reload() {
    this.reloads.update((n) => n + 1);
  }

  loadMore() {
    this.more.next();
  }

  // GET /api/projects/:project/deploys?deploy=&cursor=
  private page({ project, deploy }: Query, cursor?: string): Observable<Page> {
    this.progress.loading.set(true);
    return this.http
      .get(`projects/${project}/deploys`, {
        ...(deploy ? { deploy } : {}),
        ...(cursor ? { cursor } : {}),
      })
      .pipe(
        delay(UI_DELAY),
        map((arr) => (arr as object[]).map((e) => toInstance(e, Deploy))),
        map((rows) => ({ rows, next: rows.length >= PAGE_SIZE })),
        catchError((err) => {
          this.error.set(err);
          return EMPTY;
        }),
        finalize(() => this.progress.loading.set(false)),
      );
  }

  readonly addressOf = addressOf;

  /** The routed Calls of the version's address: launches by its Deploy. */
  callsLink(deploy: Deploy): string[] {
    return [
      "/projects",
      this.project()._id,
      "launches",
      "deploy",
      ...(deploy.prefix ? [deploy.prefix] : []),
      deploy.slug,
    ];
  }

  /** The routed page of the address, relative to the Deploy page. */
  addressLink({ prefix, slug }: Deploy): string[] {
    return prefix ? [prefix, slug] : [slug];
  }

  /**
   * Asks before making a version current; warns when its inputs or outputs
   * differ from the current version's, as Deploy Nodes copied those.
   */
  confirmMakeCurrent(deploy: Deploy) {
    const address = escape(addressOf(deploy));
    this.busy(
      deploy,
      forkJoin({
        version: this.http.get(
          `projects/${this.project()._id}/deploys/${deploy._id}/sockets`,
        ),
        current: this.http.get(`deploys/${addressOf(deploy)}/sockets`),
      }),
    )
      .pipe(
        map(
          ({ version, current }) =>
            !sameSockets(version as Sockets, current as Sockets),
        ),
        switchMap((changed) =>
          this.dialogs.open<boolean>(TUI_CONFIRM, {
            label: `Make version ${deploy.version} current?`,
            size: "s",
            data: {
              content: [
                `Deploy «${address}» will answer with version ${deploy.version}.`,
                ...(changed
                  ? [
                      "Its inputs or outputs differ from the current version's: refresh the Deploy Nodes that use this address.",
                    ]
                  : []),
              ]
                .map((p) => `<p>${p}</p>`)
                .join(""),
              yes: "Make current",
              no: "Cancel",
              appearance: ["primary", "flat-grayscale"],
            } satisfies TuiConfirmData,
          }),
        ),
        filter(Boolean),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () =>
          this.change(
            deploy,
            this.http.post(
              `projects/${this.project()._id}/deploys/${deploy._id}/current`,
              {},
            ),
          ),
        error: (err) => this.error.set(err),
      });
  }

  confirmDeleteVersion(deploy: Deploy) {
    const address = escape(addressOf(deploy));
    confirmDelete(
      this.dialogs,
      "Delete version?",
      `Version ${deploy.version} of «${address}» will be deleted.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() =>
        this.change(
          deploy,
          this.http.delete(
            `projects/${this.project()._id}/deploys/${deploy._id}`,
          ),
        ),
      );
  }

  /** Counts the address's versions, then asks before removing them all. */
  confirmRemoveAddress(deploy: Deploy) {
    const address = escape(addressOf(deploy));
    this.busy(deploy, this.countVersions(addressOf(deploy)))
      .pipe(
        switchMap((count) =>
          confirmDelete(
            this.dialogs,
            "Delete deploy?",
            count > 1
              ? `Deploy «${address}» will be deleted with its ${count} versions, and its API will stop answering.`
              : `Deploy «${address}» will be deleted and its API will stop answering.`,
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        // DELETE /api/deploys/:prefix/:slug or /api/deploys/:slug
        next: () =>
          this.change(deploy, this.http.delete(`deploys/${addressOf(deploy)}`)),
        error: (err) => this.error.set(err),
      });
  }

  // the versions the address keeps for the Project, page by page
  private countVersions(deploy: string): Observable<number> {
    const page = (cursor?: string) =>
      this.http
        .get(`projects/${this.project()._id}/deploys`, {
          deploy,
          ...(cursor ? { cursor } : {}),
        })
        .pipe(map((arr) => arr as { _id: string }[]));
    return page().pipe(
      expand((rows) =>
        rows.length >= PAGE_SIZE ? page(last(rows)._id) : EMPTY,
      ),
      takeWhile((rows) => rows.length > 0, true),
      reduce((count, rows) => count + rows.length, 0),
    );
  }

  // Marks the row busy while the request runs: its buttons spin and are
  // disabled, but not while a dialog it opens waits for the user.
  private busy<T>(deploy: Deploy, request: Observable<T>): Observable<T> {
    const { changing } = this.progress;
    changing.update((ids) => new Set(ids).add(deploy._id));
    return request.pipe(
      finalize(() =>
        changing.update((ids) => {
          const left = new Set(ids);
          left.delete(deploy._id);
          return left;
        }),
      ),
    );
  }

  // Runs a change of one row, then lists the versions again; a failure is
  // shown and the list reloaded too, as another user may have changed it.
  private change(deploy: Deploy, request: Observable<unknown>) {
    this.busy(deploy, request.pipe(delay(UI_DELAY)))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.reload(),
        error: (err) => {
          this.error.set(err);
          this.reload();
        },
      });
  }
}

/** Whether two versions give a Deploy Node the same inputs and outputs. */
export function sameSockets(a: Sockets, b: Sockets): boolean {
  return (
    isEqual(a.inputs ?? {}, b.inputs ?? {}) &&
    isEqual(a.outputs ?? {}, b.outputs ?? {})
  );
}
