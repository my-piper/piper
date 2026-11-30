import { Expose, Transform, Type } from "class-transformer";
import { utcDateTransformer } from "src/transformers/date";

export class NodeJob {
  @Expose()
  @Type(() => Number)
  id?: number;

  @Expose()
  @Type(() => Number)
  maxAttempts?: number;

  @Expose()
  @Type(() => Number)
  attemptsMade?: number;

  @Expose()
  @Transform(utcDateTransformer())
  createdAt?: Date;

  @Expose()
  @Transform(utcDateTransformer())
  processedAt?: Date;

  @Expose()
  @Transform(utcDateTransformer())
  finishedAt?: Date;

  @Expose()
  @Type(() => String)
  result?: string;
}
