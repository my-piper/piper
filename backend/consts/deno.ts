import env from "utils/env";

export const DENO_URL = env["DENO_URL"] || "http://deno/";

// piper-deno's limit on loading a script (starting its Worker or process and
// its trusted imports), before the script's own timeout starts
export const DENO_LOAD_TIMEOUT = 30_000;

// how much longer than loading and the script's timeout a request may take
// before the sandbox counts as not answering
export const DENO_RESPONSE_MARGIN = 15_000;
