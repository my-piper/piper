import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";

/**
 * The hues an editor may give a Project/Pipeline tag by hand; mirrors
 * `backend/models/tag-color.ts`. `src/styles/tags.scss` maps each name to a
 * hue.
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

/** A colour set by hand for one tag, keyed by the tag's raw stored text. */
export class TagColor {
  @Expose()
  @Type(() => String)
  tag!: string;

  @Expose()
  @Type(() => String)
  color!: TagColorName | null;

  constructor(defs: Partial<TagColor> = {}) {
    assign(this, defs);
  }
}
