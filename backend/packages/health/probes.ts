import { createLogger } from "core-kit/packages/logger";

const logger = createLogger("health");

/** How long one check may take before it counts as failed. */
export const CHECK_TIMEOUT = 1000;

/** One thing a probe verifies: `run` resolves when it is healthy. */
export type Check = {
  name: string;
  run: () => Promise<unknown>;
};

export type CheckStatus = "ok" | "fail";

/** The probe's answer. It names the checks but never says why one failed. */
export type HealthReport = {
  status: CheckStatus;
  checks: Record<string, CheckStatus>;
};

/**
 * What a component's probes verify. Liveness checks only the process itself;
 * readiness adds the dependencies the component cannot work without.
 */
export type Probes = {
  live?: Check[];
  ready?: Check[];
};

let shuttingDown = false;

/** From now on the component answers not ready, so traffic drains away. */
export function markShuttingDown() {
  shuttingDown = true;
}

const notShuttingDown: Check = {
  name: "shutdown",
  run: async () => {
    if (shuttingDown) {
      throw new Error("Shutting down");
    }
  },
};

function withTimeout<T>(promise: Promise<T>, timeout: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timed out after ${timeout}ms`)),
      timeout
    );
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

async function runCheck(
  { name, run }: Check,
  timeout: number
): Promise<CheckStatus> {
  try {
    await withTimeout(Promise.resolve().then(run), timeout);
    return "ok";
  } catch (err) {
    logger.warn(`Health check ${name} failed: ${(err as Error)?.message}`);
    return "fail";
  }
}

/** Runs all checks in parallel, each within `timeout`. */
export async function runChecks(
  checks: Check[],
  timeout = CHECK_TIMEOUT
): Promise<HealthReport> {
  const statuses = await Promise.all(
    checks.map((check) => runCheck(check, timeout))
  );
  return {
    status: statuses.every((status) => status === "ok") ? "ok" : "fail",
    checks: Object.fromEntries(
      checks.map(({ name }, i) => [name, statuses[i]])
    ),
  };
}

export function liveness({ live = [] }: Probes, timeout = CHECK_TIMEOUT) {
  return runChecks(live, timeout);
}

/** Ready means alive, its dependencies reachable and not shutting down. */
export function readiness(
  { live = [], ready = [] }: Probes,
  timeout = CHECK_TIMEOUT
) {
  return runChecks([notShuttingDown, ...live, ...ready], timeout);
}
