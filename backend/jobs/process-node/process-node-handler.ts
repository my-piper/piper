import { randomUUID } from "node:crypto";
import { notify } from "app/io";
import { createLogger } from "utils/logger";
import { DelayedError, Job } from "app/queue";
import { mapTo } from "utils/transform";
import secondsToMilliseconds from "date-fns/fp/secondsToMilliseconds";
import { HeartbeatEvent, PipelineEvent } from "models/events";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { nodeJobEnded } from "packages/launches/end-launch";
import { liveState } from "packages/launches/live-state";
import { recordInterrupted } from "packages/launches/run-metrics";
import { appendNodeLogs } from "packages/nodes/node-logs";
import { NodeJobResult } from "types/node";
import { PipelineEventType } from "types/pipeline";
import { getNodeInputs } from "packages/nodes/node-io";
import { checkInputs, convertInputs } from "utils/node";
import { applyOutcome, NodeRun } from "packages/nodes/apply-outcome";
import { planRetry } from "packages/nodes/retry-node";
import { sandboxReached, waitForSandbox } from "packages/nodes/sandbox-wait";
import { SandboxUnavailableError } from "types/errors";
import { thrownBy } from "packages/nodes/failed-runs";
import { getEnvironment } from "packages/environment/node-environment";
import { executeNode, NodeExecutionResult } from "./execute-node";
import { LAUNCH_ROOM, USER_ROOM } from "consts/rooms";

const HEARTBEAT_INTERVAL = secondsToMilliseconds(10);

/**
 * Runs a job of a Node. Once it has ended, with or without running the Node,
 * it leaves the Launch's planned jobs, and the last one to leave ends the
 * Launch (ADR 0035). A job that throws runs again (a repeat, a retry), or is
 * ended by the queue's failure hook.
 */
export async function processNode(nodeJob: ProcessNodeJob, job: Job) {
  const result = await runNodeJob(nodeJob, job);
  await nodeJobEnded(nodeJob.launch, job.id);
  return result;
}

async function runNodeJob(nodeJob: ProcessNodeJob, job: Job) {
  await liveState.addJob(nodeJob.launch, nodeJob.node, job.id);

  const logger = createLogger("process-node", {
    launch: nodeJob.launch,
    node: nodeJob.node,
  });

  // `options.notify` mutes only the launching user's toasts: the launch
  // room's watchers always get the node and pipeline events
  const notifyUser = <T extends object | null>(
    type: PipelineEventType,
    event: T = null
  ) => {
    logger.info(`Notify ${type}`);
    if (launch.options?.notify) {
      notify(USER_ROOM(launch.launchedBy._id), type, event);
    }
  };

  const notifyNode = (node: string, event: PipelineEventType) => {
    logger.info(`Notify ${event}`);
    notify(
      LAUNCH_ROOM(launch._id),
      event,
      mapTo({ launch: launch._id, node }, PipelineEvent)
    );
  };

  const notifyPipeline = <T extends object | null>(
    type: PipelineEventType,
    event: T = null
  ) => {
    logger.info(`Notify ${type}`);
    notify(LAUNCH_ROOM(launch._id), type, event);
  };

  const {
    attemptsMade,
    opts: { attempts: maxAttempts },
  } = job;

  logger.debug(
    `Processing job ${job.id} for node ${attemptsMade} / ${maxAttempts}`
  );

  const interruptedAt = await liveState.interruptedAt(nodeJob.launch);
  if (interruptedAt) {
    logger.debug("Launch has been interrupted");
    const interrupted = await liveState.get(nodeJob.launch);
    if (interrupted) {
      // the interrupt records the Launch; a run that was in flight then has
      // reopened this Node's execution since
      await recordInterrupted(interrupted, interruptedAt, [nodeJob.node]);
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

  // a job the Node repeats from that does not run it again gives the repeat
  // up, so the next job of the Node runs it
  const endRepeat = () =>
    liveState.repeatEnded(launch._id, nodeJob.node, job.id);

  // prepare inputs
  if (!inclusive.includes(nodeJob.node)) {
    for (const [id, flow] of pipeline.flows) {
      if (flow.to === nodeJob.node) {
        switch (flow.mode) {
          case "move":
            // go ahead
            continue;
          case "wait":
          default: {
            const ready = await liveState.isFlowDone(
              launch._id,
              nodeJob.node,
              id
            );
            logger.debug(`Flow ${id} ${ready ? "ready" : "not ready"}`);

            if (!ready) {
              logger.info(`Flow is not done ${id}`);
              notifyNode(nodeJob.node, "node_not_ready");
              await endRepeat();
              return NodeJobResult.NODE_FLOWS_NOT_READY_YET;
            }
            continue;
          }
        }
      }
    }
  }

  const inputs = await getNodeInputs({ launch, node })(nodeJob.node);
  logger.debug("Node inputs", inputs);
  if (!checkInputs(inputs, node.inputs).ready) {
    logger.debug("Node is not ready yet");
    notifyNode(nodeJob.node, "node_not_ready");
    await endRepeat();
    return NodeJobResult.NODE_INPUTS_NOT_READY_YET;
  }

  const converted = convertInputs({ node })(inputs);
  logger.debug("Converted inputs", converted);
  logger.debug(JSON.stringify(inputs));

  // node is ready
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

  const timers: { heartbeat: NodeJS.Timeout } = { heartbeat: null };
  let heartbeatActive = true;
  // whether the last heartbeat found the lock still this run's
  let owned = true;
  const heartbeat = async () => {
    logger.debug("Launch heartbeat");
    owned = await liveState.nodeBeats(launch._id, nodeJob.node, owner);
    if (!owned) {
      logger.warn("Processing lock is not held by this run anymore");
    }
    notifyPipeline(
      "launch_heartbeat",
      mapTo({ launch: launch._id, heartbeat: new Date() }, HeartbeatEvent)
    );
    if (heartbeatActive) {
      timers.heartbeat = setTimeout(async () => {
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
    notifyNode(nodeJob.node, "node_running");

    const environment = await getEnvironment({ launch, node });

    const due = await liveState.dueAt(launch._id, nodeJob.node, job.id);
    const startedAt = new Date();
    let execution: NodeExecutionResult;
    try {
      execution = await executeNode({
        launch,
        node: nodeJob.node,
        inputs: converted,
        state,
        environment,
        run: {
          launch: launch._id,
          node: nodeJob.node,
          job: runJob,
          attempt: attemptsMade,
          iteration: nodeJob.iteration ?? 0,
        },
      });
      // a run that succeeded reached the sandbox; an error outcome may have
      // failed before it (a child launch), so it keeps the wait as it is
      if (execution.outcome.type !== "error") {
        await sandboxReached(nodeJob, job);
      }
    } catch (e) {
      if (!(e instanceof SandboxUnavailableError)) {
        logger.error(e);
        logger.error("Error while processing");
        throw e;
      }
      // the job waits for the sandbox (DelayedError), and the lock is
      // released below; once the wait has run out the Node fails with it
      await waitForSandbox(
        { launch: launch._id, node: nodeJob.node, nodeJob, job },
        e,
        { logger, notify: notifyNode }
      );
      execution = { outcome: { type: "error", error: e }, logs: [] };
    }
    const run: NodeRun = {
      launch,
      node: nodeJob.node,
      job,
      owner,
      attempt: attemptsMade,
      startedAt,
      dueAt: due ?? job.timestamp + (job.opts.delay ?? 0),
      finishedAt: Date.now(),
    };

    const { outcome, logs } = execution;
    if (logs?.length > 0) {
      try {
        await appendNodeLogs(launch._id, nodeJob.node, attemptsMade, logs);
      } catch (e) {
        // a failed run is still recorded and fails with its own error
        if (outcome.type !== "error") {
          throw e;
        }
        logger.error(e);
      }
    }

    const result = await applyOutcome(run, outcome, {
      logger,
      notify: { node: notifyNode, pipeline: notifyPipeline, user: notifyUser },
    });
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
    clearTimeout(timers.heartbeat);

    logger.debug("Release processing lock");
    await liveState.nodeStopped(launch._id, nodeJob.node, owner);
  }
}
