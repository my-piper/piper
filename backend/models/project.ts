import {
  Expose,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Max,
  Min,
  MinLength,
  Type,
} from "utils/transform";
import assign from "lodash/assign";
import { Deploy } from "./deploy";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { Pipeline } from "./pipeline";
import { ProjectScope } from "./project-scope";
import { User } from "./user";

/** The Team a Project is shared with; `name` is filled in when it is read. */
export class ProjectTeam {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  name?: string;

  constructor(defs: Partial<ProjectTeam> = {}) {
    assign(this, defs);
  }
}

/**
 * An admin's lock on a Project: while it is set only admins may deploy or
 * delete the Project (ADR 0019), delete its live Deploys (ADR 0038) or change
 * its Test Cases (ADR 0041). `createdBy` gets its name when it is read.
 */
export class ProjectLock {
  @Expose()
  @Type(() => User)
  createdBy!: User;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  constructor(defs: Partial<ProjectLock> = {}) {
    assign(this, defs);
  }
}

/**
 * Set on an Archived Project (ADR 0042): it is hidden from the Projects list
 * unless asked for, and calls of its Deploys are refused until it is
 * unarchived. `createdBy` gets its name when it is read.
 */
export class ProjectArchive {
  @Expose()
  @Type(() => User)
  createdBy!: User;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  constructor(defs: Partial<ProjectArchive> = {}) {
    assign(this, defs);
  }
}

/**
 * What the current user may do with a Project, worked out by the access
 * policy when it is read (ADR 0030); never stored. Each flag is the intent of
 * that name (`ProjectIntent` in `packages/access/projects.ts`) and follows the
 * Project's lock. An archived Project is told apart by its `archive`.
 */
export class ProjectAccess {
  /** Change the Pipeline and the settings. */
  @Expose()
  @Type(() => Boolean)
  edit!: boolean;

  /** Add, change and delete Test Cases. */
  @Expose()
  @Type(() => Boolean)
  editTests!: boolean;

  @Expose()
  @Type(() => Boolean)
  editSla!: boolean;

  @Expose()
  @Type(() => Boolean)
  launch!: boolean;

  /** Prepare and discard Deploy Drafts. */
  @Expose()
  @Type(() => Boolean)
  draft!: boolean;

  /** Change what an address answers, or the Scope of the Deploys. */
  @Expose()
  @Type(() => Boolean)
  deploy!: boolean;

  /** Delete Deploy versions that aren't current. */
  @Expose()
  @Type(() => Boolean)
  undeploy!: boolean;

  /** Change its Team. */
  @Expose()
  @Type(() => Boolean)
  transfer!: boolean;

  /** Delete it. */
  @Expose()
  @Type(() => Boolean)
  remove!: boolean;

  /** Archive and unarchive it. */
  @Expose()
  @Type(() => Boolean)
  archive!: boolean;

  /** Whether the lock alone keeps the user from any of these. */
  @Expose()
  @Type(() => Boolean)
  locked!: boolean;

  constructor(defs: Partial<ProjectAccess> = {}) {
    assign(this, defs);
  }
}

export class Project {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => User)
  createdBy!: User;

  @Expose()
  @Type(() => String)
  title!: string;

  @Expose()
  @Type(() => String)
  tags!: string[];

  @Expose()
  @Type(() => String)
  group?: string;

  /** Shared with this Team's members (ADR 0012); without one it is personal. */
  @Expose()
  @Type(() => ProjectTeam)
  team?: ProjectTeam | null;

  /**
   * How many versions each Deploy address keeps, the current one included
   * (#786); absent or null keeps all of them.
   */
  @Expose()
  @Type(() => Number)
  keepDeploys?: number | null;

  /**
   * Its SLA: the longest a Launch of its Deploys should run, in seconds;
   * absent or null for none (#1180).
   */
  @Expose()
  @Type(() => Number)
  slaSeconds?: number | null;

  /** Set when the Project is read for a user, never stored (ADR 0030). */
  @Expose()
  @Type(() => ProjectAccess)
  access?: ProjectAccess;

  /** Set by an admin; absent on an unlocked Project (ADR 0019). */
  @Expose()
  @Type(() => ProjectLock)
  lock?: ProjectLock | null;

  /** Set while the Project is archived; absent otherwise (ADR 0042). */
  @Expose()
  @Type(() => ProjectArchive)
  archive?: ProjectArchive | null;

  @Expose()
  @Type(() => String)
  revision!: string;

  @Expose()
  @Type(() => Pipeline)
  pipeline!: Pipeline;

  @Expose()
  @Type(() => LaunchRequest)
  launchRequest!: LaunchRequest;

  @Expose()
  @Type(() => Deploy)
  deploy!: Deploy;

  @Expose()
  @Type(() => Environment)
  environment!: Environment;

  // its concurrency Scope, which its Deploys' Launches share (ADR 0034)
  @Expose()
  @Type(() => ProjectScope)
  scope?: ProjectScope;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;

  @Expose()
  @Type(() => User)
  updatedBy!: User;

  @Expose()
  @Type(() => String)
  cursor: string;

  constructor(defs: Partial<Project> = {}) {
    assign(this, defs);
  }
}

export class ProjectComment {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  project!: string;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => User)
  createdBy!: User;

  @IsNotEmpty()
  @MinLength(10)
  @Expose()
  @Type(() => String)
  message: string;
}

export class ProjectCommentsFilter {
  @Expose()
  @Type(() => String)
  cursor?: string;

  // the page size; the service's default without it (ADR 0028)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<ProjectCommentsFilter> = {}) {
    assign(this, defs);
  }
}

export class ProjectSummary {
  @Expose()
  @Type(() => Number)
  comments?: number;
}

/** How many of the Projects a user may open are in a group (folder). */
export class ProjectGroupCount {
  @Expose()
  @Type(() => String)
  group!: string;

  @Expose()
  @Type(() => Number)
  count!: number;
}
