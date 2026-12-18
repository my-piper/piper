import { Expose, Transform, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";
import { utcDateTransformer } from "src/transformers/date";

export class PipelineMessagesFilter {
  @Expose()
  @Type(() => String)
  launch?: string;

  @Expose()
  @Type(() => String)
  project?: string;

  /** The `cursor` of the last message of the page before. */
  @Expose()
  @Type(() => String)
  cursor?: string;

  /** The page size (ADR 0028). */
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<PipelineMessagesFilter> = {}) {
    assign(this, defs);
  }
}

export class PipelineMessage {
  @Expose()
  @Transform(utcDateTransformer())
  createdAt: Date;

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

  /** Opaque: reads the messages after this one (ADR 0028). */
  @Expose()
  @Type(() => String)
  cursor: string;
}
