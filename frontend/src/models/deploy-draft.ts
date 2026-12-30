import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import { Pipeline } from "src/models/pipeline";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { Project } from "./project";
import { DraftTests } from "./test-gate";
import { User } from "./user";

/**
 * A Deploy prepared but not published (ADR 0021, backend
 * models/deploy-draft.ts): never live, tested from Piper only, published by
 * whoever may deploy its Project (on a locked one an admin). Lists carry no
 * Pipeline, launch request or Environment.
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

  /**
   * In the Project's list of Drafts: whether its address answers with a
   * Deploy now, which the Draft would replace.
   */
  @Expose()
  @Type(() => Boolean)
  deployed?: boolean;

  /**
   * What the Project's Test Cases say about it (ADR 0040); none when the
   * Project has no cases.
   */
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
  pipeline?: Pipeline;

  @Expose()
  @Type(() => LaunchRequest)
  launchRequest?: LaunchRequest;

  @Expose()
  @Type(() => Environment)
  environment?: Environment;

  @Expose()
  @Type(() => Project)
  project!: Project;

  constructor(defs: Partial<DeployDraft> = {}) {
    assign(this, defs);
  }
}

/** Where a Draft will answer once published: `prefix/slug` or `slug`. */
export function draftAddress({ prefix, slug }: DeployDraft): string {
  return [prefix, slug].filter(Boolean).join("/");
}

/** The API path of a Draft of its Project, for `HttpService`. */
export function draftPath(draft: DeployDraft): string {
  const { project, prefix, slug } = draft;
  return [
    "projects",
    project._id,
    "drafts",
    ...(prefix ? [prefix] : []),
    slug,
  ].join("/");
}
