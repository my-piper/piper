import { Launch } from "models/launch";
import { ENDED_STATUSES, LaunchRunStatus } from "models/launch-run";
import { InterruptCause } from "models/interrupt-cause";
import { Check, TestCaseDraft } from "models/test-case";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import { loadProject } from "packages/access/projects";
import { ranPipeline } from "packages/launches/get-launch";
import { resolveLaunchStatuses } from "packages/launches/launch-status";
import { state } from "packages/launches/launching";
import { DataError } from "types/errors";
import { Primitive } from "types/primitive";
import { toInstance } from "utils/transform";
import { PipelineIOType } from "types/pipeline";
import { checkKindsOf, fitsType, isJson } from "./fit";

/** The longest expected value a drafted Check takes from an output. */
const MAX_EXPECTED_LENGTH = 10_000;

function isEmpty(value: unknown) {
  return value === undefined || value === null || value === "";
}

/**
 * A Test Case drafted from an ended Launch of a Project whose tests the user
 * may change (ADR 0040, ADR 0041), for the editor to name and adjust: the inputs the Launch was
 * given, and a Check per output it produced, `equals` its value for a scalar
 * or json and `produced` for media. Only what the Project's pipeline has now
 * is kept, so the draft fits it. Nothing is stored.
 */
export async function testCaseFromLaunch(
  currentUser: User,
  launchId: string
): Promise<TestCaseDraft> {
  const stored = await loadLaunch<{
    launchedAt: Date;
    startedAt: Date;
    status?: LaunchRunStatus;
    interruptCause?: InterruptCause;
    launchRequest?: object;
    pipelineHash?: string;
  }>(currentUser, launchId, "view", {
    launchedAt: 1,
    startedAt: 1,
    status: 1,
    interruptCause: 1,
    launchRequest: 1,
    pipelineHash: 1,
  });
  const projectId = stored.project?._id;
  if (!projectId) {
    throw new DataError("This launch belongs to no project");
  }
  const { pipeline } = await loadProject(currentUser, projectId, "editTests", {
    pipeline: 1,
  });
  // as the pages show it: an interrupt ends a Launch before its run is
  // recorded on it
  const status = (await resolveLaunchStatuses([stored])).get(launchId);
  if (!status || !ENDED_STATUSES.includes(status.status as LaunchRunStatus)) {
    throw new DataError("This launch is still running");
  }
  // an input the Launch left out took the default it had then
  const ran = await ranPipeline(launchId, stored.pipelineHash);

  const { launchRequest } = toInstance(
    { launchRequest: stored.launchRequest ?? {} },
    Launch
  );
  // only what fits the pipeline as it is now: a value of a type the input
  // or output no longer has would keep the case from being saved
  const fits = (value: Primitive, type: PipelineIOType) =>
    fitsType(value, type) && (type !== "json" || isJson(value as string));

  const given = launchRequest?.inputs ?? new Map<string, Primitive>();
  const inputs = new Map<string, Primitive>();
  for (const [key, input] of pipeline?.inputs ?? new Map()) {
    const value = given.get(key);
    if (!isEmpty(value)) {
      if (fits(value, input.type)) {
        inputs.set(key, value);
      }
    } else if (input.required) {
      // the Launch ran on its default: a case must send a required input
      const used = (ran ?? pipeline)?.inputs?.get(key)?.default;
      if (!isEmpty(used) && fits(used, input.type)) {
        inputs.set(key, used);
      }
    }
  }

  const { outputs } = await state(launchId);
  const checks: Check[] = [];
  for (const [key, { type }] of pipeline?.outputs ?? new Map()) {
    const value = outputs?.get(key) as unknown;
    // a json output may be the empty text, which a Check can compare
    if (type === "json" && value === "" ? false : isEmpty(value)) {
      continue;
    }
    const expected =
      type === "json" || typeof value === "object"
        ? JSON.stringify(value)
        : (value as Primitive);
    const comparable =
      checkKindsOf(type).includes("equals") &&
      fits(expected, type) &&
      !(typeof expected === "string" && expected.length > MAX_EXPECTED_LENGTH);
    checks.push(
      new Check(
        comparable
          ? { output: key, kind: "equals", expected }
          : { output: key, kind: "produced" }
      )
    );
  }
  return new TestCaseDraft({ project: projectId, inputs, checks });
}
