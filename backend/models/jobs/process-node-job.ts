import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";

export class ProcessNodeJob {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  node: string;

  // when this job first found the sandbox unavailable, in milliseconds since
  // the epoch, and how often it has waited for it since (sandbox-wait)
  @Expose()
  @Type(() => Number)
  sandboxUnavailableSince?: number;

  @Expose()
  @Type(() => Number)
  sandboxWaits?: number;

  // how often the Node repeated from this job: each repeat is a new run,
  // the script's `run.iteration`
  @Expose()
  @Type(() => Number)
  iteration?: number;

  // the job whose unfinished run this job runs again (a run that lost its
  // processing lock plans a retry): the script's `run.job` stays that job's
  @Expose()
  @Type(() => String)
  runJob?: string;

  constructor(defs: Partial<ProcessNodeJob> = {}) {
    merge(this, defs);
  }
}
