import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { Pipeline } from "models/pipeline";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { Project } from "./project";
import { RunScope } from "./run-scope";
import { User } from "./user";

/**
 * A Deploy prepared but not published (#751, ADR 0020): a frozen copy of a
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
  @Type(() => RunScope)
  scope!: RunScope;

  @Expose()
  @Type(() => Project)
  project!: Project;

  constructor(defs: Partial<DeployDraft> = {}) {
    assign(this, defs);
  }
}
