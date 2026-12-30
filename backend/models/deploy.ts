import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { Pipeline } from "models/pipeline";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { Project } from "./project";
import { DeployTests } from "./test-gate";
import { User } from "./user";

/**
 * One version of a Deploy (ADR 0023): a frozen copy of a Project at a Deploy
 * address. Versions are kept and never change; the address points to its
 * current one, which the live copy in Redis mirrors. `_id` is the version's
 * own id, not its address.
 */
export class Deploy {
  @Expose()
  @Type(() => String)
  _id!: string;

  // numbered per address from 1; a number is never reused, even after a delete
  @Expose()
  @Type(() => Number)
  version!: number;

  // whether the address points to this version, since when and who made it
  // current; set on list rows only, never stored with the version
  @Expose()
  @Type(() => Boolean)
  current?: boolean;

  @Expose()
  @Type(() => Date)
  currentSince?: Date;

  @Expose()
  @Type(() => User)
  currentBy?: User;

  @Expose()
  @Type(() => Date)
  deployedAt!: Date;

  // who deployed or published it; absent on Deploys frozen before #751
  @Expose()
  @Type(() => User)
  deployedBy?: User;

  // who prepared the Draft it was published from, and when (#751)
  @Expose()
  @Type(() => User)
  draftedBy?: User;

  @Expose()
  @Type(() => Date)
  draftedAt?: Date;

  @Expose()
  @Type(() => String)
  prefix!: string;

  @Expose()
  @Type(() => String)
  slug!: string;

  // absent on Deploys frozen before it was asked for
  @Expose()
  @Type(() => String)
  whatIsChanged?: string;

  /**
   * Set when frozen: a caller must send every required input, which neither
   * its default nor the frozen request fills (ADR 0037). Absent on Deploys
   * frozen before, which still fill it.
   */
  @Expose()
  @Type(() => Boolean)
  strictInputs?: boolean;

  @Expose()
  @Type(() => Pipeline)
  pipeline!: Pipeline;

  @Expose()
  @Type(() => LaunchRequest)
  launchRequest!: LaunchRequest;

  @Expose()
  @Type(() => Environment)
  environment!: Environment;

  @Expose()
  @Type(() => Project)
  project!: Project;

  // what the Project's tests said when a Draft became this version (ADR
  // 0040); none for a Project without Test Cases
  @Expose()
  @Type(() => DeployTests)
  tests?: DeployTests;

  constructor(defs: Partial<Deploy> = {}) {
    assign(this, defs);
  }
}
