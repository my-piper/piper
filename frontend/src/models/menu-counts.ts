import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";

/** The numbers the main menu shows (`GET /api/me/counts`). */
export class MenuCounts {
  /** Projects the user may open. */
  @Expose()
  @Type(() => Number)
  projects!: number;

  /** Deploy Drafts awaiting publish across every Project; for admins only. */
  @Expose()
  @Type(() => Number)
  drafts?: number;

  constructor(defs: Partial<MenuCounts> = {}) {
    assign(this, defs);
  }
}
