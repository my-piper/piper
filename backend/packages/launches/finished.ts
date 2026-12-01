import { Launch } from "models/launch";
import { Pipeline } from "models/pipeline";

/** What decides when a Launch finishes: its pipeline and what its caller awaits. */
export type FinishRule = Pick<Launch, "pipeline"> &
  Partial<Pick<Launch, "awaitedOutputs">>;

/**
 * The pipeline outputs fed by at least one Flow. Only a Flow from a Node
 * writes a pipeline output, so an output without Flows can never get a value.
 */
export function fedOutputs(pipeline: Pipeline): string[] {
  return [...(pipeline.outputs?.entries() ?? [])]
    .filter(([, output]) => output.flows?.size > 0)
    .map(([key]) => key);
}

/**
 * The pipeline outputs a Launch waits for: the ones its caller awaits when it
 * named them (a Child Launch, checked by child-launches' validate), else every
 * output fed by a Flow, leaving out one without Flows instead of keeping the
 * Launch running forever.
 */
export function requiredOutputs({
  pipeline,
  awaitedOutputs,
}: FinishRule): string[] {
  return awaitedOutputs?.length > 0 ? awaitedOutputs : fedOutputs(pipeline);
}

/**
 * Whether such a Launch can ever finish: it needs at least one output that a
 * Flow can fill.
 */
export function canFinish(launch: FinishRule): boolean {
  return requiredOutputs(launch).length > 0;
}

/**
 * A Launch is finished when every required pipeline output has a value,
 * counted once per output however many Flows feed it.
 */
export function isFinished(
  launch: FinishRule,
  filled: { has(output: string): boolean }
): boolean {
  const required = requiredOutputs(launch);
  return required.length > 0 && required.every((key) => filled.has(key));
}
