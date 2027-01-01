import { Observable, Subject } from "rxjs";
import { UI } from "src/consts/ui";
import { Arrange } from "src/models/arrange";
import { Layout, LayoutGroup, Pipeline } from "src/models/pipeline";
import { Point } from "src/types/point";
import { canvasItem } from "src/utils/canvas-selection";
import {
  frameAround,
  GROUP_MIN,
  GroupColor,
  groupMembers,
} from "src/utils/groups";
import { toInstance } from "src/utils/models";
import { MULTILINE_ROWS, nodeBox } from "src/utils/node-layout";
import { sid } from "src/utils/string";

/** A group held by its bar or its corner; distances are from where it was. */
export type GroupDrag = {
  to(dx: number, dy: number): void;
  release(): void;
};

/**
 * Edits how a Pipeline lies on the canvas: where its items are, their sizes
 * and colors, and its groups. What is the default is stored as nothing, like
 * in Pipelines from before these settings.
 *
 * A drag changes the Pipeline at each step (`moved`, to redraw) and ends with
 * one `changed`, as every other edit does; the owner turns that into a save.
 * Who may arrange or edit is the owner's to check.
 */
export class CanvasLayout {
  private readonly moves = new Subject<void>();
  private readonly changes = new Subject<void>();

  /** Emits at each step of a drag. */
  readonly moved: Observable<void> = this.moves.asObservable();
  /** Emits once after every finished edit. */
  readonly changed: Observable<void> = this.changes.asObservable();

  /** Where the Pipeline Input being resized was before. */
  private gripOrigin: { id: string; x: number; y: number } | null = null;

  constructor(private readonly pipeline: Pipeline) {}

  /** Moves the item `key` to a point, and the items `along` as far with it. */
  moveItem(
    key: string,
    { x, y }: Point,
    along: Iterable<string>,
    done: boolean,
  ) {
    const arrange = canvasItem(this.pipeline, key)?.arrange;
    if (!arrange) {
      return;
    }
    const [dx, dy] = [x - arrange.x, y - arrange.y];
    Object.assign(arrange, { x, y });
    for (const other of along) {
      const position =
        other !== key ? canvasItem(this.pipeline, other)?.arrange : null;
      if (position) {
        position.x += dx;
        position.y += dy;
      }
    }
    this.emit(done);
  }

  /** A Node's width (#321, #855). */
  setNodeWidth(id: string, width: number, done: boolean) {
    this.setWidth(
      this.pipeline.nodes.get(id),
      width === UI.node.width ? undefined : width,
      done,
    );
  }

  /**
   * The rows of a Node's multi-line widget (#670). The record is replaced,
   * not changed: its plain copy shares it.
   */
  setNodeRows(id: string, input: string, rows: number, done: boolean) {
    const node = this.pipeline.nodes.get(id);
    if (!node) {
      return;
    }
    const arrange = arrangeOf(node);
    const { [input]: _, ...others } = arrange.rows ?? {};
    const next =
      rows === MULTILINE_ROWS.min ? others : { ...others, [input]: rows };
    arrange.rows = Object.keys(next).length > 0 ? next : undefined;
    this.emit(done);
  }

  /** Collapses a Node to its title bar, or expands it (#320). */
  setCollapsed(id: string, collapsed: boolean) {
    const node = this.pipeline.nodes.get(id);
    if (node) {
      arrangeOf(node).collapsed = collapsed || undefined;
      this.emit(true);
    }
  }

  /** Tints a Node's title bar (#337); gray takes the tint off. */
  setNodeColor(id: string, color: GroupColor) {
    const node = this.pipeline.nodes.get(id);
    if (node) {
      arrangeOf(node).color = color === "gray" ? undefined : color;
      this.emit(true);
    }
  }

  /**
   * A Pipeline Input's width and editor height (#629, #669, #839); `null`s go
   * back to the size of its content. The input is placed by its port, the
   * middle of its right side: it moves by what the box has `grown` since the
   * drag began, so its top-left corner stays where it is.
   */
  setInputSize(
    id: string,
    { width, height }: { width: number | null; height: number | null },
    done: boolean,
    grown?: Point,
  ) {
    const input = this.pipeline.inputs?.get(id);
    if (!input) {
      return;
    }
    const arrange = arrangeOf(input);
    arrange.h = height ?? undefined;
    if (grown) {
      if (this.gripOrigin?.id !== id) {
        this.gripOrigin = { id, x: arrange.x, y: arrange.y };
      }
      arrange.x = this.gripOrigin.x + grown.x;
      arrange.y = this.gripOrigin.y + grown.y / 2;
    }
    if (done) {
      this.gripOrigin = null;
    }
    this.setWidth(input, width ?? undefined, done);
  }

  /** An output's width (#525, #855); `null` goes back to its title's size. */
  setOutputWidth(id: string, width: number | null, done: boolean) {
    this.setWidth(this.pipeline.outputs?.get(id), width ?? undefined, done);
  }

  /** Wraps Nodes in a new group (#330) and returns its id; null for none. */
  group(nodes: string[]): string | null {
    const frame = this.frameOf(nodes);
    if (!frame) {
      return null;
    }
    const id = `group_${sid(6)}`;
    this.pipeline.layout ??= new Layout();
    this.pipeline.layout.groups ??= new Map();
    this.pipeline.layout.groups.set(
      id,
      toInstance({ title: "Group", ...frame }, LayoutGroup),
    );
    this.emit(true);
    return id;
  }

  /** The Nodes a group's frame holds now (#329). */
  groupNodes(id: string): string[] {
    const group = this.groupOf(id);
    return group ? groupMembers(this.pipeline, group) : [];
  }

  /**
   * Takes a group by its bar, to move it with the Nodes it holds now, or by
   * its corner, to resize its frame: Nodes then in it belong to it.
   */
  dragGroup(id: string, mode: "move" | "resize"): GroupDrag | null {
    const group = this.groupOf(id);
    if (!group) {
      return null;
    }
    const { x, y, w, h } = group;
    const members =
      mode === "move"
        ? this.groupNodes(id).map((node) => {
            const { arrange } = this.pipeline.nodes.get(node);
            return { arrange, x: arrange.x, y: arrange.y };
          })
        : [];
    let dragged = false;
    return {
      to: (dx, dy) => {
        dragged ||= dx !== 0 || dy !== 0;
        if (mode === "move") {
          Object.assign(group, { x: x + dx, y: y + dy });
          for (const m of members) {
            Object.assign(m.arrange, { x: m.x + dx, y: m.y + dy });
          }
        } else {
          group.w = Math.max(GROUP_MIN.w, w + dx);
          group.h = Math.max(GROUP_MIN.h, h + dy);
        }
        this.emit(false);
      },
      release: () => {
        if (dragged) {
          this.emit(true);
        }
      },
    };
  }

  setGroupColor(id: string, color: GroupColor) {
    const group = this.groupOf(id);
    if (group) {
      group.color = color === "gray" ? undefined : color;
      this.emit(true);
    }
  }

  /** A blank title keeps the old one. */
  renameGroup(id: string, title: string) {
    const group = this.groupOf(id);
    const next = title.trim();
    if (group && next && next !== group.title) {
      group.title = next;
      this.emit(true);
    }
  }

  /** Fits a group's frame to the Nodes it holds; an empty one stays. */
  fitGroup(id: string) {
    const frame = this.frameOf(this.groupNodes(id));
    if (frame) {
      Object.assign(this.groupOf(id), frame);
      this.emit(true);
    }
  }

  /** Removes the frame and keeps its Nodes. */
  ungroup(id: string) {
    if (this.pipeline.layout?.groups?.delete(id)) {
      this.emit(true);
    }
  }

  private groupOf(id: string): LayoutGroup | undefined {
    return this.pipeline.layout?.groups?.get(id);
  }

  private frameOf(nodes: string[]) {
    return frameAround(nodes.map((id) => nodeBox(this.pipeline.nodes.get(id))));
  }

  private setWidth(
    item: { arrange: Arrange } | undefined,
    width: number | undefined,
    done: boolean,
  ) {
    if (item) {
      arrangeOf(item).w = width;
      this.emit(done);
    }
  }

  private emit(done: boolean) {
    (done ? this.changes : this.moves).next();
  }
}

function arrangeOf(item: { arrange: Arrange }): Arrange {
  return (item.arrange ??= new Arrange({ x: 0, y: 0 }));
}
