import { Launch } from "models/launch";
import { liveEnd } from "packages/launches/launch-outcome";

/** Whether the Launch has ended as `done`, by its live state. */
export async function hasFinished(launch: Launch): Promise<boolean> {
  return (await liveEnd(launch))?.status === "done";
}
