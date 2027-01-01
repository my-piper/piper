import { NotFoundError } from "types/errors";
import {
  ArchiveData,
  AudioData,
  ImageData,
  ImagesData,
  Launch,
  LaunchArtefact,
  OutputData,
  VideoData,
} from "models/launch";
import { InterruptCause } from "models/interrupt-cause";
import { endedAs } from "packages/launches/launch-outcome";
import { StoredOutcome, storedStatuses } from "packages/launches/launch-status";
import { publicErrors } from "packages/launches/public-errors";
import {
  LaunchProgress,
  waitForLaunch,
  WaitResult,
} from "packages/launches/wait-for-launch";
import { launchOutputs } from "./tool-result";

/** The statuses `get_launch` and `list_launches` report. */
export const LAUNCH_STATUSES = [
  "running",
  "finished",
  "failed",
  "interrupted",
] as const;

export type LaunchStatus = (typeof LAUNCH_STATUSES)[number];

/**
 * What `get_launch` answers of a Launch: the Deploy tool envelope with every
 * status, the outputs once it finished, the error once it failed, why it was
 * interrupted when that is known and, while its live state lasts, the
 * progress of each Node.
 */
export type LaunchReport = {
  launchId: string;
  status: LaunchStatus;
  outputs?: Record<string, unknown>;
  error?: string;
  interruptCause?: InterruptCause;
  progress?: LaunchProgress;
};

/** The error of a Launch whose live state expired with no recorded outcome. */
export const EXPIRED_ERROR =
  "The launch's live state expired before it finished";

/** A Launch's report from what a wait for it saw in its live state. */
export function liveReport(launch: Launch, waited: WaitResult): LaunchReport {
  const { launchId, status, progress } = waited;
  return {
    launchId,
    status,
    ...(status === "finished" && {
      outputs: launchOutputs(launch.outputs ?? new Map(), waited.outputs),
    }),
    ...(status === "failed" &&
      waited.errors.length > 0 && { error: waited.errors.join("\n") }),
    ...(status === "interrupted" &&
      waited.interruptCause && { interruptCause: waited.interruptCause }),
    progress,
  };
}

// a stored output's data as the value an agent gets: media as URLs; a
// `string[]` output is stored joined by ", ", so its items are split on that
function storedValue({ type, data }: LaunchArtefact): unknown {
  if (data instanceof ImagesData) {
    return data.images?.map(({ url }) => url) ?? [];
  }
  if (
    data instanceof ImageData ||
    data instanceof VideoData ||
    data instanceof AudioData ||
    data instanceof ArchiveData
  ) {
    return data.url;
  }
  const value = (data as OutputData & { value?: unknown })?.value;
  return type === "string[]" && typeof value === "string"
    ? value === ""
      ? []
      : value.split(", ")
    : value;
}

/** The outputs a Launch's document keeps, as the outputs of a report. */
export function storedOutputs(launch: Launch): Record<string, unknown> {
  const outputs: Record<string, unknown> = {};
  for (const [id, output] of launch.outputs ?? new Map()) {
    const value = output.filledAt ? storedValue(output) : undefined;
    if (value !== undefined && value !== null) {
      outputs[id] = value;
    }
  }
  return outputs;
}

/**
 * A Launch's report once its live state expired, from its document and its
 * stored status, as `endedAs` tells; a document with every output filled
 * counts as finished. Anything else expired unfinished and reports as failed.
 * There is no progress.
 */
export function storedReport(
  launch: Launch,
  stored?: StoredOutcome
): LaunchReport {
  const launchId = launch._id;
  const errors = publicErrors(launch.errors ?? [], launch.failures);
  const outputs = [...(launch.outputs?.values() ?? [])];
  const status = endedAs({
    stored: stored?.status,
    failed: errors.length > 0,
    outputsSet:
      outputs.length > 0 && outputs.every(({ filledAt }) => !!filledAt),
  });

  switch (status) {
    case "error":
      return {
        launchId,
        status: "failed",
        ...(errors.length > 0 && { error: errors.join("\n") }),
      };
    case "interrupted":
      return {
        launchId,
        status: "interrupted",
        ...(stored.interruptCause && { interruptCause: stored.interruptCause }),
      };
    case "done":
      return { launchId, status: "finished", outputs: storedOutputs(launch) };
    default:
      return { launchId, status: "failed", error: EXPIRED_ERROR };
  }
}

// what the live state shows of a Launch now, or null once it expired
async function look(launchId: string): Promise<WaitResult | null> {
  try {
    return await waitForLaunch(launchId, { timeout: 0 });
  } catch (err) {
    if (err instanceof NotFoundError) {
      return null;
    }
    throw err;
  }
}

/**
 * The reports of the Launches as they are now: from their live state, or
 * from their documents, with the status each ended with, once it expired.
 * It does not check
 * access: the caller loaded the Launches for the user.
 */
export async function reportsOf(launches: Launch[]): Promise<LaunchReport[]> {
  const live = await Promise.all(launches.map(({ _id }) => look(_id)));
  const ended = await storedStatuses(
    launches.filter((_, i) => !live[i]).map(({ _id }) => _id)
  );
  return launches.map((launch, i) =>
    live[i]
      ? liveReport(launch, live[i])
      : storedReport(launch, ended.get(launch._id))
  );
}
