import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { Pipeline } from "models/pipeline";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { Project } from "./project";
import { DraftTests } from "./test-gate";
import { User } from "./user";

/**
 * A Deploy prepared but not published (#751, ADR 0021): a frozen copy of a
 * Project at a Deploy address with what it changes. It is never live: only
 * the web app can test it, and publishing turns it into the Deploy at its
 * address. An address holds at most one Draft; its `_id` is the address's
 * `deployId`.
 */
export class DeployDraft {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  prefix!: string | null;

  @Expose()
  @Type(() => String)
  slug!: string;

  @Expose()
  @Type(() => String)
  whatIsChanged!: string;

  @Expose()
  @Type(() => User)
  draftedBy!: User;

  @Expose()
  @Type(() => Date)
  draftedAt!: Date;

  // whether its address has a current Deploy; set on the Project's list rows
  // only, never stored with the Draft
  @Expose()
  @Type(() => Boolean)
  deployed?: boolean;

  // what the Project's Test Cases say about it (ADR 0040); none when the
  // Project has no cases. Set on answers only, never stored with the Draft
  @Expose()
  @Type(() => DraftTests)
  tests?: DraftTests;

  /**
   * Set when frozen: a caller must send every required input, which neither
   * its default nor the frozen request fills (ADR 0037). Absent on Drafts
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

  constructor(defs: Partial<DeployDraft> = {}) {
    assign(this, defs);
  }
}
