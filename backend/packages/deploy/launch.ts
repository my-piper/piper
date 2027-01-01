import { toInstance, toPlain, validate } from "utils/transform";
import { DataError } from "types/errors";
import isPlainObject from "lodash/isPlainObject";
import merge from "lodash/merge";
import { Deploy } from "models/deploy";
import {
  callerHop,
  Launch,
  LaunchCalledVia,
  LaunchDeploy,
  LaunchOptions,
} from "models/launch";
import { LaunchRequest } from "models/launch-request";
import { Project } from "models/project";
import { User } from "models/user";
import { run } from "packages/launches/launching";
import { projectScope } from "packages/projects/project-scope";
import { checkCallable } from "./archived";

/** What a caller may change of a Deploy's launch request: its inputs. */
export type DeployLaunchRequest = { inputs?: unknown };

export type DeployLaunchOptions = {
  comment: string;
  // how the Deploy was called: "child" with `parent`
  via: LaunchCalledVia;
  // whether the launch notifies its watchers through sockets
  notify: boolean;
  // the launch this one is a Child Launch of, and its node that starts it
  parent?: {
    launch: Pick<Launch, "_id" | "depth" | "project" | "callers">;
    node: string;
  };
  // a preset id lets a caller record the launch before it starts
  id?: string;
  // the pipeline outputs a Child Launch's caller awaits, checked by the caller
  awaitedOutputs?: string[];
};

/**
 * Throws DataError naming every required input the caller left out or sent as
 * `null`, on a Deploy whose callers must send them (ADR 0037). `false`, `0`
 * and `""` are values.
 */
function checkRequiredInputs(
  { strictInputs, pipeline }: Deploy,
  inputs: Record<string, unknown>
): void {
  if (!strictInputs) {
    return;
  }
  const missing = [...(pipeline?.inputs ?? [])]
    .filter(([id, { required }]) => required && (inputs[id] ?? null) === null)
    .map(([id]) => id);
  if (missing.length > 0) {
    throw new DataError(`Missing required inputs: ${missing.join(", ")}`, {
      missing,
    });
  }
}

/**
 * The Deploy's launch request with the caller's inputs merged over its own:
 * nothing else of the request changes, as the Deploy froze it. Throws
 * DataError when the inputs aren't an object, lack a required one or the
 * result is invalid.
 * `launch` builds it itself; callers check a batch with it up front.
 */
export async function deployLaunchRequest(
  deploy: Deploy,
  { inputs }: DeployLaunchRequest
): Promise<LaunchRequest> {
  if (inputs !== undefined && inputs !== null && !isPlainObject(inputs)) {
    throw new DataError("Launch inputs must be an object");
  }
  checkRequiredInputs(deploy, (inputs ?? {}) as Record<string, unknown>);
  const launchRequest = toInstance(
    merge(
      // a Deploy frozen without inputs or node inputs still launches
      { inputs: {}, nodes: {} },
      toPlain(deploy.launchRequest ?? new LaunchRequest()),
      { inputs: inputs ?? {} }
    ),
    LaunchRequest
  );
  await validate(launchRequest);
  return launchRequest;
}

/**
 * Launches a Deploy for a user, through HTTP or as a Child Launch: the Launch
 * runs the frozen Pipeline and Environment in its Project's concurrency Scope
 * as it is now (ADR 0034), copies its
 * Project, owner included, so the owner keeps seeing it, and records the
 * Deploy's address, which `list_launches` filters on.
 * Every call of a Deploy ends here, so here a Deploy of an Archived Project
 * refuses it with ForbiddenError (ADR 0042); a Draft's launches ("draft",
 * "test") are the Project's own and still run.
 */
export async function launch(
  deploy: Deploy,
  request: DeployLaunchRequest,
  launcher: Pick<User, "_id">,
  { comment, via, notify, parent, id, awaitedOutputs }: DeployLaunchOptions
): Promise<Launch> {
  const { project, pipeline, environment, prefix, slug } = deploy;
  if (via !== "draft" && via !== "test") {
    await checkCallable(deploy);
  }
  const launchRequest = await deployLaunchRequest(deploy, request);
  const scope = await projectScope(project?._id);
  return await run(
    {
      launchedBy: new User({ _id: launcher._id }),
      project: new Project({
        _id: project?._id,
        title: project?.title,
        ...(project?.createdBy?._id && {
          createdBy: new User({ _id: project.createdBy._id }),
        }),
      }),
      // a Launch of a Draft names no Deploy, so the Deploy's launches and
      // stats never count it: a Test Run's ("test"), and the Draft tests
      // made before Test Runs ("draft")
      ...(via !== "draft" &&
        via !== "test" && {
          deploy: new LaunchDeploy({ prefix: prefix || null, slug }),
        }),
      calledVia: via,
      pipeline,
      launchRequest,
      environment,
      scope,
      ...(parent && {
        parent: parent.launch._id,
        parentNode: parent.node,
        callers: [
          ...(parent.launch.callers ?? []),
          callerHop(parent.launch.project._id, parent.node),
        ],
        depth: (parent.launch.depth || 0) + 1,
        ...(awaitedOutputs?.length && { awaitedOutputs }),
      }),
      options: new LaunchOptions({ notify }),
      comment,
    },
    id ? { id } : {}
  );
}
