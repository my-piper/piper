import { DataError, ForbiddenError } from "types/errors";
import { Deploy } from "models/deploy";
import { launchDeploy } from "packages/launches/origins";
import { deploySockets } from "packages/deploy/deploy-sockets";
import { waitForLaunch, WaitResult } from "packages/launches/wait-for-launch";
import { callComment } from "./call-comment";
import { launchInputs } from "./launch-inputs";
import {
  errorResult,
  failedResult,
  finishedResult,
  interruptedResult,
  runningResult,
} from "./tool-result";
import type { CallContext, ToolCall } from "./tools";

function resultOf(deploy: Deploy, waited: WaitResult): ToolCall {
  const { launchId } = waited;
  switch (waited.status) {
    case "finished":
      return {
        outcome: "finished",
        result: finishedResult(
          launchId,
          deploySockets(deploy).outputs,
          waited.outputs
        ),
      };
    case "failed":
      return {
        outcome: "failed",
        result: failedResult(launchId, waited.errors),
      };
    case "interrupted":
      return {
        outcome: "interrupted",
        result: interruptedResult(launchId),
      };
    case "running":
      return { outcome: "timed_out", result: runningResult(launchId) };
  }
}

/**
 * Calls a Deploy's tool: launches the Deploy as the caller with the
 * arguments as its inputs and waits for the launch, as long as the context's
 * `wait` allows. Invalid arguments start nothing and answer an error result.
 * With the process's blocked calls at their cap, the call answers the running
 * launch at once.
 *
 * An aborted `signal` (the request closed) stops the wait, not the launch: a
 * dropped connection is not a cancellation.
 *
 * It does not check access: the caller loaded the Deploy with loadDeploy.
 */
export async function callDeployTool(
  deploy: Deploy,
  args: unknown,
  context: CallContext
): Promise<ToolCall> {
  const { user, signal, onProgress, wait } = context;

  let launchId: string;
  try {
    const inputs = launchInputs(deploy, args);
    ({ _id: launchId } = await launchDeploy(deploy, { inputs }, user, {
      comment: callComment(context.caller),
      via: "mcp",
      notify: false,
    }));
  } catch (err) {
    // bad inputs, or a Deploy of an Archived Project (ADR 0042)
    if (err instanceof DataError || err instanceof ForbiddenError) {
      return { outcome: "invalid", result: errorResult(err.message) };
    }
    throw err;
  }

  if (!wait.blocked.tryEnter()) {
    return { outcome: "refused", result: runningResult(launchId) };
  }
  try {
    const waited = await waitForLaunch(launchId, {
      timeout: wait.timeout,
      interval: wait.interval,
      signal,
      onProgress,
    });
    return resultOf(deploy, waited);
  } catch (err) {
    if (signal?.aborted) {
      // nobody reads this answer; the launch goes on
      return { outcome: "disconnected", result: runningResult(launchId) };
    }
    throw err;
  } finally {
    wait.blocked.leave();
  }
}
