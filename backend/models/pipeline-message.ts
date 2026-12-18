import {
  clickhouseDateTransformer,
  Expose,
  Transform,
  Type,
} from "utils/transform";
import assign from "lodash/assign";

export class PipelineMessage {
  @Expose()
  @Transform(clickhouseDateTransformer("DateTime"))
  createdAt: Date;

  @Expose()
  @Type(() => String)
  project: string;

  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  type: string;

  @Expose()
  @Type(() => String)
  message: string;

  constructor(defs: Partial<PipelineMessage> = {}) {
    assign(this, defs);
  }
}

/**
 * A Pipeline Message as a page of `GET /api/pipeline-messages` lists it, with
 * the opaque `cursor` that reads the messages after it (ADR 0028). Not in the
 * stream: the cursor depends on the page, not on the message.
 */
export class ListedPipelineMessage extends PipelineMessage {
  @Expose()
  @Type(() => String)
  cursor: string;

  constructor(defs: Partial<ListedPipelineMessage> = {}) {
    super();
    assign(this, defs);
  }
}
