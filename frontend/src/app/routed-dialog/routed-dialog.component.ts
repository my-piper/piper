import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  input,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  ActivatedRoute,
  NavigationEnd,
  Router,
  RouterOutlet,
} from "@angular/router";
import {
  TUI_DIALOGS_CLOSE,
  TuiDialog,
  TuiDialogService,
  TuiSizeL,
  TuiSizeS,
} from "@taiga-ui/core";
import { defer, EMPTY, filter, of } from "rxjs";
import { PageCrashComponent } from "src/app/page-crash/page-crash.component";
import { dialogLabel, dialogSize } from "src/utils/route-dialog";

/** Content that reports a pending save, during which Esc keeps the dialog open. */
export interface SavingContent {
  readonly progress: { readonly saving: boolean };
}

function isSaving(content: unknown): boolean {
  return !!(content as Partial<SavingContent> | null)?.progress?.saving;
}

/**
 * Shows the host route's child routes in a `tuiDialog` (docs/design.md#dialogs,
 * #348). The dialog is open while a child route is active, takes its label
 * from the child's `data.dialogLabel` (and its size from `data.dialogSize`,
 * when set), and closing it navigates back to the
 * host route.
 *
 * Esc always closes it, except while the child reports a pending save
 * (`SavingContent`); a click outside closes it only when `closeOnClickOutside`
 * is on, which forms turn off so a stray click doesn't drop edits (#479).
 */
@Component({
  selector: "app-routed-dialog",
  imports: [RouterOutlet, TuiDialog, PageCrashComponent],
  templateUrl: "./routed-dialog.component.html",
  providers: [
    // Keep the child router context and let the route control the dialog lifetime.
    TuiDialogService,
    { provide: TUI_DIALOGS_CLOSE, useValue: EMPTY },
  ],
})
export class RoutedDialogComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly size = input<TuiSizeS | TuiSizeL>("l");
  /** Whether a click outside closes it; off for forms. Esc always closes it. */
  readonly closeOnClickOutside = input(true);
  /**
   * Whether closing keeps the query, for a host that filters by it: all of
   * it, or only the named parameters.
   */
  readonly keepQuery = input<boolean | readonly string[]>(false);

  /** The component the child route rendered. */
  readonly activate = output<unknown>();

  private content: unknown = null;
  /** Shown once the content crashed: a save it left running can't end. */
  private readonly crash = viewChild(PageCrashComponent);
  // Taiga's dismissible covers Esc and a click outside alike; the last
  // pointer press or Esc before Taiga asks tells which one closes the dialog
  private trigger: "pointer" | "escape" | null = null;
  private readonly dismissible = defer(() => {
    const trigger = this.trigger;
    this.trigger = null;
    if (!this.crash() && isSaving(this.content)) {
      return of(false);
    }
    return of(trigger !== "pointer" || this.closeOnClickOutside());
  });

  // the root popup host must exist before opening a dialog on direct route entry
  private readonly ready = signal(false);
  // signals rather than getters over route.firstChild, so OnPush re-renders
  // when navigation opens, closes or changes the child route
  private readonly childActive = signal(false);
  private readonly label = signal<string | undefined>(undefined);
  private readonly childSize = signal<TuiSizeS | TuiSizeL | undefined>(
    undefined,
  );

  readonly open = computed(() => this.ready() && this.childActive());
  readonly options = computed(() => ({
    size: this.childSize() ?? this.size(),
    dismissible: this.dismissible,
    label: this.label(),
  }));

  constructor() {
    afterNextRender(() => this.ready.set(true));
    this.trackTrigger();
    this.update();
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => this.update());
  }

  /** Called with the component the child route rendered. */
  activated(content: unknown) {
    this.content = content;
    this.activate.emit(content);
  }

  // Capture on the document runs before Taiga's own document listeners, which
  // decide on mouseup; the window's bubbling mouseup runs after them and
  // forgets the press, so a later close request (a back gesture) counts as Esc.
  private trackTrigger() {
    const doc = inject(DOCUMENT);
    const win = doc.defaultView;
    const pointer = () => {
      this.trigger = "pointer";
    };
    const release = () => {
      this.trigger = null;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        this.trigger = "escape";
      }
    };
    doc.addEventListener("mousedown", pointer, true);
    doc.addEventListener("keydown", key, true);
    win?.addEventListener("mouseup", release);
    inject(DestroyRef).onDestroy(() => {
      doc.removeEventListener("mousedown", pointer, true);
      doc.removeEventListener("keydown", key, true);
      win?.removeEventListener("mouseup", release);
    });
  }

  private update() {
    // on a navigation from another page the router creates the host before the
    // child gets its snapshot; NavigationEnd then updates again (#1105)
    const active = !!this.route.firstChild?.snapshot;
    this.childActive.set(active);
    this.label.set(active ? dialogLabel(this.route) : undefined);
    this.childSize.set(active ? dialogSize(this.route) : undefined);
  }

  close() {
    const keep = this.keepQuery();
    if (Array.isArray(keep)) {
      const query = this.route.snapshot.queryParamMap;
      this.router.navigate(["./"], {
        relativeTo: this.route,
        queryParams: Object.fromEntries(
          keep
            .filter((name) => query.has(name))
            .map((name) => [name, query.getAll(name)]),
        ),
      });
      return;
    }
    this.router.navigate(["./"], {
      relativeTo: this.route,
      queryParamsHandling: keep ? "preserve" : null,
    });
  }
}
