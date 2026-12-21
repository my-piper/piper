import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";
import { PipelineEventType } from "src/types/pipeline";
import type { InterruptCause } from "./interrupt-cause";
import { LaunchArtefact, LaunchInput } from "./launch";
import type { LaunchRunStatus } from "./launch-run";

export class PipelineEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  event: PipelineEventType;

  constructor(defs: Partial<PipelineEvent> = {}) {
    assign(this, defs);
  }
}

export class SetLaunchInputsEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => LaunchInput)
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

  constructor(defs: Partial<SetLaunchErrorsEvent> = {}) {
    assign(this, defs);
  }
}

/** A Launch ended: sent to its user's room once, whatever its options. */
export class LaunchEndedEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  status: LaunchRunStatus;

  /** Why it was interrupted, when the backend knows. */
  @Expose()
  @Type(() => String)
  interruptCause?: InterruptCause;

  constructor(defs: Partial<LaunchEndedEvent> = {}) {
    assign(this, defs);
  }
}

/**
 * A Launch that waited in its scope started: sent to its launch room once,
 * whatever its options (backend `launching.kick`, #1036).
 */
export class LaunchStartedEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => Date)
  startedAt: Date;

  constructor(defs: Partial<LaunchStartedEvent> = {}) {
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

export class LaunchEvent {
  @Expose()
  @Type(() => String)
  launch: string;
}

export class HeartbeatEvent {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => Date)
  heartbeat: Date;
}
