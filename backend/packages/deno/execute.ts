import axios from "axios";
import { createLogger } from "core-kit/packages/logger";
import { mapTo, toInstance, toPlain } from "core-kit/packages/transform";
import { ExecuteRequest, ExecutionError, ExecutionResult } from "./classes";
import { DENO_URL } from "consts/deno";
import {
  denoStatus,
  NodeIdentity,
  workerMetrics,
} from "packages/monitoring/worker-metrics";
import { resolveScript } from "packages/registry/reference";

const logger = createLogger("deno");

export async function execute(
  script: string,
  fn: string,
  payload: object,
  {
    timeout,
    isolation,
    node = {},
  }: {
    timeout?: number;
    isolation?: "none" | "process";
    // the Node the script runs for, as the Deno metrics label it
    node?: NodeIdentity;
  } = {}
): Promise<ExecutionResult> {
  logger.debug("Running script");
  const request = mapTo(
    { script: resolveScript(script), fn, payload, timeout, isolation },
    ExecuteRequest
  );
  const started = performance.now();
  const observe = (status: number | undefined) =>
    workerMetrics.observeDenoRequest(
      node,
      denoStatus(status),
      (performance.now() - started) / 1000
    );
  try {
    const { data, status } = await axios.post(DENO_URL, toPlain(request));
    observe(status);
    logger.debug("Take results");
    return toInstance(data, ExecutionResult);
  } catch (err) {
    observe(axios.isAxiosError(err) ? err.response?.status : undefined);
    if (axios.isAxiosError(err)) {
      switch (err.response?.status) {
        case 400:
          throw new Error(err.response.data.error);
        case 422: {
          const e = toInstance(err.response.data, ExecutionError);
          Object.setPrototypeOf(e, ExecutionError.prototype);
          throw e;
        }
      }
    }
    throw err;
  }
}
