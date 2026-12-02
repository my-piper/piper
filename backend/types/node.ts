import { Expose, Transform, Type } from "utils/transform";
import { NodeProgress } from "models/node";
import { mapTransformer, objectTransformer } from "transformers/object";
import { Primitive } from "./primitive";

export type InputOptions = {
  required?: boolean;
};

export type OutputOptions = Record<string, never>;

export class RepeatNode {
  @Expose()
  @Transform(objectTransformer)
  state: object;

  @Expose()
  @Type(() => NodeProgress)
  progress?: NodeProgress;

  @Expose()
  @Type(() => Number)
  delay?: number;
}

export class ChildDeploy {
  @Expose()
  @Type(() => String)
  slug!: string;

  @Expose()
  @Type(() => String)
  prefix?: string;
}

export class ChildLaunchRequest {
  // the script's own name for this child, unique within the node
  @Expose()
  @Type(() => String)
  key!: string;

  @Expose()
  @Type(() => ChildDeploy)
  deploy!: ChildDeploy;

  // pipeline inputs, merged over the deploy's launch request
  @Expose()
  @Transform(objectTransformer)
  inputs?: object;

  // the pipeline outputs the caller awaits: the child finishes once they have
  // values; without them, once every output fed by a Flow has one
  @Expose()
  @Type(() => String)
  outputs?: string[];
}

export class LaunchChildrenNode {
  @Expose()
  @Type(() => ChildLaunchRequest)
  launches!: ChildLaunchRequest[];

  @Expose()
  @Type(() => Number)
  delay?: number;
}

export class ResetInputs {
  @Expose()
  @Type(() => String)
  inputs: string[];
}

export type NodeInputs = {
  [key: string]: Primitive | object;
};

export type NodeOutputs = Map<string, boolean | number | string | string[]>;

export class NextNode {
  @Expose()
  @Type(() => ResetInputs)
  reset!: ResetInputs;

  @Expose()
  @Type(() => String)
  behavior: "normal" | "loop" = "normal";

  @Expose()
  @Type(() => String)
  kicks: [];

  @Expose()
  @Transform(mapTransformer<Primitive>)
  outputs: NodeOutputs;

  @Expose()
  @Type(() => Number)
  delay: number = 1000;
}

export function Input(options: InputOptions = {}): PropertyDecorator {
  return function (target: any, propertyKey: string | symbol) {
    Reflect.defineMetadata("input", options, target, propertyKey);
  };
}

export function Output(options: OutputOptions = {}): PropertyDecorator {
  return function (target: any, propertyKey: string | symbol) {
    Reflect.defineMetadata("output", options, target, propertyKey);
  };
}

export type NodeReadiness = {
  inputs: {
    filled: string[];
  };
  ready: boolean;
};

export enum NodeJobResult {
  NODE_HAS_BEEN_PROCESSED_ALREADY = "NODE_HAS_BEEN_PROCESSED_ALREADY",
  LAUNCH_NOT_FOUND = "LAUNCH_NOT_FOUND",
  NODE_NOT_FOUND_IN_WORKFLOW = "NODE_NOT_FOUND_IN_WORKFLOW",
  NODE_INPUTS_NOT_READY_YET = "NODE_INPUTS_NOT_READY_YET",
  NODE_FLOWS_NOT_READY_YET = "NODE_FLOWS_NOT_READY_YET",
  HANDLER_FOR_NODE_WAS_NOT_DEFINED = "HANDLER_FOR_NODE_WAS_NOT_DEFINED",
  NODE_IS_PROCESSING_NOW_ALREADY = "NODE_IS_PROCESSING_NOW_ALREADY",
  // the Node repeats from another job, which reads this job's inputs (#622)
  NODE_REPEAT_PENDING = "NODE_REPEAT_PENDING",
  // the run lost the Node's processing lock and dropped its outcome
  NODE_LOCK_LOST = "NODE_LOCK_LOST",
  NODE_IS_GOING_TO_REPEAT = "NODE_IS_GOING_TO_REPEAT",
  NODE_PROCESSED = "NODE_PROCESSED",
  NODE_IN_NOT_INCLUSIVE = "NODE_IN_NOT_INCLUSIVE",
  LAUNCH_INTERRUPTED = "LAUNCH_INTERRUPTED",
}
