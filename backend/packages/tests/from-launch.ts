import { Launch } from "models/launch";
import { ENDED_STATUSES, LaunchRunStatus } from "models/launch-run";
import { Check, TestCaseDraft } from "models/test-case";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import { loadProject } from "packages/access/projects";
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
 * A Test Case drafted from an ended Launch of a Project the user may edit
 * (ADR 0040), for the editor to name and adjust: the inputs the Launch was
 * given, and a Check per output it produced, `equals` its value for a scalar
 * or json and `produced` for media. Only what the Project's pipeline has now
 * is kept, so the draft fits it. Nothing is stored.
 */
export async function testCaseFromLaunch(
  currentUser: User,
  launchId: string
): Promise<TestCaseDraft> {
  const stored = await loadLaunch<{
    status?: LaunchRunStatus;
    launchRequest?: object;
  }>(currentUser, launchId, "view", { status: 1, launchRequest: 1 });
  const projectId = stored.project?._id;
  if (!projectId) {
    throw new DataError("This launch belongs to no project");
  }
  const { pipeline } = await loadProject(currentUser, projectId, "edit", {
    pipeline: 1,
  });
  if (!stored.status || !ENDED_STATUSES.includes(stored.status)) {
    throw new DataError("This launch is still running");
  }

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
    } else if (input.required && !isEmpty(input.default)) {
      // the Launch ran on the default: a case must send a required input
      if (fits(input.default, input.type)) {
        inputs.set(key, input.default);
      }
    }
  }

  const { outputs } = await state(launchId);
  const checks: Check[] = [];
  for (const [key, { type }] of pipeline?.outputs ?? new Map()) {
    const value = outputs?.get(key) as unknown;
    if (isEmpty(value)) {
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
