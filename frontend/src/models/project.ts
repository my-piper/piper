import { Expose, Type } from "class-transformer";
import { Delta } from "jsondiffpatch/with-text-diffs";
import assign from "lodash/assign";
import { LaunchRequest } from "src/models/launch-request";
import { Pipeline } from "src/models/pipeline";
import { Deploy } from "./deploy";
import { Environment } from "./environment";
import { ProjectScope } from "./project-scope";
import { User } from "./user";

/** The Team a Project is shared with; the backend fills in `name` on reads. */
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
 * What the signed-in user may do with a Project, as the backend works it out
 * on each read (ADR 0030). `deploy` opens the Deploy tab; on a locked Project
 * only admins then deploy or remove a live Deploy (`lock`). `editTests`,
 * `remove` and `archive` (archiving and unarchiving, ADR 0042) already follow
 * the lock.
 */
export class ProjectAccess {
  @Expose()
  @Type(() => Boolean)
  edit!: boolean;

  @Expose()
  @Type(() => Boolean)
  editTests!: boolean;

  @Expose()
  @Type(() => Boolean)
  launch!: boolean;

  @Expose()
  @Type(() => Boolean)
  deploy!: boolean;

  @Expose()
  @Type(() => Boolean)
  settings!: boolean;

  @Expose()
  @Type(() => Boolean)
  remove!: boolean;

  @Expose()
  @Type(() => Boolean)
  archive!: boolean;

  constructor(defs: Partial<ProjectAccess> = {}) {
    assign(this, defs);
  }
}

/**
 * The Project's `access`; a Project read without one, as built in the
 * client, allows everything but `remove` and the backend still decides.
 */
export function accessOf(project: { access?: ProjectAccess } | null) {
  return (
    project?.access ??
    new ProjectAccess({
      edit: true,
      editTests: true,
      launch: true,
      deploy: true,
      settings: true,
      remove: false,
      archive: false,
    })
  );
}

/**
 * An admin's lock: while it is set only admins may deploy or delete the
 * Project (ADR 0019), delete its live Deploys (ADR 0038) or change its Test
 * Cases (ADR 0041). The backend fills in `createdBy.name` on reads.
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
 * Set on an Archived Project (ADR 0042): the Projects list hides it unless
 * asked for and calls of its Deploys are refused until it is unarchived. The
 * backend fills in `createdBy.name` on reads.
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

  /** Set by an admin; absent on an unlocked Project (ADR 0019). */
  @Expose()
  @Type(() => ProjectLock)
  lock?: ProjectLock | null;

  /** Set while the Project is archived; absent otherwise (ADR 0042). */
  @Expose()
  @Type(() => ProjectArchive)
  archive?: ProjectArchive | null;

  /** Set by the backend on reads, never saved (ADR 0030). */
  @Expose()
  @Type(() => ProjectAccess)
  access?: ProjectAccess;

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
  @Type(() => Date)
  updatedAt!: Date;

  @Expose()
  @Type(() => User)
  updatedBy!: User;

  @Expose()
  @Type(() => Environment)
  environment!: Environment;

  // its concurrency Scope, which its Deploys' Launches share (ADR 0034)
  @Expose()
  @Type(() => ProjectScope)
  scope?: ProjectScope;

  @Expose()
  @Type(() => Deploy)
  deploy!: Deploy;

  @Expose()
  @Type(() => String)
  cursor!: string;

  constructor(defs: Partial<Project> = {}) {
    assign(this, defs);
  }
}

export class PatchProject {
  pipeline!: Delta;
  launchRequest!: Delta;
  revision!: string;

  constructor(defs: Partial<PatchProject> = {}) {
    assign(this, defs);
  }
}

export class ProjectSettings {
  @Expose()
  @Type(() => String)
  group!: string | null;

  /** Left out keeps the Team, `null` makes the project personal. */
  @Expose()
  @Type(() => ProjectTeam)
  team?: ProjectTeam | null;

  /**
   * Versions each Deploy address keeps, at least 2 (#786). Left out keeps the
   * setting, `null` keeps all versions.
   */
  @Expose()
  @Type(() => Number)
  keepDeploys?: number | null;

  constructor(defs: Partial<ProjectSettings> = {}) {
    assign(this, defs);
  }
}

export class LaunchProject {
  @Expose()
  @Type(() => String)
  parent!: string;

  @Expose()
  @Type(() => String)
  comment!: string;

  constructor(defs: Partial<LaunchProject> = {}) {
    assign(this, defs);
  }
}

export class ProjectsFilter {
  @Expose()
  @Type(() => String)
  tags?: string[];

  @Expose()
  @Type(() => String)
  group?: string;

  @Expose()
  @Type(() => Boolean)
  ungrouped?: boolean;

  @Expose()
  @Type(() => String)
  search?: string;

  /** A Team's ID, or `personal` for projects without a Team. */
  @Expose()
  @Type(() => String)
  team?: string;

  /** With Archived Projects, which the list leaves out otherwise (ADR 0042). */
  @Expose()
  @Type(() => Boolean)
  archived?: boolean;

  @Expose()
  @Type(() => String)
  cursor?: string;

  /** The page size; the server's default (20) without it. */
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<ProjectsFilter> = {}) {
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

  @Expose()
  @Type(() => String)
  message: string;
}

export class ProjectCommentsFilter {
  @Expose()
  @Type(() => String)
  cursor?: string;

  constructor(defs: Partial<ProjectCommentsFilter> = {}) {
    assign(this, defs);
  }
}

export class ProjectSummary {
  @Expose()
  @Type(() => Number)
  comments?: number;
}
