import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import { Pipeline } from "src/models/pipeline";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { DeployTests } from "./test-gate";
import { User } from "./user";

/**
 * One version of a Deploy (ADR 0023): `_id` is the version's own id, not its
 * address. The address answers with its current version.
 */
export class Deploy {
  @Expose()
  @Type(() => String)
  _id!: string;

  // numbered per address from 1, never reused
  @Expose()
  @Type(() => Number)
  version!: number;

  // in the Project's list of versions: whether the address answers with it,
  // and, for the current one, since when and who made it current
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

  // who deployed or published it, and who drafted it (ADR 0021)
  @Expose()
  @Type(() => User)
  deployedBy?: User;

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

  // absent on Deploys made before it was asked for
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

  /**
   * What the Project's tests said when a Draft became this version (ADR
   * 0040); none for a Project without Test Cases.
   */
  @Expose()
  @Type(() => DeployTests)
  tests?: DeployTests;

  constructor(defs: Partial<Deploy> = {}) {
    assign(this, defs);
  }
}
