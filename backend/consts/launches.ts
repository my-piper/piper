import env from "utils/env";

// How long past its active-until a Launch without a recorded end still counts
// as running, in seconds; after that it is stalled. A whole number of at
// least 0; anything else, unset included, takes 300.
export const LAUNCH_STALLED_GRACE_S = (() => {
  const text = env["LAUNCH_STALLED_GRACE_S"]?.trim() ?? "";
  const parsed = Number(text);
  return text !== "" && Number.isInteger(parsed) && parsed >= 0 ? parsed : 300;
})();
