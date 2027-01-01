import { InterruptCause } from "models/interrupt-cause";
import { NotFoundError } from "types/errors";
import { Launch } from "models/launch";
import { NodeStatus } from "models/node";
import { PrimitiveMap } from "types/primitive";
import { get, stateOf } from "./launching";
import { liveState } from "./live-state";
import { whileLive } from "./reader";

/** How often a wait looks at the Launch when the caller names no interval. */
export const WAIT_INTERVAL = 1_000;

/** Where one Node of the Launch is; fields are absent until it has them. */
export type NodeProgressReport = {
  node: string;
  // absent while the Node has not run yet
  state?: NodeStatus["state"];
  // what a repeating Node reported of its work
  processed?: number;
  total?: number;
};

/** The progress of a Launch: its Nodes that are done out of all of them. */
export type LaunchProgress = {
  done: number;
  total: number;
  nodes: NodeProgressReport[];
};

type LaunchSnapshot = {
  launchId: string;
  // the pipeline outputs that have a value so far
  outputs: PrimitiveMap;
  progress: LaunchProgress;
};

/**
 * How a wait for a Launch ends. `running` means the timeout passed first; the
 * Launch goes on.
 */
export type WaitResult = LaunchSnapshot &
  (
    | { status: "finished" }
    // error joins the Launch's errors, a fatal one first
    | { status: "failed"; error: string; errors: string[] }
    // interruptCause is absent for a Launch interrupted before causes were kept
    | {
        status: "interrupted";
        interruptedAt: Date;
        interruptCause?: InterruptCause;
      }
    | { status: "running" }
  );

export type WaitOptions = {
  // how long to wait in ms; 0 looks once
  timeout: number;
  // the pause between two looks in ms, WAIT_INTERVAL by default
  interval?: number;
  // stops the wait, not the Launch
  signal?: AbortSignal;
  // called with the first progress and then each time it changes
  onProgress?: (progress: LaunchProgress) => void;
};

/**
 * Waits for a Launch through its live state until it finishes, fails or is
 * interrupted, or the timeout passes. The outcome follows readChildren: any
 * Launch error is a failure, then whether it finished (`liveState.isFinished`), then an
 * interrupt.
 *
 * An aborted `signal` rejects with its reason, promptly; stopping the Launch
 * is the caller's job. A Launch without live state (never started, or expired
 * launchExpired() after its last write) rejects with a NotFoundError: its
 * outcome is then only on its document and launch run, which need a user's
 * access.
 *
 * It does not check access: the caller runs loadLaunch or loadDeploy first
 * (the Deploy Node has no user and owns the Launch it waits for).
 */
export async function waitForLaunch(
  launchId: string,
  { timeout, interval = WAIT_INTERVAL, signal, onProgress }: WaitOptions
): Promise<WaitResult> {
  signal?.throwIfAborted();
  const deadline = Date.now() + timeout;
  const launch = await get(launchId);
  let reported: string | null = null;

  for (;;) {
    const result = await look(launch);
    signal?.throwIfAborted();

    const progress = JSON.stringify(result.progress);
    if (progress !== reported) {
      reported = progress;
      onProgress?.(result.progress);
    }

    const left = deadline - Date.now();
    if (result.status !== "running" || left <= 0) {
      return result;
    }
    await pause(Math.min(interval, left), signal);
  }
}

async function look(launch: Launch): Promise<WaitResult> {
  // the Launch is read once; its live state can expire during a long wait, or
  // while it is looked at: a failed one would then look as if it still ran
  const found = await whileLive(launch._id, () => lookLive(launch));
  if (!found) {
    throw new NotFoundError(`Launch ${launch._id} is not found`);
  }
  return found.value;
}

async function lookLive(launch: Launch): Promise<WaitResult> {
  const launchId = launch._id;
  // read first, so a finished Launch has every output it will ever have
  const finished = await liveState.isFinished(launch);
  const [{ errors, outputs }, interruptedAt, progress] = await Promise.all([
    stateOf(launch),
    liveState.interruptedAt(launchId),
    progressOf(launch),
  ]);
  const snapshot = { launchId, outputs, progress };

  if (errors.length > 0) {
    return { ...snapshot, status: "failed", error: errors.join("; "), errors };
  }
  if (finished) {
    return { ...snapshot, status: "finished" };
  }
  if (interruptedAt) {
    const interruptCause = await liveState.interruptCause(launchId);
    return {
      ...snapshot,
      status: "interrupted",
      interruptedAt,
      ...(interruptCause && { interruptCause }),
    };
  }
  return { ...snapshot, status: "running" };
}

async function progressOf(launch: Launch): Promise<LaunchProgress> {
  const names = [...launch.pipeline.nodes.keys()];
  const read = await liveState.nodesProgress(launch._id, names);

  const nodes = names.map((node): NodeProgressReport => {
    const { status, progress } = read.get(node);
    return {
      node,
      ...(status?.state ? { state: status.state } : {}),
      ...(Number.isFinite(progress?.processed)
        ? { processed: progress.processed }
        : {}),
      ...(Number.isFinite(progress?.total) ? { total: progress.total } : {}),
    };
  });
  return {
    done: nodes.filter(({ state }) => state === "done").length,
    total: nodes.length,
    nodes,
  };
}

// resolves after ms, or rejects with the signal's reason once it aborts
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
