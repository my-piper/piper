import mongo from "app/mongo";
import { queues } from "app/queues";
import { BSON } from "mongodb";
import { secondsToMilliseconds } from "date-fns";
import { toPlain } from "utils/transform";
import { createLogger } from "utils/logger";
import { signedFailure } from "./error-signature";
import { splitNodeInputDefaults } from "./input-defaults";
import { liveState } from "./live-state";
import { savePipelineSnapshot } from "./pipeline-snapshots";
import { LAUNCH_ACTIVE_WINDOW } from "./live-state/keys";

const logger = createLogger("archive-launch");

// how long after its end a Launch is archived, and archived again while a
// Node still runs: Nodes the end stopped and the output jobs it planned write
// their last values meanwhile
export const ARCHIVE_DELAY = secondsToMilliseconds(10);

// a single archived value larger than this is replaced by its size
export const ARCHIVE_VALUE_LIMIT = 1024 * 1024;
// below MongoDB's 16 MB document limit, with room for the field names
export const ARCHIVE_NODE_LIMIT = 15 * 1024 * 1024;

// a Node's error message kept in its archived status, in characters
export const ARCHIVE_ERROR_LIMIT = 64 * 1024;

export type Truncated = { truncated: true; size: number };

export type ArchivedNode = {
  _id: string;
  launch: string;
  node: string;
  // when it was archived: the sweep checks recent ones for a deleted Launch
  archivedAt: Date;
  // never truncated, so a finished Node keeps its run state: a long error
  // message is cut instead (fitStatus), progress is counts only
  status: object | null;
  state: object | Truncated | null;
  progress: object | null;
  inputs: object | Truncated;
  // the inputs left out of `inputs` as equal to the default of the pipeline
  // input named, which Flows into them: read from the snapshot (#950)
  inputDefaults?: { [input: string]: string };
  outputs: object | Truncated | null;
  children: object | Truncated | null;
  logs: { lines: object[]; dropped: number; truncated?: true };
};

// MongoDB limits documents by their BSON size, larger than JSON for arrays
const sizeOf = (value: unknown) => BSON.calculateObjectSize({ value });

// the value, or its size when it is too large to archive
function fit<T>(value: T): T | Truncated {
  if (value === null || value === undefined) {
    return value;
  }
  const size = sizeOf(value);
  return size > ARCHIVE_VALUE_LIMIT ? { truncated: true, size } : value;
}

// the status whole, its run state above all: only a script's error message
// is unbounded, and a long one is cut instead
function fitStatus(status: object | null): object | null {
  const error = (status as { error?: unknown } | null)?.error;
  if (typeof error !== "string" || error.length <= ARCHIVE_ERROR_LIMIT) {
    return status;
  }
  return { ...status, error: `${error.slice(0, ARCHIVE_ERROR_LIMIT)}…` };
}

type NodeTitles = { [node: string]: { title?: unknown } };

// a failure with its Node's title, which the launches list shows without
// reading the pipeline (PAGE_PROJECTION in list-launches.ts)
function withNodeTitle(failure: object, nodes: NodeTitles = {}): object {
  const title = nodes[(failure as { node: string }).node]?.title;
  return typeof title === "string" ? { ...failure, nodeTitle: title } : failure;
}

/**
 * Plans archiving the Launch. A failing plan is logged and not awaited by
 * the caller's other effects: the sweep of abandoned Launches (#900) archives
 * an ended Launch that was not.
 */
export function planArchive(
  launch: string,
  { abandoned, jobId }: { abandoned?: boolean; jobId?: string } = {}
): void {
  Promise.resolve()
    .then(() =>
      queues.launches.archive.plan(
        { launch, ...(abandoned && { abandoned }) },
        { delay: ARCHIVE_DELAY, ...(jobId && { jobId }) }
      )
    )
    .catch((e: unknown) =>
      logger.error(e, `Can't plan archiving launch ${launch}`)
    );
}

export type ArchiveResult = "archived" | "gone" | "running";

/**
 * Archives a Launch from its live state into Mongo: its pipeline as a
 * shared snapshot (`pipelineHash`, ADR 0027), errors and failures (with their
 * Node's title and Error Signature) on the `launches` document, and one `launchNodes` document per
 * Node with its status, state, progress, inputs (a pipeline input's default
 * by reference, #950), outputs, Child Launches and
 * logs. Not archived: the environment, locks, heartbeats, jobs and timings.
 * Archiving again replaces what an earlier run wrote. Answers "gone" when
 * the live state or the Launch's document is gone, and "running" when it
 * archived while a Node still has work to do (a processing lock, or a
 * retry or repeat due later): a Launch ends on its first outcome, and other Nodes
 * may go on. Only a final archive marks the Launch `archived` and shortens
 * its live state to the grace; a snapshot leaves both for the next archive
 * (or the sweep).
 */
export async function archiveLaunch(id: string): Promise<ArchiveResult> {
  const launch = await liveState.get(id);
  if (!launch) {
    return "gone";
  }
  // a delayed retry or repeat holds no lock: its due time keeps it running
  const { locked, lastDue } = await liveState.pendingWork(launch);
  const running =
    locked || (lastDue !== null && lastDue + LAUNCH_ACTIVE_WINDOW > Date.now());

  const nodes: ArchivedNode[] = [];
  for (const [node, definition] of launch.pipeline.nodes) {
    const [inputs, outputs, status, state, progress, children, logs] =
      await Promise.all([
        liveState.inputs(id, node, definition.inputs ?? new Map()),
        liveState.nodeOutputs(id, node),
        liveState.status(id, node),
        liveState.state(id, node),
        liveState.progress(id, node),
        liveState.children(id, node),
        liveState.logs(id, node),
      ]);
    const split = splitNodeInputDefaults(launch.pipeline, node, inputs);
    const fitted = fit(split.inputs);
    // the defaults it refers to go with inputs replaced by their size: `fit`
    // returns the inputs themselves when it keeps them
    const inputDefaults =
      fitted === split.inputs && Object.keys(split.inputDefaults).length > 0
        ? split.inputDefaults
        : null;
    nodes.push(
      withinLimit({
        _id: `${id}:${node}`,
        launch: id,
        node,
        archivedAt: new Date(),
        status: fitStatus(status),
        state: fit(state),
        progress,
        inputs: fitted,
        ...(inputDefaults && { inputDefaults }),
        outputs: fit(outputs),
        children,
        logs,
      })
    );
  }

  const [{ errors, failures }, outputs, outputData, activity] =
    await Promise.all([
      liveState.errorsWithFailures(id),
      liveState.outputs(launch),
      liveState.outputData(launch),
      liveState.activity([id]),
    ]);
  const { recorded, interruptCause } = activity.get(id);

  // the pipeline as a snapshot shared by every Launch with the same one, used
  // now before the Launch refers to it (ADR 0027)
  const pipeline = toPlain(launch.pipeline) as { nodes?: NodeTitles };
  const pipelineHash = await savePipelineSnapshot(pipeline);

  // values go in as $literal: user data may hold keys with "." or "$" (#815).
  // The Launch first: a Launch deleted meanwhile gets no Nodes to orphan.
  const { matchedCount } = await mongo.launches.updateOne({ _id: id }, [
    {
      $set: {
        pipelineHash,
        errors: { $literal: errors },
        failures: {
          $literal: failures.map((failure) =>
            withNodeTitle(toPlain(signedFailure(failure)), pipeline.nodes)
          ),
        },
        // the recorded outcome, if recording could not store it (#900)
        ...(recorded && { status: { $ifNull: ["$status", recorded] } }),
        ...(recorded === "interrupted" &&
          interruptCause && {
            interruptCause: { $ifNull: ["$interruptCause", interruptCause] },
          }),
      },
    },
  ]);
  if (matchedCount === 0) {
    return "gone";
  }
  if (nodes.length > 0) {
    await mongo.launchNodes.bulkWrite(
      nodes.map((node) => ({
        updateOne: {
          filter: { _id: node._id },
          update: [{ $replaceWith: { $literal: node } }],
          upsert: true,
        },
      }))
    );
  }
  if (running) {
    return "running";
  }
  // complete: the pipeline outputs as /state and /data serve them
  // (archived.ts), set last so a partial archive is never taken for one
  await mongo.launches.updateOne({ _id: id }, [
    {
      $set: {
        archived: {
          $literal: {
            at: new Date(),
            outputs: Object.fromEntries(outputs),
            outputData: Object.fromEntries(outputData),
          },
        },
      },
    },
  ]);
  // An output rendered meanwhile wrote its data to live state before its
  // Mongo update, which merges into an archive that exists: read again now
  // that it does, so a render that ended before is not lost (#900).
  const rendered = await liveState.outputData(launch);
  await mongo.launches.updateOne({ _id: id }, [
    {
      $set: {
        archived: {
          $mergeObjects: [
            "$archived",
            {
              outputData: {
                $mergeObjects: [
                  "$archived.outputData",
                  { $literal: Object.fromEntries(rendered) },
                ],
              },
            },
          ],
        },
      },
    },
  ]);
  // the routes read the archive now; Redis keeps it only for the grace
  await liveState.archived(launch);
  return "archived";
}

const truncate = <T>(value: T): T | Truncated =>
  value === null || value === undefined
    ? value
    : { truncated: true, size: sizeOf(value) };

// a Node document still too large loses its log lines first, then its values
// except its status and progress
function withinLimit(node: ArchivedNode): ArchivedNode {
  if (sizeOf(node) <= ARCHIVE_NODE_LIMIT) {
    return node;
  }
  const { lines, dropped } = node.logs;
  const withoutLogs: ArchivedNode = {
    ...node,
    logs: { lines: [], dropped: dropped + lines.length, truncated: true },
  };
  if (sizeOf(withoutLogs) <= ARCHIVE_NODE_LIMIT) {
    return withoutLogs;
  }
  // the defaults it refers to go with its inputs (#950)
  const { state, inputs, outputs, children } = withoutLogs;
  return {
    ...omitDefaults(withoutLogs),
    state: truncate(state),
    inputs: truncate(inputs),
    outputs: truncate(outputs),
    children: truncate(children),
  };
}

// a Node without the inputs it holds by reference
function omitDefaults(node: ArchivedNode): ArchivedNode {
  const { inputDefaults: _, ...rest } = node;
  return rest;
}
