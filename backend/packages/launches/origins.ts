import { toInstance, toPlain, validate } from "utils/transform";
import { DataError } from "types/errors";
import isPlainObject from "lodash/isPlainObject";
import merge from "lodash/merge";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { callerHop, Launch, LaunchDeploy, LaunchOptions } from "models/launch";
import { LaunchRequest } from "models/launch-request";
import { Project } from "models/project";
import { TestCase } from "models/test-case";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { checkCallable } from "packages/deploy/archived";
import { LAUNCHED_FIELDS } from "packages/projects/launched-fields";
import { projectScope } from "packages/projects/project-scope";
import { run } from "./launching";

// Where a Launch starts decides what it runs (each function below says it):
//
// | Origin              | Launch request                     | Scope | Named Deploy |
// | ------------------- | ---------------------------------- | ----- | ------------ |
// | the Playground      | the Project's with the body over   | none  | no           |
// | a Deploy            | its frozen one with the inputs over| yes   | yes          |
// | a Test Case         | its inputs, the canvas Node values | yes   | no           |
// | a Test Case, Draft  | as a call of the Draft's Deploy    | yes   | no           |
//
// Nothing else calls `run`.

/** What a Launch runs, from its origin. */
type Started = Pick<Launch, "pipeline" | "launchRequest" | "environment"> & {
  project?: Project;
} & Partial<
    Pick<
      Launch,
      | "scope"
      | "calledVia"
      | "deploy"
      | "parent"
      | "parentNode"
      | "callers"
      | "depth"
      | "awaitedOutputs"
    >
  >;

// Starts the Launch for the launcher. It copies the Project, owner included,
// so the owner keeps seeing it. `notify` tells whether it notifies its
// watchers through sockets; a preset `id` lets a caller record the Launch
// before it starts.
async function start(
  launcher: Pick<User, "_id">,
  { project, ...started }: Started,
  { comment, notify, id }: { comment: string; notify: boolean; id?: string }
): Promise<Launch> {
  const owner = project?.createdBy?._id;
  return await run(
    {
      ...started,
      launchedBy: new User({ _id: launcher._id }),
      project: new Project({
        _id: project?._id,
        title: project?.title,
        ...(owner && { createdBy: new User({ _id: owner }) }),
      }),
      options: new LaunchOptions({ notify }),
      comment,
    },
    id ? { id } : {}
  );
}

/**
 * Launches a Project the user may launch from the Playground: its saved
 * Pipeline and Environment, with the body's values over its launch request.
 * It runs in no Scope, so it never waits for a Deploy's calls (ADR 0034).
 */
export async function launchProject(
  currentUser: User | undefined,
  projectId: string,
  body: object
): Promise<Launch> {
  const project = await loadProject(
    currentUser,
    projectId,
    "launch",
    LAUNCHED_FIELDS
  );
  const launchRequest = toInstance(
    merge(toPlain(project.launchRequest), body),
    LaunchRequest
  );
  await validate(launchRequest);

  const { pipeline, environment } = project;
  return await start(
    currentUser,
    { project, pipeline, launchRequest, environment },
    { comment: "UI call", notify: true }
  );
}

/** What a caller may change of a Deploy's launch request: its inputs. */
export type DeployLaunchRequest = { inputs?: unknown };

export type DeployLaunchOptions = {
  comment: string;
  // how the Deploy was called: "child" with `parent`
  via: "api" | "mcp" | "child";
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
 * `launchDeploy` builds it itself; callers check a batch with it up front.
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
 * as it is now (ADR 0034) and records the Deploy's address, which
 * `list_launches` filters on.
 * Every call of a Deploy ends here, so here a Deploy of an Archived Project
 * refuses it with ForbiddenError (ADR 0042).
 */
export async function launchDeploy(
  deploy: Deploy,
  request: DeployLaunchRequest,
  launcher: Pick<User, "_id">,
  { comment, via, notify, parent, id, awaitedOutputs }: DeployLaunchOptions
): Promise<Launch> {
  await checkCallable(deploy);
  const { prefix, slug } = deploy;
  return await start(
    launcher,
    {
      ...(await frozen(deploy, request)),
      deploy: new LaunchDeploy({ prefix: prefix || null, slug }),
      calledVia: via,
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
    },
    { comment, notify, id }
  );
}

// what a call of the Deploy runs, in its Project's Scope
async function frozen(deploy: Deploy, request: DeployLaunchRequest) {
  const { project, pipeline, environment } = deploy;
  const launchRequest = await deployLaunchRequest(deploy, request);
  const scope = await projectScope(project?._id);
  return { project, pipeline, environment, launchRequest, scope };
}

/** What a Test Case runs on: the saved Project or a Draft of it. */
export type CaseTarget = { project: Project } | { draft: DeployDraft };

/**
 * Launches a Test Case (ADR 0040) in its Project's Scope, with the `id` its
 * Test Run recorded. On the saved Project it runs the case's inputs with the
 * values the canvas gives the Nodes; on a Draft it runs as a call of its
 * Deploy would, strict inputs included (ADR 0037). It names no Deploy, so the
 * Deploy's launches never count it, and it runs on an Archived Project too.
 */
export async function launchTestCase(
  launcher: Pick<User, "_id">,
  target: CaseTarget,
  testCase: TestCase,
  id: string
): Promise<Launch> {
  const onDraft = "draft" in target;
  const started = onDraft
    ? await frozen(toInstance(toPlain(target.draft), Deploy), {
        inputs: Object.fromEntries(testCase.inputs ?? []),
      })
    : {
        project: target.project,
        pipeline: target.project.pipeline,
        environment: target.project.environment,
        launchRequest: caseLaunchRequest(target.project, testCase),
        scope: await projectScope(target.project._id),
      };
  return await start(
    launcher,
    { ...started, calledVia: "test" },
    {
      comment: `Test case "${testCase.name}"${onDraft ? ` on the draft ${target.draft._id}` : ""}`,
      // the Tests tab polls the run; the launcher's lists need no event
      notify: false,
      id,
    }
  );
}

/**
 * The Launch Request of a case: exactly its inputs, with the values the
 * canvas gives the Nodes. It never takes the canvas's pipeline inputs, nor
 * its choice of Nodes to run (ADR 0040).
 */
function caseLaunchRequest(project: Project, testCase: TestCase) {
  const { nodes } = toPlain(project.launchRequest ?? new LaunchRequest()) as {
    nodes?: object;
  };
  return toInstance(
    { inputs: Object.fromEntries(testCase.inputs ?? []), nodes: nodes ?? {} },
    LaunchRequest
  );
}
