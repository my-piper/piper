import { UI } from "src/consts/ui";
import { Node, NodeInput } from "src/models/node";
import { Box } from "src/types/box";

/** The title bar's centre from the node's top (below its 1px border). */
const TITLE_CENTRE = 1 + UI.node.title / 2;

/**
 * Widget rows a multi-line text input takes (#306, #670): 3 unless its grip
 * stored another count in `arrange.rows`, from 3 to 30.
 */
export const MULTILINE_ROWS = { min: 3, max: 30 };

/** A stored or dragged row count held to the multi-line range. */
function clampRows(rows: number | undefined): number {
  const { min, max } = MULTILINE_ROWS;
  if (typeof rows !== "number" || !Number.isFinite(rows)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(rows)));
}

/** A dragged multi-line widget height in px as whole rows, held to the range. */
export function snapRows(height: number): number {
  return clampRows(height / UI.node.input.height);
}

/** A multi-line widget's rows being dragged, before the canvas stores them. */
export type RowsOverride = { input: string; rows: number };

export type WidgetKind = "number" | "text" | "choice" | "switch";

export type InputRow = {
  id: string;
  input: NodeInput;
  /** Centre of the input's socket, from the node's top edge. */
  y: number;
};

export type WidgetRow = InputRow & { kind: WidgetKind; rows: number };

export type NodeLayout = {
  /** Featured inputs drawn as socket rows, in order. */
  sockets: InputRow[];
  /** Featured inputs edited on the node body, under the socket rows. */
  widgets: WidgetRow[];
  /** The node's height down to the end of its widget rows. */
  height: number;
};

/** The widget an input gets on the node body, or null for a plain socket. */
export function widgetKind(input: NodeInput): WidgetKind | null {
  if (!input.featured) {
    return null;
  }
  if (input.enum?.length > 0) {
    return "choice";
  }
  switch (input.type) {
    case "integer":
    case "float":
      return "number";
    case "string":
      return "text";
    case "boolean":
      return "switch";
    default:
      return null;
  }
}

/**
 * Where a node's featured inputs sit (docs/design.md, #305): socket rows
 * first, as many as the larger of socket inputs and outputs, then one
 * widget row per widget input (a multi-line text takes three, or the rows
 * stored for it in `arrange.rows`, #670; `override` is one being dragged,
 * and wires don't change them). Every row is
 * UI.node.input.height tall; offsets count the node's 1px border, its title
 * bar and the ports' padding, so wires meet the socket centres.
 */
export function nodeLayout(
  node: Node,
  override: RowsOverride | null = null,
): NodeLayout {
  // Collapsed (#320): only the title bar; every socket sits at its centre.
  if (node.arrange?.collapsed) {
    return { sockets: [], widgets: [], height: TITLE_CENTRE * 2 };
  }
  const row = UI.node.input.height;
  const top = 1 + UI.node.title + UI.node.padding;
  const sockets: InputRow[] = [];
  const pending: Omit<WidgetRow, "y">[] = [];
  for (const g of node.render.inputs) {
    for (const { id, input } of g.group.inputs) {
      if (!input.featured) {
        continue;
      }
      const kind = widgetKind(input);
      if (kind) {
        const rows =
          kind === "text" && input.multiline
            ? clampRows(
                override?.input === id
                  ? override.rows
                  : node.arrange?.rows?.[id],
              )
            : 1;
        pending.push({ id, input, kind, rows });
      } else {
        sockets.push({ id, input, y: top + sockets.length * row + row / 2 });
      }
    }
  }
  const socketRows = Math.max(sockets.length, node.outputs?.size ?? 0);
  const widgetsTop = top + socketRows * row + UI.node.padding;
  let used = 0;
  const widgets = pending.map((w) => {
    const placed = { ...w, y: widgetsTop + used * row + row / 2 };
    used += w.rows;
    return placed;
  });
  const height =
    widgetsTop + used * row + (widgets.length > 0 ? UI.node.padding : 0);
  return { sockets, widgets, height };
}

/**
 * A node's box on the canvas (#397): its arrange corner, its width (the
 * default when unset) and the height of its layout. Groups, Group fit and
 * the minimap all use it; run-time extras under the layout (an error, output
 * previews) are not part of it.
 */
export function nodeBox(node: Node): Box {
  return { ...nodeTop(node), h: nodeLayout(node).height };
}

/**
 * A node's box without its height: corner and width, as `nodeBox` has them.
 * Cheap enough for checks that run on every change detection.
 */
export function nodeTop(node: Node): Omit<Box, "h"> {
  return {
    x: node.arrange?.x ?? 0,
    y: node.arrange?.y ?? 0,
    w: node.arrange?.w || UI.node.width,
  };
}

/** The socket centre of `input` from the node's top, or of the title bar. */
export function inputOffset(node: Node, input: string): number {
  const { sockets, widgets } = nodeLayout(node);
  const found = [...sockets, ...widgets].find(({ id }) => id === input);
  return found?.y ?? TITLE_CENTRE;
}

/**
 * The socket centre of `output` from the node's top: outputs are socket rows
 * in key order; on a collapsed node, the title bar's centre.
 */
export function outputOffset(node: Node, output: string): number {
  const keys = [...(node.outputs?.keys() ?? [])].sort();
  const index = keys.indexOf(output);
  if (node.arrange?.collapsed || index < 0) {
    return TITLE_CENTRE;
  }
  const row = UI.node.input.height;
  return 1 + UI.node.title + UI.node.padding + index * row + row / 2;
}

/** Node widths (#321): 160 to 640 px, in steps of 20. */
export const NODE_WIDTH = { min: 160, max: 640, step: 20 };

/**
 * The narrowest width a canvas input can be dragged to, by type (#857): a
 * toggle, a number or a preview needs less room than a text field. Types
 * not listed keep the node minimum.
 */
export const INPUT_MIN_WIDTH: Partial<Record<string, number>> = {
  boolean: 120,
  integer: 120,
  float: 120,
  image: 120,
  "image[]": 120,
  video: 120,
  audio: 120,
};

/**
 * The narrowest width a pipeline output can be dragged to (#870, #876): it
 * holds a title and, on the editable canvas, its Launch Thumbnail toggle and
 * Delete (#1133), whatever its type; 128 still shows a few letters.
 */
export const OUTPUT_MIN_WIDTH = 128;

/** A canvas input's narrowest width for its type (#857). */
export function inputMinWidth(type: string): number {
  return INPUT_MIN_WIDTH[type] ?? NODE_WIDTH.min;
}

/** A dragged width snapped to the step and held to the range. */
export function snapWidth(width: number, min = NODE_WIDTH.min): number {
  const { max, step } = NODE_WIDTH;
  return Math.min(max, Math.max(min, Math.round(width / step) * step));
}

/** Heights of an inline JSON editor set on the canvas (#629): 80 to 800 px. */
export const EDITOR_HEIGHT = { min: 80, max: 800, step: 20 };

/** A dragged editor height snapped to the step and held to the range. */
export function snapHeight(height: number): number {
  const { min, max, step } = EDITOR_HEIGHT;
  return Math.min(max, Math.max(min, Math.round(height / step) * step));
}
