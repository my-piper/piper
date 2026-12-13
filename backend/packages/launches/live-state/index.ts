import { LaunchLiveState } from "./live-state";
import { redisStore } from "./redis-store";

export * from "./live-state";
// the retention the live state expires after (ADR 0024)
export { launchExpired, setLaunchKeepDays } from "./keys";

/** The Launch live state, kept in Redis. Unit tests swap the store. */
export const liveState = new LaunchLiveState(redisStore);
