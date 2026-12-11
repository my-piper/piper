import { Expose, Type, Transform } from "class-transformer";
import { objectTransformer } from "src/transformers/object";
import assign from "lodash/assign";

export class Arrange {
  @Expose()
  @Type(() => Number)
  x!: number;

  @Expose()
  @Type(() => Number)
  y!: number;

  /** A canvas box's width in px (160–640; a pipeline input from 120, an output from 100); absent: it fits its content. */
  @Expose()
  @Type(() => Number)
  w?: number;

  /** A canvas pipeline input's editor height in px (80–800): JSON, multiline text, string[]; absent: it fits the content. */
  @Expose()
  @Type(() => Number)
  h?: number;

  /**
   * Rows of a canvas node's multi-line text widgets by input id (3–30, #670);
   * an absent input takes the default 3. Replaced, never changed in place:
   * the record is shared with its plain copy.
   */
  @Expose()
  @Transform(objectTransformer)
  rows?: Record<string, number>;

  /** A canvas node shown as its title bar only. */
  @Expose()
  @Type(() => Boolean)
  collapsed?: boolean;

  /** A canvas node's tint, from the group palette (gray is no tint). */
  @Expose()
  @Type(() => String)
  color?: "gray" | "blue" | "green" | "amber" | "red" | "violet";

  constructor(defs: Partial<Arrange> = {}) {
    assign(this, defs);
  }
}
