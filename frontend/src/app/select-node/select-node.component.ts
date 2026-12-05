import {
  AfterViewInit,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  linkedSignal,
  OnInit,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { debounceTime, delay, finalize, map } from "rxjs";
import { DisplayError } from "src/models/errors";
import { DeployNode } from "src/models/deploy-node";
import { Node, NodesFilter } from "src/models/node";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { deployItem, deployRef, matchDeploys } from "src/utils/deploy-node";
import { groupNodes, NodeGroup } from "src/utils/node-groups";
import {
  TuiButton,
  TuiNotification,
  TuiDropdown,
  TuiInput,
} from "@taiga-ui/core";
import { DrawerCloseComponent } from "../drawer-close/drawer-close.component";
import { TuiBadge, TuiChip, TuiSkeleton, TuiAccordion } from "@taiga-ui/kit";
import { DragCloneDirective } from "../../directives/drag-clone.directive";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { CanPipe } from "src/pipes/can";

const DEPLOYS_GROUP = "deploys";

@Component({
  selector: "app-select-node",
  templateUrl: "./select-node.component.html",
  styleUrls: ["./select-node.component.scss"],
  imports: [
    TuiButton,
    DrawerCloseComponent,
    ReactiveFormsModule,
    TuiBadge,
    DragCloneDirective,
    TuiChip,
    TuiSkeleton,
    I18nPipe,
    CanPipe,
    TuiNotification,
    TuiDropdown,
    TuiInput,
    TuiAccordion,
  ],
})
export class SelectNodeComponent implements OnInit, AfterViewInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);
  private readonly destroyRef = inject(DestroyRef);

  userRole = UserRole;
  languages = Languages;

  searchControl = this.fb.control<string>(null);
  form = this.fb.group({
    search: this.searchControl,
  });
  /** The search as typed, before the catalog request's debounce. */
  private readonly search = toSignal(this.searchControl.valueChanges, {
    initialValue: this.searchControl.value,
  });

  readonly loading = signal(false);
  readonly error = signal<DisplayError | null>(null);

  /** The catalog's answer to the last search, grouped by category. */
  private readonly found = signal<{ search: string; groups: NodeGroup[] }>({
    search: "",
    groups: [],
  });
  /** The user's own Deploys, listed as a group after the catalog. */
  private readonly deploys = signal<Node[]>([]);

  readonly groups = computed(() => {
    const { groups } = this.found();
    return [
      ...groups,
      {
        id: DEPLOYS_GROUP,
        title: $localize`:@@label.deploys:Deploys`,
        // Deploys are filtered locally with the current search: no
        // request to wait for
        nodes: matchDeploys(this.deploys(), this.search() ?? ""),
      },
    ].filter(({ nodes }) => nodes.length > 0);
  });

  /** Chip appearance of the catalog tags that mark a node's price. */
  tagAppearances: Record<string, string> = {
    free: "positive",
    cheap: "warning",
  };
  /**
   * Ids of the groups the user has open; every group opens while searching,
   * and a lone group opens on its own.
   */
  readonly openGroups = linkedSignal({
    source: this.found,
    // Deploys arriving later don't reset what the user opened
    computation: ({ search }) => {
      const listed = untracked(this.groups).map(({ id }) => id);
      return search || listed.length === 1
        ? new Set(listed)
        : new Set<string>();
    },
  });

  readonly searchInput =
    viewChild.required<ElementRef<HTMLInputElement>>("searchInput");

  ngOnInit() {
    this.load();
    this.loadDeploys();

    this.searchControl.valueChanges
      .pipe(debounceTime(500), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  ngAfterViewInit() {
    this.searchInput().nativeElement.focus();
  }

  private load() {
    this.loading.set(true);

    const { search } = this.form.getRawValue();

    this.http
      .get(
        "nodes",
        toPlain(
          mapTo(
            {
              ...(search ? { search } : {}),
            },
            NodesFilter,
          ),
        ),
      )
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.loading.set(false)),
        map((arr) => (arr as object[]).map((e) => toInstance(e, Node))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (nodes) =>
          this.found.set({ search: search ?? "", groups: groupNodes(nodes) }),
        error: (err) => this.error.set(err),
      });
  }

  private loadDeploys() {
    this.http
      .get("me/deploys")
      .pipe(
        map((arr) =>
          (arr as object[])
            .map((e) => toInstance(e, DeployNode))
            .map((d) => deployItem(d, d.title)),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (deploys) => this.deploys.set(deploys),
        // the catalog stays usable without them
        error: () => this.deploys.set([]),
      });
  }

  readonly deployRef = deployRef;

  /** What dragging a palette item drops on the canvas. */
  dragPayload(node: Node) {
    return node.deploy ? { deploy: node.deploy } : { node: node._id };
  }

  setOpen(group: string, open: boolean) {
    this.openGroups.update((current) => {
      const groups = new Set(current);
      if (open) {
        groups.add(group);
      } else {
        groups.delete(group);
      }
      return groups;
    });
  }
}
