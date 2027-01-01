import { computed, signal } from "@angular/core";
import { Arrange } from "src/models/arrange";
import { Pipeline } from "src/models/pipeline";
import { Box } from "src/types/box";

/** What the canvas places and picks; a selection key is `<kind>:<id>`. */
export type ItemKind = "node" | "input" | "output";

export function itemKey(kind: ItemKind, id: string): string {
  return `${kind}:${id}`;
}

/** `node:<id>` → [`node`, `<id>`]; ids may contain colons. */
export function splitKey(key: string): [string, string] {
  const at = key.indexOf(":");
  return [key.slice(0, at), key.slice(at + 1)];
}

/** The Node, Pipeline Input or Pipeline Output a key names, if it exists. */
export function canvasItem(
  pipeline: Pipeline,
  key: string,
): { arrange?: Arrange } | undefined {
  const [kind, id] = splitKey(key);
  switch (kind) {
    case "node":
      return pipeline.nodes.get(id);
    case "input":
      return pipeline.inputs?.get(id);
    case "output":
      return pipeline.outputs?.get(id);
    default:
      return undefined;
  }
}

/** An item as drawn, in canvas px. */
export type DrawnItem = { key: string; box: Box };

/**
 * The Nodes, Pipeline Inputs and Pipeline Outputs picked on the canvas, by
 * key. They move, copy and are deleted together. `keys` changes only when
 * other items are picked, so what reads it is not drawn again for nothing.
 */
export class CanvasSelection {
  private readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly keys = this.picked.asReadonly();

  /** The selected Nodes' ids. */
  readonly nodes = computed<string[]>(() => {
    const { nodes } = this.pipeline();
    return [...this.picked()]
      .map(splitKey)
      .filter(([kind, id]) => kind === "node" && nodes.has(id))
      .map(([, id]) => id);
  });

  /** What was picked before the marquee being drawn. */
  private base: ReadonlySet<string> = new Set();

  constructor(private readonly pipeline: () => Pipeline) {}

  select(keys: Iterable<string>) {
    const next = new Set(keys);
    const now = this.picked();
    if (next.size !== now.size || [...next].some((key) => !now.has(key))) {
      this.picked.set(next);
    }
  }

  clear() {
    this.select([]);
  }

  toggle(key: string) {
    const keys = new Set(this.picked());
    if (!keys.delete(key)) {
      keys.add(key);
    }
    this.select(keys);
  }

  selectAll() {
    const { nodes, inputs, outputs } = this.pipeline();
    this.select([
      ...[...nodes.keys()].map((id) => itemKey("node", id)),
      ...[...(inputs?.keys() ?? [])].map((id) => itemKey("input", id)),
      ...[...(outputs?.keys() ?? [])].map((id) => itemKey("output", id)),
    ]);
  }

  /** A marquee starts: what it touches adds to what is picked now. */
  startArea() {
    this.base = this.picked();
  }

  /** Picks the items the marquee touches, and lets go of those it left. */
  selectArea(area: Box, items: Iterable<DrawnItem>) {
    const keys = new Set(this.base);
    for (const { key, box } of items) {
      if (overlap(area, box)) {
        keys.add(key);
      }
    }
    this.select(keys);
  }

  /** Lets go of the items an edit deleted. */
  dropGone() {
    const pipeline = this.pipeline();
    this.select([...this.picked()].filter((key) => canvasItem(pipeline, key)));
  }
}

/** Whether two boxes share an area; touching edges do not. */
function overlap(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
  );
}
