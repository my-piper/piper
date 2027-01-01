import { randomUUID } from "node:crypto";
import { DelayedError, Job } from "app/queue";
import secondsToMilliseconds from "date-fns/fp/secondsToMilliseconds";
import { Environment } from "models/environment";
import { HeartbeatEvent } from "models/events";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { Launch } from "models/launch";
import { Node } from "models/node";
import { getEnvironment } from "packages/environment/node-environment";
import { liveState } from "packages/launches/live-state";
import { interruptedLaunchEnded } from "packages/launches/launch-ended";
import { SandboxUnavailableError } from "types/errors";
import { NodeInputs, NodeJobResult } from "types/node";
import { createLogger, Logger } from "utils/logger";
import { checkInputs, convertInputs } from "utils/node";
import { mapTo } from "utils/transform";
import { applyOutcome, NodeRun, OutcomeNotifier } from "./apply-outcome";
import { executeNode, NodeExecutionResult } from "./execute-node";
import { thrownBy } from "./failed-runs";
import { getNodeInputs } from "./node-io";
import { appendNodeLogs } from "./node-logs";
import { planRetry } from "./retry-node";
import { sandboxReached, waitForSandbox } from "./sandbox-wait";

const HEARTBEAT_INTERVAL = secondsToMilliseconds(10);

/** Who to tell about a Launch whose Node runs. */
export type NotifierOf = (launch: Launch) => OutcomeNotifier;

/** One job of a Node that the guards let through. */
type Work = {
  nodeJob: ProcessNodeJob;
  job: Job;
  launch: Launch;
  node: Node;
  notify: OutcomeNotifier;
  logger: Logger;
};

/**
 * Runs a Node for one queue job, and answers what came of the job. The Node
 * runs only in a live, uninterrupted Launch, when its upstream Flows are done
 * and its inputs are there, and in one run at a time: a job that finds it
 * running, or that loses the processing lock, plans a retry, so its trigger
 * is not lost.
 *
 * It throws for the queue: DelayedError when the same job runs again later (a
 * repeat, a retry, a wait for the sandbox), and the error of a failed run,
 * which the queue attempts again or hands to its failure hook
 * (`applyFailure`).
 */
export async function runNode(
  nodeJob: ProcessNodeJob,
  job: Job,
  notifierOf: NotifierOf
): Promise<NodeJobResult> {
  await liveState.addJob(nodeJob.launch, nodeJob.node, job.id);

  const logger = createLogger("process-node", {
    launch: nodeJob.launch,
    node: nodeJob.node,
  });

  logger.debug(
    `Processing job ${job.id} for node ${job.attemptsMade} / ${job.opts.attempts}`
  );

  const interruptedAt = await liveState.interruptedAt(nodeJob.launch);
  if (interruptedAt) {
    logger.debug("Launch has been interrupted");
    const interrupted = await liveState.get(nodeJob.launch);
    if (interrupted) {
      // the interrupt records the Launch; a run that was in flight then has
      // reopened this Node's execution since
      await interruptedLaunchEnded(interrupted, interruptedAt, [nodeJob.node]);
    }
    return NodeJobResult.LAUNCH_INTERRUPTED;
  }

  if (await liveState.isProcessed(nodeJob.launch, nodeJob.node)) {
    logger.debug("Node has been processed already before");
    return NodeJobResult.NODE_HAS_BEEN_PROCESSED_ALREADY;
  }

  const launch = await liveState.get(nodeJob.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return NodeJobResult.LAUNCH_NOT_FOUND;
  }

  const { pipeline, launchRequest } = launch;
  const node = pipeline.nodes.get(nodeJob.node);
  if (!node) {
    logger.error("Node is not found in workflow");
    return NodeJobResult.NODE_NOT_FOUND_IN_WORKFLOW;
  }

  const inclusive = launchRequest.inclusive?.nodes || [];
  if (inclusive.length > 0 && !inclusive.includes(nodeJob.node)) {
    logger.error("Node is not inclusive");
    return NodeJobResult.NODE_IN_NOT_INCLUSIVE;
  }

  const work = {
    nodeJob,
    job,
    launch,
    node,
    notify: notifierOf(launch),
    logger,
  };
  const ready = await readyInputs(work);
  if ("missing" in ready) {
    work.notify.node(nodeJob.node, "node_not_ready");
    // a job the Node repeats from that does not run it again gives the repeat
    // up, so the next job of the Node runs it
    await liveState.repeatEnded(launch._id, nodeJob.node, job.id);
    return ready.missing;
  }
  return await runLocked(work, ready.inputs);
}

// The inputs the Node runs with, or what it still waits for.
async function readyInputs({
  nodeJob: { node: id },
  launch,
  node,
  logger,
}: Work): Promise<{ inputs: NodeInputs } | { missing: NodeJobResult }> {
  const { pipeline } = launch;
  if (!launch.launchRequest.inclusive?.nodes?.includes(id)) {
    for (const [flowId, flow] of pipeline.flows) {
      if (flow.to === id) {
        switch (flow.mode) {
          case "move":
            // go ahead
            continue;
          case "wait":
          default: {
            const ready = await liveState.isFlowDone(launch._id, id, flowId);
            logger.debug(`Flow ${flowId} ${ready ? "ready" : "not ready"}`);

            if (!ready) {
              logger.info(`Flow is not done ${flowId}`);
              return { missing: NodeJobResult.NODE_FLOWS_NOT_READY_YET };
            }
            continue;
          }
        }
      }
    }
  }

  const inputs = await getNodeInputs({ launch, node })(id);
  logger.debug("Node inputs", inputs);
  if (!checkInputs(inputs, node.inputs).ready) {
    logger.debug("Node is not ready yet");
    return { missing: NodeJobResult.NODE_INPUTS_NOT_READY_YET };
  }

  const converted = convertInputs({ node })(inputs);
  logger.debug("Converted inputs", converted);
  logger.debug(JSON.stringify(inputs));
  return { inputs: converted };
}

// Takes the Node's processing lock and runs the Node while it holds it.
async function runLocked(work: Work, inputs: NodeInputs) {
  const { nodeJob, job, launch, node, notify, logger } = work;
  const state = await liveState.state(launch._id, nodeJob.node);

  // a token of this run: only the run that owns the processing lock runs
  // the Node, extends the lock and releases it
  const owner = randomUUID();
  // the job whose run this is: a retry of a run that lost its lock runs
  // that run again
  const runJob = nodeJob.runJob ?? job.id;
  const start = await liveState.nodeStarted(
    launch._id,
    nodeJob.node,
    owner,
    job.id
  );
  // one repeat chain: the job the Node repeats from runs it next, with the
  // inputs written for this job meanwhile
  if ("repeatJob" in start) {
    logger.debug(`Node repeats from job ${start.repeatJob}, not run here`);
    return NodeJobResult.NODE_REPEAT_PENDING;
  }
  if ("holder" in start) {
    logger.debug("Node is processing now already, retry later");
    // a retry of an unfinished run hands that run on to the next retry
    await planRetry(
      { launch: launch._id, node, id: nodeJob.node },
      start.holder,
      job,
      nodeJob.runJob
        ? { runJob: nodeJob.runJob, iteration: nodeJob.iteration ?? 0 }
        : undefined
    );
    return NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY;
  }

  let timer: NodeJS.Timeout = null;
  let heartbeatActive = true;
  // whether the last heartbeat found the lock still this run's
  let owned = true;
  const heartbeat = async () => {
    logger.debug("Launch heartbeat");
    owned = await liveState.nodeBeats(launch._id, nodeJob.node, owner);
    if (!owned) {
      logger.warn("Processing lock is not held by this run anymore");
    }
    notify.pipeline(
      "launch_heartbeat",
      mapTo({ launch: launch._id, heartbeat: new Date() }, HeartbeatEvent)
    );
    if (heartbeatActive) {
      timer = setTimeout(async () => {
        await heartbeat();
      }, HEARTBEAT_INTERVAL);
    }
  };
  // a run that lost the lock does not lose its trigger: like a job that
  // found the Node held, it plans a retry, which waits for the run that holds
  // the lock now (or finds the Node processed)
  const retryLater = async () => {
    await planRetry(
      { launch: launch._id, node, id: nodeJob.node },
      owner,
      job,
      { runJob, iteration: nodeJob.iteration ?? 0 }
    );
  };
  // The lock is held, and kept by the heartbeat, until the outcome is
  // applied: a job that comes while the outcome is written (a completion
  // sets the processed marker) finds the Node still running, not free.
  // The outcome lands only while this run holds the lock; a run that lost
  // it (renewals failed for longer than the lock lasts) drops its outcome,
  // its error too, and the run that holds the lock now decides the Node.
  // Whatever happens, this run releases its own lock at the end; a failed
  // job is then retried or failed by the queue.
  try {
    // the first renewal checks the lock is still this run's before it runs
    // the Node: a stall since taking it may have let it lapse
    await heartbeat();
    if (!owned) {
      logger.warn("Processing lock lapsed before the run, retry later");
      await retryLater();
      return NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY;
    }

    logger.debug("Processing node");
    notify.node(nodeJob.node, "node_running");

    const environment = await getEnvironment({ launch, node });
    const due = await liveState.dueAt(launch._id, nodeJob.node, job.id);
    const startedAt = new Date();
    const { outcome, logs } = await execute(work, {
      inputs,
      state,
      environment,
      job: runJob,
    });
    const run: NodeRun = {
      launch,
      node: nodeJob.node,
      job,
      owner,
      attempt: job.attemptsMade,
      startedAt,
      dueAt: due ?? job.timestamp + (job.opts.delay ?? 0),
      finishedAt: Date.now(),
    };

    if (logs?.length > 0) {
      try {
        await appendNodeLogs(launch._id, nodeJob.node, job.attemptsMade, logs);
      } catch (e) {
        // a failed run is still recorded and fails with its own error
        if (outcome.type !== "error") {
          throw e;
        }
        logger.error(e);
      }
    }

    const result = await applyOutcome(run, outcome, { logger, notify });
    if (result === NodeJobResult.NODE_LOCK_LOST) {
      await retryLater();
    }
    return result;
  } catch (e) {
    // a repeat or a retry delays the job: that is no failure
    if (e instanceof DelayedError) {
      throw e;
    }
    // when the lock cannot be read, the queue's failure hook still writes
    // the error only while no other run holds the lock
    const held = await liveState
      .isHeldBy(launch._id, nodeJob.node, owner)
      .catch(() => true);
    if (held) {
      // the queue's failure hook writes it only while no later run took the
      // Node since
      thrownBy(e, owner);
      throw e;
    }
    logger.warn(
      `Processing lock is not held by this run: error dropped (${(e as Error)?.message})`
    );
    await retryLater();
    return NodeJobResult.NODE_LOCK_LOST;
  } finally {
    logger.debug("Clear heartbeat timer");
    heartbeatActive = false;
    clearTimeout(timer);

    logger.debug("Release processing lock");
    await liveState.nodeStopped(launch._id, nodeJob.node, owner);
  }
}

// Runs the Node once. While the sandbox can't, the job waits for it
// (DelayedError), and once the wait has run out the Node fails with it.
async function execute(
  { nodeJob, job, launch, notify, logger }: Work,
  {
    inputs,
    state,
    environment,
    job: runJob,
  }: {
    inputs: NodeInputs;
    state: object | null;
    environment: Environment;
    job: string;
  }
): Promise<NodeExecutionResult> {
  const { node } = nodeJob;
  try {
    const execution = await executeNode({
      launch,
      node,
      inputs,
      state,
      environment,
      run: {
        launch: launch._id,
        node,
        job: runJob,
        attempt: job.attemptsMade,
        iteration: nodeJob.iteration ?? 0,
      },
    });
    // a run that succeeded reached the sandbox; an error outcome may have
    // failed before it (a child launch), so it keeps the wait as it is
    if (execution.outcome.type !== "error") {
      await sandboxReached(nodeJob, job);
    }
    return execution;
  } catch (e) {
    if (!(e instanceof SandboxUnavailableError)) {
      logger.error(e);
      logger.error("Error while processing");
      throw e;
    }
    await waitForSandbox({ launch: launch._id, node, nodeJob, job }, e, {
      logger,
      notify: notify.node,
    });
    return { outcome: { type: "error", error: e }, logs: [] };
  }
}
