import mongo from "app/mongo";
import { toInstance } from "utils/transform";
import omit from "lodash/omit";
import { Launch, LaunchInput } from "models/launch";
import { Pipeline } from "models/pipeline";
import { Project, ProjectTeam } from "models/project";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import {
  allowsProject,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "packages/access/projects";
import { withTeamNames } from "packages/projects/teams";
import { withUserNames } from "packages/users/user-names";
import * as launching from "./launching";
import { readLaunch } from "./reader";
import { createLogger } from "utils/logger";

const logger = createLogger("get-launch");

/**
 * A Launch the user may see, with its pipeline (live, else archived, ADRs
 * 0025 and 0027), its inputs given by their default read from it (#950) and
 * the current Team and SLA of its Project, without its environment: it holds the
 * Project's secrets, encrypted.
 */
export async function getLaunch(
  currentUser: User,
  _id: string
): Promise<Launch> {
  const stored = await loadLaunch(currentUser, _id, "view", "all");
  const launch = toInstance(
    omit(stored, "environment", "archived", "pipelineHash", "pipeline"),
    Launch
  );

  // optional in the response
  const pipeline = await ranPipeline(_id);
  if (pipeline) {
    launch.pipeline = pipeline;
  }

  await withInputDefaults(launch);
  await withCurrentProject(currentUser, launch.project);
  await withUserNames([launch]);
  return launch;
}

/** The pipeline a Launch ran; null when it is not kept anymore. */
export async function ranPipeline(_id: string): Promise<Pipeline | null> {
  return await readLaunch(_id, (view) => view.pipeline());
}

// The launch's copy of its Project names the Project's current Team, as the
// Team is never copied onto launches (ADR 0012); personal projects have none.
// It carries the current SLA too, by which every Launch is judged (#1180).
// Only users who may open the Project see them: a launcher removed from the
// Team, or one who launched through a Deploy, gets neither.
async function withCurrentProject(user: User, project: Project | null) {
  if (!project?._id) {
    return;
  }
  delete project.team;
  delete project.slaSeconds;
  const stored = await mongo.projects.findOne<
    ProjectRef & { slaSeconds?: number }
  >(
    { _id: project._id },
    { projection: { ...PROJECT_ACCESS_FIELDS, slaSeconds: 1 } }
  );
  if (!stored?.team?._id && !stored?.slaSeconds) {
    return;
  }
  if (!(await allowsProject(user, stored, "view"))) {
    return;
  }
  if (stored.slaSeconds) {
    project.slaSeconds = stored.slaSeconds;
  }
  if (!stored.team?._id) {
    return;
  }
  const [named] = await withTeamNames([{ team: stored.team }]);
  if (named.team) {
    project.team = new ProjectTeam(named.team);
  }
}

// Fills in the data of the Launch's inputs stored as their default
// (`fromDefault`) from its pipeline. Without a pipeline they stay references.
async function withInputDefaults(launch: Launch): Promise<Launch> {
  const { inputs, pipeline } = launch;
  if (!inputs || !pipeline?.inputs) {
    return launch;
  }
  for (const [id, input] of inputs) {
    const definition = pipeline.inputs.get(id);
    if (
      !input.fromDefault ||
      definition?.default === undefined ||
      definition.default === null
    ) {
      continue;
    }
    try {
      inputs.set(
        id,
        new LaunchInput({
          title: input.title,
          type: input.type,
          order: input.order,
          data: await launching.getIOData(
            launch._id,
            null,
            "inputs",
            id,
            input.type,
            definition.default
          ),
        })
      );
    } catch (e) {
      // a default its type cannot read stays a marker: the Launch reads on
      logger.warn(e, `Can't read the default of input ${id}`);
    }
  }
  return launch;
}
