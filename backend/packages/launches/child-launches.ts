import { DataError, FatalError, ForbiddenError, UserError } from "types/errors";
import type { Logger } from "utils/logger";
import { Deploy } from "models/deploy";
import { childInterruptCause } from "models/interrupt-cause";
import { Launch } from "models/launch";
import * as deploys from "packages/deploy";
import { ChildLaunchRequest } from "types/node";
import { sid } from "utils/string";
import { canFinish, fedOutputs } from "./finished";
import { liveEnd } from "./launch-outcome";
import { interrupt, stateOf } from "./launching";
import { FailureCause, liveState } from "./live-state";
import { deployLaunchRequest, launchDeploy } from "./origins";
import { CHILD_EXPIRED } from "./public-errors";
import { projectScope } from "packages/projects/project-scope";

export const MAX_CHILD_DEPTH = 3;
export const MAX_CHILDREN_PER_NODE = 10;

// script key -> child launch id
type ChildLaunches = Record<string, string>;

export type ChildLaunchState = {
  launch: string;
  status: "running" | "finished";
  outputs: object;
};

export class ChildLaunchFailedError extends FatalError {}

/** A Child Launch the node started was not started or has expired. */
export class ChildLaunchExpiredError extends ChildLaunchFailedError {
  constructor(
    readonly key: string,
    readonly launch: string
  ) {
    super(`Child launch ${key} (${launch}) was not started or has expired`);
  }
}

// the Child Launch failure an error carries, set by readChildren
const CHILD_FAILURE = Symbol("childFailure");

function withChildFailure<T extends Error>(error: T, failure: FailureCause): T {
  return Object.assign(error, { [CHILD_FAILURE]: failure });
}

/**
 * The Child Launch failure that failed the Node with this error, if any: the
 * Child Launch and the cause with no Child Launch keys or ids (#835).
 */
export function childFailure(error: Error): FailureCause | undefined {
  return (error as Error & { [CHILD_FAILURE]?: FailureCause })[CHILD_FAILURE];
}

async function readChildLaunches(
  parent: string,
  node: string
): Promise<ChildLaunches | null> {
  return liveState.children(parent, node);
}

// the outputs a request awaits must be ones a flow of the Deploy feeds, or
// the child would never finish
function checkOutputs(deploy: Deploy, outputs: unknown): void {
  if (outputs === undefined || outputs === null) {
    return;
  }
  const { slug, pipeline } = deploy;
  if (!Array.isArray(outputs) || outputs.length === 0) {
    throw new FatalError(
      `The outputs awaited from Deploy ${slug} must be a non-empty list`
    );
  }
  const fed = fedOutputs(pipeline);
  for (const output of outputs) {
    if (!pipeline.outputs?.has(output)) {
      throw new FatalError(`Deploy ${slug} has no output ${output}`);
    }
    if (!fed.includes(output)) {
      throw new FatalError(
        `No flow feeds output ${output} of Deploy ${slug}, so its child launch would never finish`
      );
    }
  }
}

// every check runs before any child starts, so a bad request never leaves
// earlier siblings running
async function validate(
  parent: Launch,
  requests: ChildLaunchRequest[],
  children: ChildLaunches
): Promise<Map<ChildLaunchRequest, Deploy>> {
  const pending = requests.filter(({ key }) => !children[key]);
  const starts = new Map<ChildLaunchRequest, Deploy>();
  if (pending.length === 0) {
    return starts;
  }

  const total = Object.keys(children).length + pending.length;
  if (total > MAX_CHILDREN_PER_NODE) {
    throw new FatalError(
      `A node can start at most ${MAX_CHILDREN_PER_NODE} child launches, asked for ${total}`
    );
  }

  if ((parent.depth || 0) + 1 > MAX_CHILD_DEPTH) {
    throw new FatalError(
      `Child launches are limited to ${MAX_CHILD_DEPTH} levels`
    );
  }

  for (const request of pending) {
    const { slug, prefix } = request.deploy;
    const deploy = await deploys.get({ prefix, slug });
    checkOutputs(deploy, request.outputs);
    // an Archived Project's Deploy stays refused on a retry (ADR 0042)
    try {
      await deploys.checkCallable(deploy);
    } catch (e) {
      if (e instanceof ForbiddenError) {
        throw new FatalError(e.message);
      }
      throw e;
    }
    if (!canFinish(deploy)) {
      throw new FatalError(
        `Deploy ${slug} has no pipeline outputs fed by a flow, so its child launch would never finish`
      );
    }
    const scope = await projectScope(deploy.project?._id);
    if (scope && scope.id === parent.scope?.id) {
      throw new FatalError(
        `Deploy ${slug} shares the parent's concurrency scope, so its child launch could wait forever`
      );
    }
    // a bad request fails here, before any sibling starts; its inputs are
    // the user's, so invalid ones are a user error
    try {
      await deployLaunchRequest(deploy, { inputs: request.inputs });
    } catch (e) {
      if (e instanceof DataError) {
        throw new UserError(`Deploy ${slug}: ${e.message}`, e.details);
      }
      throw e;
    }
    starts.set(request, deploy);
  }

  return starts;
}

// started as the parent's user, notifying as the parent does
async function launchChild(
  parent: Launch,
  node: string,
  _id: string,
  request: ChildLaunchRequest,
  deploy: Deploy
) {
  await launchDeploy(deploy, { inputs: request.inputs }, parent.launchedBy, {
    comment: `Child of launch ${parent._id} node ${node}`,
    via: "child",
    notify: parent.options?.notify ?? false,
    parent: { launch: parent, node },
    id: _id,
    ...(request.outputs && { awaitedOutputs: request.outputs }),
  });
}

/**
 * Starts the child launches a node asked for. A key that already has a child
 * is skipped, so a retried node never starts (and pays for) a second child.
 */
export async function startChildren(
  parent: Launch,
  node: string,
  requests: ChildLaunchRequest[]
): Promise<void> {
  const children = (await readChildLaunches(parent._id, node)) ?? {};
  const starts = await validate(parent, requests, children);

  for (const [request, deploy] of starts) {
    // reserve the key before launching: if the worker dies in between, the
    // missing child fails the node instead of a retry starting a duplicate
    const _id = sid();
    children[request.key] = _id;
    await liveState.setChildren(parent._id, node, children);

    try {
      await launchChild(parent, node, _id, request, deploy);
    } catch (e) {
      // a failed start is retryable: stop whatever part of it exists and
      // release the key
      await interrupt(_id, "start_failed");
      delete children[request.key];
      await liveState.setChildren(parent._id, node, children);
      throw e;
    }
  }

  // the parent may have been interrupted while its children were starting
  if (await liveState.interruptedAt(parent._id)) {
    const cause = childInterruptCause(
      await liveState.interruptCause(parent._id)
    );
    for (const child of starts.keys()) {
      await interrupt(children[child.key], cause);
    }
  }
}

/**
 * Reads the state of every child launch a node started, for the script payload.
 * When a child failed, interrupts its siblings and throws, so the parent node
 * fails without retrying.
 */
export async function readChildren(
  parent: string,
  node: string
): Promise<Record<string, ChildLaunchState> | null> {
  const children = await readChildLaunches(parent, node);
  if (!children) {
    return null;
  }

  const fail = async (
    message: string,
    failure: FailureCause,
    error?: Error
  ): Promise<never> => {
    for (const child of Object.values(children)) {
      await interrupt(child, "sibling_failed");
    }
    throw withChildFailure(
      error ?? new ChildLaunchFailedError(message),
      failure
    );
  };

  const states: Record<string, ChildLaunchState> = {};
  for (const [key, launch] of Object.entries(children)) {
    const child = await liveState.get(launch);
    const end = child && (await liveEnd(child));
    if (!end) {
      const expired = new ChildLaunchExpiredError(key, launch);
      return fail(expired.message, { cause: CHILD_EXPIRED }, expired);
    }

    // a script knows no interrupted child: one with an error has failed, one
    // that gave all its outputs is as good as finished, any other reads as
    // running
    const interrupted = end.status === "interrupted";
    if (end.status === "error" || (interrupted && end.errors.length > 0)) {
      // the child's errors keep the keys and ids of the Child Launches it
      // started in turn; its public ones don't
      const errors = end.errors.join("; ") || "no error was kept";
      const message = `Child launch ${key} (${launch}) failed: ${errors}`;
      // a child failed only by the user fails its parent the same way, with
      // the child's own message
      return fail(
        message,
        {
          child: launch,
          cause: end.publicErrors.join("; ") || "A child launch failed",
        },
        (await liveState.failedByUser(launch))
          ? new UserError(errors)
          : undefined
      );
    }

    const finished = end.status === "done" || (interrupted && end.outputsSet);
    const { outputs } = await stateOf(child);
    states[key] = {
      launch,
      status: finished ? "finished" : "running",
      outputs: Object.fromEntries(outputs),
    };
  }
  return states;
}

/**
 * The Child Launches a node started that may still run nodes: not finished,
 * interrupted or gone. A failed one counts until its interrupt stops it.
 */
export async function runningChildren(
  parent: string,
  node: string
): Promise<string[]> {
  const children = await readChildLaunches(parent, node);
  const running: string[] = [];
  for (const id of Object.values(children ?? {})) {
    const child = await liveState.get(id);
    const end = child && (await liveEnd(child));
    if (end && !end.interruptedAt && end.status !== "done") {
      running.push(id);
    }
  }
  return running;
}

/**
 * Interrupts the Child Launches a node left running when it ended, so a child
 * its script dropped is recorded `interrupted` and leaves its scope. A child
 * that finished keeps its `done` run. A child that cannot be interrupted is
 * logged and keeps its place in its scope until it ends or is abandoned: the
 * node has ended either way.
 */
export async function interruptChildren(
  launches: string[],
  logger: Logger
): Promise<void> {
  for (const id of launches) {
    try {
      await interrupt(id, "caller_ended");
    } catch (e) {
      logger.error(e);
    }
  }
}
