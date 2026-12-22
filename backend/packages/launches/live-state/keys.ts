import "utils/env";

import { secondsInDay as SECONDS_IN_DAY } from "date-fns";

// The Redis layout of a Launch's live state. Only this module reads or writes
// these keys; the formats stay stable so live Launches survive a deploy.

let launchExpiredSeconds = SECONDS_IN_DAY * 7;

/**
 * How long a Launch's live state lives after its last write, in seconds: the
 * days Launches are kept (ADR 0024), 7 until the process loaded the setting.
 */
export function launchExpired(): number {
  return launchExpiredSeconds;
}

/** Applies the Launch retention setting to the live state of this process. */
export function setLaunchKeepDays(days: number) {
  launchExpiredSeconds = SECONDS_IN_DAY * days;
}

/**
 * How long a Launch's live state lasts once it is archived to Mongo (ADR
 * 0025), in seconds: open clients and jobs in flight finish against it, then
 * the routes read the archive.
 */
export const LAUNCH_ARCHIVED_GRACE = 600;

export const LAUNCH_HEARTBEAT_EXPIRED = 30;
/**
 * How long the heartbeat of a Launch waiting for its turn in its scope lasts,
 * in seconds: 2.5 times the slow re-check of a waiting Launch (ADR 0031), so
 * one late re-check does not drop it from its scope.
 */
export const LAUNCH_WAITING_HEARTBEAT_EXPIRED = 150;
/**
 * How long the mark of a woken waiting Launch lasts, in seconds: its
 * run_launch pass that was running while the wake came takes it within
 * moments (ADR 0031).
 */
export const LAUNCH_WOKEN_EXPIRED = 30;
/**
 * How long a sign of activity keeps a Launch active, in ms: its active-until
 * is the time of the sign (a heartbeat, a planned job, a repeat or retry
 * due) plus this.
 */
export const LAUNCH_ACTIVE_WINDOW = 30_000;
export const NODE_PROCESSING_TIMEOUT = 20;
export const NODE_LOGS_LIMIT = 1000;

// Indexes across Launches, for the runtime gauges of the metrics app. They
// never expire: entries leave with their Launch, and a reader drops those whose
// Launch expired. A scope's own list is keyed by the bare scope id, the one key
// of the main Redis DB without ":"; scope ids cannot contain ":", so no other
// key clashes with it (consts/redis.ts).
// started Launches that have not finished, scored by their start in ms
export const RUNNING_LAUNCHES = "launches:running";
// what the gauges label a running Launch with, by Launch id (JSON)
export const RUNNING_LAUNCHES_INFO = "launches:running:info";
// scope ids whose list of Launches is not empty
export const ACTIVE_SCOPES = "launches:scopes";
// the maxConcurrent of each scope, by scope id, as its last Launch set it
export const SCOPES_MAX_CONCURRENT = "launches:scopes:max-concurrent";
// scoped Launches no Node of which has started yet, by Launch id: when they
// were launched, in ms (#992)
export const UNSTARTED_LAUNCHES = "launches:scopes:unstarted";
// Launches without a scope no Node of which has started yet, by Launch id:
// when they were launched, in ms (#1018)
export const UNSTARTED_UNSCOPED_LAUNCHES = "launches:unstarted";

export const LAUNCH = (launch: string) => `launch:${launch}`;
export const LAUNCH_HEARTBEAT = (launch: string) =>
  `launch:${launch}:heartbeat`;
// a waiting Launch's turn may have come while its run_launch pass ran
export const LAUNCH_WOKEN = (launch: string) => `launch:${launch}:woken`;
export const LAUNCH_INTERRUPTED = (launch: string) =>
  `launch:${launch}:interrupted`;
// why it was interrupted (an InterruptCause); the first one set stays
export const LAUNCH_INTERRUPT_CAUSE = (launch: string) =>
  `launch:${launch}:interrupted:cause`;
export const LAUNCH_RUN_RECORDED = (launch: string) =>
  `launch:${launch}:run-recorded`;
// until when the Launch counts as active without another sign, in ms
export const LAUNCH_ACTIVE_UNTIL = (launch: string) =>
  `launch:${launch}:active-until`;
// the Launch's node jobs that were planned and have not ended (ADR 0035), with
// JOBS_LISTED among them: a Launch whose jobs are not listed has no such key,
// one with nothing left to run has only that member
export const LAUNCH_PLANNED_JOBS = (launch: string) =>
  `launch:${launch}:planned-jobs`;
// a job id has no ":", so none equals it
export const JOBS_LISTED = "jobs:listed";
export const PIPELINE_OUTPUT = (launch: string, output: string) =>
  `launch:${launch}:outputs:${output}`;
export const PIPELINE_OUTPUT_DATA = (launch: string, output: string) =>
  `launch:${launch}:outputs:${output}:data`;
export const PIPELINE_ERRORS = (launch: string) => `launch:${launch}:errors`;
// the Launch's errors with the Node each came from (JSON), in the order of
// PIPELINE_ERRORS (#784)
export const PIPELINE_FAILURES = (launch: string) =>
  `launch:${launch}:failures`;
// how many of the Launch's errors are user errors (UserError)
export const PIPELINE_USER_ERRORS = (launch: string) =>
  `launch:${launch}:user-errors`;

export const NODE_INPUT = (launch: string, node: string, input: string) =>
  `launch:${launch}:nodes:${node}:inputs:${input}`;
export const NODE_PROCESSING_LOCK = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:processing`;
// the token of the last run that took the Node's processing lock
export const NODE_LAST_RUN = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:last-run`;
export const NODE_PROCESSED_LOCK = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:processed`;
export const NODE_OUTPUTS = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:outputs`;
export const NODE_STATE = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:state`;
// child launches a node started, keyed by the script's own name for each child
export const NODE_CHILDREN = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:children`;
export const NODE_PROGRESS = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:progress`;
export const NODE_STATUS = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:status`;
export const NODE_LOGS = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:logs`;
// how many of a node's oldest log lines were dropped to stay under NODE_LOGS_LIMIT
export const NODE_LOGS_DROPPED = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:logs:dropped`;
export const NODE_JOBS = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:jobs`;
export const NODE_FLOWS = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:flows`;
// the queue job the Node repeats from (#622): while it is set, only that job
// runs the Node; a job planned meanwhile leaves its inputs to that run
export const NODE_REPEAT_JOB = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:repeat-job`;
export const NODE_JOB_DUE = (launch: string, node: string, job: string) =>
  `launch:${launch}:nodes:${node}:jobs:${job}:due`;
// the node's open execution: its invocations until the final outcome
export const NODE_EXECUTION = (launch: string, node: string) =>
  `launch:${launch}:nodes:${node}:execution`;
