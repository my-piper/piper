import env from "utils/env";

// How long past its active-until a Launch without a recorded end still counts
// as running, in seconds; after that it is stalled. A whole number of at
// least 0; anything else, unset included, takes 300.
export const LAUNCH_STALLED_GRACE_S = (() => {
  const text = env["LAUNCH_STALLED_GRACE_S"]?.trim() ?? "";
  const parsed = Number(text);
  return text !== "" && Number.isInteger(parsed) && parsed >= 0 ? parsed : 300;
})();

// How long after its launch a Launch may go without a started Node before it
// counts as stalled at its start, in ms (#992, #1018): a waiting scoped Launch
// looks at its scope every 5-13 s, so this is 2-3 missed looks.
export const STALLED_AT_START_AFTER = 30_000;
