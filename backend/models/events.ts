import {
  Expose,
  objectsMapTransformer,
  Transform,
  Type,
} from "utils/transform";
import assign from "lodash/assign";
import { InterruptCause } from "./interrupt-cause";
import { LaunchArtefact, LaunchInput } from "./launch";
import { LaunchRunStatus } from "./launch-run";

export class PipelineEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  node: string;
}

export class HeartbeatEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => Date)
  heartbeat: Date;
}

export class SetLaunchInputsEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Transform(objectsMapTransformer(LaunchInput))
  inputs!: Map<string, LaunchInput>;

  constructor(defs: Partial<SetLaunchInputsEvent> = {}) {
    assign(this, defs);
  }
}

export class SetLaunchOutputEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  id: string;

  @Expose()
  @Type(() => LaunchArtefact)
  output: LaunchArtefact;

  constructor(defs: Partial<SetLaunchOutputEvent> = {}) {
    assign(this, defs);
  }
}

export class SetLaunchErrorsEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  errors: string[];

  constructor(defs: Partial<SetLaunchErrorsEvent>) {
    assign(this, defs);
  }
}

// A Launch ended with this status: sent to its user's room once, when its run
// is recorded, whether or not the Launch notifies.
export class LaunchEndedEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  status: LaunchRunStatus;

  // why it was interrupted, with the status `interrupted` when it is known
  @Expose()
  @Type(() => String)
  interruptCause?: InterruptCause;

  constructor(defs: Partial<LaunchEndedEvent>) {
    assign(this, defs);
  }
}

// A scoped Launch started: run_launch let it through its scope. Sent to its
// launch room once, whatever its options, so an open page moves its clock
// from `launchedAt` to `startedAt` (#1036).
export class LaunchStartedEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => Date)
  startedAt: Date;

  constructor(defs: Partial<LaunchStartedEvent>) {
    assign(this, defs);
  }
}

export class PackageUpdatedEvent {
  @Expose()
  @Type(() => String)
  nodePackage: string;

  constructor(defs: Partial<PackageUpdatedEvent>) {
    assign(this, defs);
  }
}
