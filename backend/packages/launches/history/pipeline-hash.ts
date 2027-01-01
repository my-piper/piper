import { createHash } from "node:crypto";
import { stableStringify } from "utils/stable-stringify";

/** The hex SHA-256 of a plain pipeline's canonical JSON (sorted keys). */
export function pipelineHash(plain: object): string {
  return createHash("sha256")
    .update(stableStringify(plain) ?? "")
    .digest("hex");
}
