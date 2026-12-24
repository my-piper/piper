import { queues } from "app/queues";
import { streams } from "app/streams";
import { BASE_URL } from "consts/core";
import type { Logger } from "utils/logger";
import { DelayedError, Job } from "app/queue";
import sentry from "app/sentry";
import { jobScope } from "app/sentry/job-scope";
import { mapTo, toInstance, toPlain } from "utils/transform";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import {
  DataError,
  errorKind,
  FatalError,
  MemoryLimitError,
  TimeoutError,
  UserError,
} from "types/errors";
import { differenceInSeconds } from "date-fns";
import { PipelineEvent } from "models/events";
import { Launch } from "models/launch";
import {
  ChildLaunchExpiredError,
  childFailure,
  interruptChildren,
  runningChildren,
  startChildren,
} from "packages/launches/child-launches";
import { interrupt } from "packages/launches/launching";
import { CHILD_EXPIRED } from "packages/launches/public-errors";
import { liveState } from "packages/launches/live-state";
import {
  getErrorResult,
  recordLaunchRun,
  recordNodeExecution,
  recordNodeRun,
} from "packages/launches/run-metrics";
import { leaveScope } from "packages/launches/scope";
import { NodeOutcome } from "./outcome";
import { NodeJobResult } from "types/node";
import { PipelineEventType } from "types/pipeline";
import { completeNode } from "./complete-node";

// a repeat without a delay runs again after a second
const DEFAULT_REPEAT_DELAY = 1000;

/** One run of a Node by a queue job, as its outcome is applied. */
export type NodeRun = {
  launch: Launch;
  node: string;
  job: Job;
  // the token of the run; its outcome lands only while it holds the Node's
  // processing lock
  owner: string;
  attempt: number;
  startedAt: Date;
  // when the job was due to run: planned time plus delay, or the repeat time
  dueAt: number;
  finishedAt: number;
};

export type OutcomeNotifier = {
  node: (node: string, event: PipelineEventType) => void;
  pipeline: (type: PipelineEventType, event?: object) => void;
  user: (type: PipelineEventType, event?: object) => void;
};

type ApplyContext = { logger: Logger; notify: OutcomeNotifier };

// The job runs again at dueAt. BullMQ needs a processor that delayed its own
// job to throw DelayedError, so this is the one place that throws it.
async function runAgainAt(job: Job, dueAt: number): Promise<never> {
  await job.moveToDelayed(dueAt);
  throw new DelayedError();
}

// what the Node keeps until it runs again, and when that is due; null when
// the run lost the processing lock and kept nothing
async function keepForRepeat(
  { launch, node, job, owner }: NodeRun,
  delay: number | undefined,
  keep: { state?: object; progress?: object } = {}
): Promise<number | null> {
  const dueAt = Date.now() + (delay || DEFAULT_REPEAT_DELAY);
  // the repeat is a new run of the Node, with a run key of its own. The
  // iteration is counted first: a retry after a failed write runs this
  // run again under its own key, never the repeat under the old one
  const data = toInstance(job.data ?? {}, ProcessNodeJob);
  const iteration = data.iteration ?? 0;
  const count = (n: number) =>
    job.updateData(toPlain(mapTo({ ...data, iteration: n }, ProcessNodeJob)));
  await count(iteration + 1);
  let kept: boolean;
  try {
    kept = await liveState.nodeRepeats(
      launch._id,
      node,
      job.id,
      { dueAt, ...keep },
      owner
    );
  } catch (e) {
    await count(iteration);
    throw e;
  }
  if (!kept) {
    await count(iteration);
    return null;
  }
  return dueAt;
}

// a run that lost the processing lock drops its outcome: the run that holds
// the lock now decides the Node
function lockLost(logger: Logger): NodeJobResult {
  logger.warn("Processing lock is not held by this run: outcome dropped");
  return NodeJobResult.NODE_LOCK_LOST;
}

// the Child Launches the Node leaves running; a failed read never fails the
// Node's job, whose run is already recorded
async function droppedChildren(
  launch: string,
  node: string,
  logger: Logger
): Promise<string[]> {
  try {
    return await runningChildren(launch, node);
  } catch (e) {
    logger.error(e);
    return [];
  }
}

// every pipeline output the Launch waits for has a value
async function launchFinished(
  launch: Launch,
  { logger, notify }: ApplyContext
): Promise<void> {
  const finishedAt = new Date();
  logger.info("Launch is finished");
  await leaveScope(launch);

  streams.pipeline.metrics.finished.send({
    launch: launch._id,
    finishedAt,
    fromStart: differenceInSeconds(finishedAt, launch.launchedAt),
  });
  await recordLaunchRun(launch, "done", finishedAt);

  notify.user("pipeline_done", mapTo({ launch: launch._id }, PipelineEvent));

  // a Child Launch finished on the outputs its caller awaits stops the Nodes
  // still running or planned; its run is already recorded done, and the
  // first recorded outcome wins
  if (launch.awaitedOutputs?.length > 0) {
    logger.info("Stop the remaining nodes: the awaited outputs are set");
    await interrupt(launch._id, "outputs_awaited");
  }
}

/**
 * Applies what a Node's run came to: starts its Child Launches, repeats it,
 * completes it (interrupting the Child Launches it left running), or fails
 * its attempt. The run is recorded here, once per
 * outcome. A repeat or a Child Launch delays the job (it throws BullMQ's
 * DelayedError); an error is rethrown for the queue to retry or fail the job,
 * which then calls `applyFailure`. A run that lost the processing lock
 * writes nothing and returns NODE_LOCK_LOST.
 */
export async function applyOutcome(
  run: NodeRun,
  outcome: NodeOutcome,
  context: ApplyContext
): Promise<NodeJobResult> {
  const { launch, node, finishedAt } = run;
  const { logger, notify } = context;

  switch (outcome.type) {
    case "launch": {
      logger.debug(`Node ${node} starts ${outcome.launches.length} children`);
      try {
        await startChildren(launch, node, outcome.launches);
      } catch (e) {
        await recordNodeRun(run, getErrorResult(e as Error), finishedAt);
        throw e;
      }

      // the children are kept under the Node, so the run that holds the
      // lock finds them instead of starting them again
      const dueAt = await keepForRepeat(run, outcome.delay);
      if (dueAt === null) {
        return lockLost(logger);
      }
      notify.node(node, "node_gonna_repeat");
      await recordNodeRun(run, "repeat", finishedAt);
      return runAgainAt(run.job, dueAt);
    }
    case "repeat": {
      const { delay, state, progress } = outcome;
      // the state and progress are kept before anything else can fail, so a
      // retry of this job resumes from them
      const dueAt = await keepForRepeat(run, delay, { state, progress });
      if (dueAt === null) {
        return lockLost(logger);
      }
      if (progress) {
        logger.debug(progress);
        notify.node(node, "node_progress");
      }

      logger.debug(`Node ${node} is going to repeat with delay ${delay}`);
      notify.node(node, "node_gonna_repeat");

      await recordNodeRun(run, "repeat", finishedAt);
      return runAgainAt(run.job, dueAt);
    }
    case "next": {
      // read before the completion, which clears the children of a Node that
      // runs again
      const dropped = await droppedChildren(launch._id, node, logger);
      const { applied, finished } = await completeNode(
        {
          launch,
          node,
          owner: run.owner,
          logger,
          notifyNode: notify.node,
          notifyPipeline: notify.pipeline,
        },
        outcome.next
      );
      if (!applied) {
        return lockLost(logger);
      }
      // recorded once the completion landed, and caught: the Node is done
      // already, and a failed record must not turn it into an error
      try {
        await recordNodeRun(run, "done", finishedAt);
      } catch (e) {
        logger.error(`Recording the run failed: ${(e as Error)?.message}`);
      }
      if (finished) {
        await launchFinished(launch, context);
      }
      await interruptChildren(dropped, logger);
      return NodeJobResult.NODE_PROCESSED;
    }
    case "error":
      logger.error(outcome.error);
      logger.error("Error while processing");
      await recordNodeRun(run, getErrorResult(outcome.error), finishedAt);
      throw outcome.error;
  }
}

function isFatal(error: Error): boolean {
  return (
    error instanceof FatalError ||
    error instanceof TimeoutError ||
    error instanceof MemoryLimitError ||
    error instanceof UserError
  );
}

/**
 * Sends a failed attempt of a Node's job to Sentry, unless the user caused it
 * (UserError) or a failed Child Launch did: the child's own Node reported its
 * cause already (#837). A child that was not started or has expired is
 * reported under one message, its key and id in `extra`, so its events group
 * in one issue. The one place a Node's failure is reported (the node queues'
 * own hook doesn't), so it runs first, before anything that may throw or
 * return early: a Launch that expired, a failure a later run dropped.
 *
 * The event is tagged with its pipeline, node and error code so Sentry can
 * break its stats down by them (#850); a Launch that has expired leaves only
 * the job's ids. The queue's `job` adds its queue and attempt. A timeout or a memory limit groups per pipeline and node: its
 * stack comes from Deno and says nothing.
 */
export function reportFailure(
  launch: string,
  node: string,
  error: Error,
  live?: Launch | null,
  job?: Job
) {
  if (errorKind(error) === "user" || childFailure(error)?.child) {
    return;
  }
  const { tags, extra } = failureScope(launch, node, error, live);
  if (job) {
    const scope = jobScope(job.queueName, job);
    Object.assign(tags, scope.tags);
    Object.assign(extra, scope.extra);
  }
  if (error instanceof ChildLaunchExpiredError) {
    sentry.captureException(new ChildLaunchExpiredReport(), {
      tags,
      extra: { ...extra, childKey: error.key, childLaunch: error.launch },
    });
    return;
  }
  const grouped =
    error instanceof TimeoutError || error instanceof MemoryLimitError;
  sentry.captureException(error, {
    tags,
    extra,
    ...(grouped
      ? {
          fingerprint: [tags.error_code, live?.project?._id ?? "", node],
        }
      : {}),
  });
}

function failureScope(
  launch: string,
  node: string,
  error: Error,
  live: Launch | null | undefined
) {
  const tags: Record<string, string> = {
    node,
    error_code: errorCode(error),
  };
  const extra: Record<string, unknown> = {
    launch,
    node,
    // the app shows a node in its router outlet `right`
    url: `${BASE_URL}/launches/${launch}/(right:nodes/${node})`,
  };
  if (live) {
    const { project, pipeline, deploy, parent } = live;
    if (project?._id) {
      tags.pipeline = project._id;
    }
    if (project?.title) {
      tags.pipeline_title = project.title;
    }
    const definition = pipeline?.nodes?.get(node);
    if (definition) {
      tags.node_type = `${definition.package}/${definition._id}`;
      extra.node_version = definition.version;
    }
    if (deploy?.slug) {
      tags.deploy = deploy.slug;
    }
    if (parent) {
      extra.parent_launch = parent;
    }
  }
  return { tags, extra };
}

// the code Deno names the failure by, else the error's own
function errorCode(error: Error): string {
  if (error instanceof TimeoutError) {
    return "TIMEOUT_ERROR";
  }
  if (error instanceof MemoryLimitError) {
    return "MEMORY_LIMIT_ERROR";
  }
  if (error instanceof FatalError) {
    return "FATAL_ERROR";
  }
  if (error instanceof DataError) {
    return "DATA_ERROR";
  }
  const { code } = error as { code?: unknown };
  if (typeof code === "string" && code) {
    return code;
  }
  return error.constructor?.name || error.name;
}

// a ChildLaunchExpiredError as Sentry sees it: with no key or id, so it
// groups in one issue
class ChildLaunchExpiredReport extends Error {
  constructor() {
    super(CHILD_EXPIRED);
    this.name = "ChildLaunchExpiredError";
  }
}

/**
 * Applies a failed attempt of a Node's job, called by the queue after each
 * one: the Node runs again on a retry, or fails the Launch when the error is
 * fatal or no attempts are left, and the failed Launch stops. The queue calls
 * it after the run `owner` released its processing lock (a run that lost the
 * lock does not fail its job, see `processNode`), so the failure lands only
 * while no run holds the lock and no later run took it since; otherwise the
 * later run decides the Node, and the failure is dropped whole: no status,
 * no Launch error, no records and no interrupt. A failure of no known run
 * (owner null: the job failed before it took the lock, or stalled) lands
 * while no run holds the lock.
 */
export async function applyFailure(
  {
    launch,
    node,
    job,
    owner,
  }: Pick<NodeRun, "launch" | "node" | "job"> & { owner: string | null },
  error: Error,
  { logger, notify }: { logger: Logger; notify: Pick<OutcomeNotifier, "node"> }
): Promise<void> {
  const {
    attemptsMade,
    opts: { attempts: maxAttempts },
  } = job;

  logger.error(`Error for attempt ${attemptsMade} from ${maxAttempts}`);

  const fatal = isFatal(error);
  const lastAttempt = attemptsMade >= maxAttempts;
  const cause = childFailure(error);

  // the status and the Launch's error are written together; each failure is
  // recorded once, even a fatal one on the last attempt
  const applied = await liveState.nodeFailed(
    launch._id,
    node,
    `${error.message}`,
    fatal
      ? {
          outcome: "fatal",
          job: job.id,
          user: errorKind(error) === "user",
          ...cause,
        }
      : lastAttempt
        ? { outcome: "exhausted", job: job.id, ...cause }
        : // the retry backoff is counted as wait time of the next run
          { outcome: "retry", job: job.id, dueAt: Date.now() },
    owner === null ? null : { released: owner }
  );
  if (!applied) {
    logger.warn("A later run took the node: failure dropped");
    return;
  }
  notify.node(node, "node_error");

  const { project } = launch;
  streams.pipeline.errors.send({
    occurredAt: new Date(),
    launch: launch._id,
    project: project._id,
    projectTitle: project.title ?? "",
    node,
    nodeTitle: launch.pipeline.nodes.get(node).title ?? "",
    attempt: attemptsMade,
    maxAttempts,
    message: error.message,
    kind: errorKind(error),
  });

  if (lastAttempt || fatal) {
    logger.error("Save error for launch");
    queues.launches.errors.set.plan({ launch: launch._id });

    await recordNodeExecution(launch, node, getErrorResult(error));
    await recordLaunchRun(launch, "error");
  }

  logger.error(error);

  if (fatal) {
    try {
      await job.remove();
    } catch (e) {
      logger.error(e);
    }
  }

  if (lastAttempt || fatal) {
    await stopFailed(launch, logger);
  }
}

// A failed Launch stops: its other branches stop at their next job, its Child
// Launches are interrupted and its place in the scope goes to the next Launch.
// It is interrupted like one a user stopped, after its error run is recorded:
// the first recorded run wins, and the errors are read before the interrupt
// everywhere a Launch is awaited. After a failed interrupt the scope drops the
// Launch on its next read, as its run is recorded (ADR 0029).
async function stopFailed(launch: Launch, logger: Logger): Promise<void> {
  logger.info("Stop the failed launch");
  try {
    await interrupt(launch._id, "failed");
  } catch (e) {
    logger.error(e);
    sentry.captureException(e, { extra: { launch: launch._id } });
  }
}
