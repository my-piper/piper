import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";

/**
 * The hues an editor may give a Project/Pipeline tag by hand. The frontend
 * mirrors the list (`frontend/src/models/tag-color.ts`) and maps each name to
 * a hue in `src/styles/tags.scss`.
 */
export const TAG_COLORS = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "violet",
  "pink",
] as const;

export type TagColorName = (typeof TAG_COLORS)[number];

/**
 * A colour set by hand for one tag on the whole instance, keyed by the tag's
 * raw stored text. A tag with none keeps its automatic colour.
 */
export class TagColor {
  @Expose()
  @Type(() => String)
  tag!: string;

  /** `null` when an editor gave the tag back its automatic colour. */
  @Expose()
  @Type(() => String)
  color!: TagColorName | null;

  constructor(defs: Partial<TagColor> = {}) {
    assign(this, defs);
  }
}
