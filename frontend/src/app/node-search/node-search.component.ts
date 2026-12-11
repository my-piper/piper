import {
  afterNextRender,
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  viewChild,
} from "@angular/core";
import { rxResource, toSignal } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { catchError, map, of } from "rxjs";
import { DisplayError } from "src/models/errors";
import { DeployNode } from "src/models/deploy-node";
import { Node, NodeDeploy, NodesFilter } from "src/models/node";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { HttpService } from "src/services/http.service";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { groupNodes } from "src/utils/node-groups";
import { deployItem, isDeployNode, matchDeploys } from "src/utils/deploy-node";
import { rankNodes, recentNodes, rememberNode } from "src/utils/node-search";
import { TuiDropdown, TuiInput } from "@taiga-ui/core";
import { TuiSkeleton } from "@taiga-ui/kit";
import { I18nPipe } from "src/pipes/i18n.pipe";

const BEST_MATCH_LIMIT = 50;

type Section = { id: string; title: string; nodes: Node[]; offset: number };

/** What was picked: a catalog node by id, or a Deploy to run as a node. */
export type NodePick = { node: string } | { deploy: NodeDeploy };

/**
 * The node search popover of the canvas (double-click, or a wire dropped on
 * empty canvas): ranked search over the catalog, recent nodes and categories,
 * driven from the keyboard.
 */
@Component({
  selector: "app-node-search",
  host: {
    "(document:mousedown)": "outside($event)",
  },
  templateUrl: "./node-search.component.html",
  styleUrls: ["./node-search.component.scss"],
  imports: [ReactiveFormsModule, TuiSkeleton, I18nPipe, TuiDropdown, TuiInput],
})
export class NodeSearchComponent implements AfterViewInit {
  private readonly http = inject(HttpService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly language = inject(CURRENT_LANGUAGE);
  private readonly injector = inject(Injector);

  /** Input types of the dropped wire: only nodes that accept one of them. */
  readonly accepts = input<string[] | null>(null);

  /** A node was chosen; `keepOpen` when it was added with Shift + Enter. */
  readonly picked = output<{
    pick: NodePick;
    keepOpen: boolean;
  }>();

  readonly closed = output<void>();

  readonly field = viewChild.required<ElementRef<HTMLInputElement>>("field");

  readonly query = new FormControl("", { nonNullable: true });
  private readonly search = toSignal(this.query.valueChanges, {
    initialValue: this.query.value,
  });

  /** Whether a wire was dropped: it narrows the list to its input types. */
  private readonly filtered = computed(() => !!this.accepts()?.length);

  private readonly nodes = rxResource({
    params: () => ({ accepts: this.accepts() }),
    stream: ({ params: { accepts } }) =>
      this.http
        .get(
          "nodes",
          toPlain(
            mapTo(
              accepts?.length ? { accepts: accepts.join(",") } : {},
              NodesFilter,
            ),
          ),
        )
        .pipe(map((arr) => (arr as object[]).map((e) => toInstance(e, Node)))),
  });

  /** The user's own Deploys, offered when no wire was dropped. */
  private readonly ownDeploys = rxResource({
    // a dropped wire needs inputs of its type, which the list doesn't carry
    params: () => (this.filtered() ? undefined : {}),
    stream: () =>
      this.http.get("me/deploys").pipe(
        map((arr) =>
          (arr as object[])
            .map((e) => toInstance(e, DeployNode))
            .map((d) => deployItem(d, d.title)),
        ),
        // the catalog stays usable without them
        catchError(() => of([])),
      ),
  });

  readonly loading = this.nodes.isLoading;
  readonly error = computed(
    () => (this.nodes.error() as DisplayError | undefined) ?? null,
  );
  private readonly catalog = computed(() =>
    this.nodes.hasValue() ? this.nodes.value() : [],
  );
  private readonly deploys = computed(() =>
    this.ownDeploys.hasValue() ? this.ownDeploys.value() : [],
  );

  readonly sections = computed<Section[]>(() => {
    const query = this.search().trim();
    const catalog = this.catalog();
    const sections: Omit<Section, "offset">[] = [];
    if (query) {
      sections.push({
        id: "best",
        title: $localize`:@@label.best_match:Best match`,
        nodes: rankNodes(catalog, query, this.language).slice(
          0,
          BEST_MATCH_LIMIT,
        ),
      });
    } else {
      const byId = new Map(catalog.map((n) => [n._id, n]));
      const recent = recentNodes()
        .map((id) => byId.get(id))
        .filter(Boolean);
      if (recent.length > 0) {
        sections.push({
          id: "recent",
          title: $localize`:@@label.recent:Recent`,
          nodes: recent,
        });
      }
      sections.push(...groupNodes(catalog));
    }
    // a dropped wire needs inputs of its type, which the list doesn't carry
    if (!this.filtered()) {
      sections.push({
        id: "deploys",
        title: $localize`:@@label.deploys:Deploys`,
        nodes: matchDeploys(this.deploys(), query),
      });
    }
    let offset = 0;
    return sections
      .filter(({ nodes }) => nodes.length > 0)
      .map((s) => {
        const section = { ...s, offset };
        offset += s.nodes.length;
        return section;
      });
  });

  /** All listed nodes in display order; `active` indexes into it. */
  readonly items = computed(() =>
    this.sections().flatMap(({ nodes }) => nodes),
  );

  /** The highlighted item; back to the first whenever the list changes. */
  readonly active = linkedSignal({
    source: this.items,
    computation: () => 0,
  });

  ngAfterViewInit() {
    this.field().nativeElement.focus();
  }

  key(event: KeyboardEvent) {
    const items = this.items();
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (items.length > 0) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          this.active.update(
            (active) => (active + step + items.length) % items.length,
          );
          afterNextRender(
            () =>
              this.host.nativeElement
                .querySelector(".item.active")
                ?.scrollIntoView({ block: "nearest" }),
            { injector: this.injector },
          );
        }
        break;
      }
      case "Enter": {
        event.preventDefault();
        const node = items[this.active()];
        if (node) {
          this.pick(node, event.shiftKey);
        }
        break;
      }
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        this.closed.emit();
        break;
    }
  }

  pick(node: Node, keepOpen: boolean) {
    if (isDeployNode(node)) {
      this.picked.emit({ pick: { deploy: node.deploy }, keepOpen });
    } else {
      rememberNode(node._id);
      this.picked.emit({ pick: { node: node._id }, keepOpen });
    }
    if (keepOpen) {
      this.field().nativeElement.focus();
    }
  }

  outside(event: MouseEvent) {
    if (!this.host.nativeElement.contains(event.target as globalThis.Node)) {
      this.closed.emit();
    }
  }
}
