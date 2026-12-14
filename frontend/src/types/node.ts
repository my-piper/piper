export type NodeInputs = { [key: string]: boolean | number | string };
export type NodeOutputs = { [key: string]: boolean | number | string };
export type LaunchOutputs = { [key: string]: boolean | number | string };

/**
 * What an archived Launch serves in place of a Node's whole inputs, outputs
 * or state when it was over the archive's size limit (ADR 0025): its size in
 * bytes of BSON.
 */
export type Truncated = { truncated: true; size: number };

export function isTruncated(value: unknown): value is Truncated {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Truncated).truncated === true &&
    typeof (value as Truncated).size === "number"
  );
}
