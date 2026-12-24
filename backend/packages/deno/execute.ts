import axios from "axios";
import { createLogger } from "utils/logger";
import { mapTo, toInstance, toPlain } from "utils/transform";
import { ExecuteRequest, ExecutionError, ExecutionResult } from "./classes";
import { DENO_LOAD_TIMEOUT, DENO_RESPONSE_MARGIN, DENO_URL } from "consts/deno";
import { SandboxUnavailableError } from "types/errors";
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
  const observe = (status: number | undefined | "unavailable", code?: string) =>
    workerMetrics.observeDenoRequest(
      node,
      status === "unavailable" ? status : denoStatus(status, code),
      (performance.now() - started) / 1000
    );
  try {
    const { data, status } = await axios.post(DENO_URL, toPlain(request), {
      timeout: responseTimeout(timeout),
    });
    observe(status);
    logger.debug("Take results");
    return toInstance(data, ExecutionResult);
  } catch (err) {
    const unavailable = sandboxUnavailable(err);
    if (unavailable) {
      observe("unavailable");
      throw unavailable;
    }
    const response = axios.isAxiosError(err) ? err.response : undefined;
    observe(response?.status, response?.data?.code);
    if (axios.isAxiosError(err)) {
      switch (err.response?.status) {
        // an invalid request (400) or a fault of the service (500): keep the
        // service's message; a body without one (a proxy) falls through
        case 400:
        case 500: {
          const { error, code } = err.response.data ?? {};
          if (typeof error === "string") {
            throw Object.assign(
              new Error(error),
              typeof code === "string" ? { code } : {}
            );
          }
          break;
        }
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

// piper-deno's own default when a request names no timeout
const DENO_DEFAULT_TIMEOUT = 5_000;

/**
 * How long a request may take: piper-deno enforces the load limit and then
 * the script's timeout itself and answers when either runs out, so a request
 * still open past both and a margin means the sandbox stopped answering (a
 * connection that closed without a reset).
 */
export function responseTimeout(timeout: number | undefined): number {
  return (
    DENO_LOAD_TIMEOUT + (timeout ?? DENO_DEFAULT_TIMEOUT) + DENO_RESPONSE_MARGIN
  );
}

// the sandbox was not there: refused, reset (a restart), not found while
// its replicas are replaced, or the request ran out of time
const UNREACHABLE = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

// a proxy or the load balancer without a replica (502, 504), or piper-deno
// draining before a restart (503)
const UNAVAILABLE_STATUSES = new Set([502, 503, 504]);

/**
 * The error as a SandboxUnavailableError when the sandbox, not the script,
 * is why the run failed; otherwise null.
 */
export function sandboxUnavailable(
  err: unknown
): SandboxUnavailableError | null {
  if (!axios.isAxiosError(err)) {
    return null;
  }
  const { response } = err;
  if (!response) {
    return UNREACHABLE.has(err.code) || /socket hang up/i.test(err.message)
      ? new SandboxUnavailableError(
          `Sandbox unavailable: ${err.code ?? err.message}`
        )
      : null;
  }
  if (UNAVAILABLE_STATUSES.has(response.status)) {
    return new SandboxUnavailableError(
      `Sandbox unavailable: HTTP ${response.status}`
    );
  }
  if (response.status === 422 && response.data?.code === "SANDBOX_NOT_READY") {
    return new SandboxUnavailableError(
      typeof response.data.message === "string"
        ? response.data.message
        : "Sandbox not ready"
    );
  }
  return null;
}
