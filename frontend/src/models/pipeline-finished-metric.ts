import { Expose, Transform, Type } from "class-transformer";
import "reflect-metadata";
import { utcDateTransformer } from "../transformers/date";

export class PipelineFinishedMetric {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Transform(utcDateTransformer())
  finishedAt: Date;

  @Expose()
  @Type(() => Number)
  fromStart: number;
}
