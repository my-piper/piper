import { toInstance, validate } from "utils/transform";
import { Deploy } from "models/deploy";
import { DeployRequest } from "models/deploy-request";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { LAUNCHED_FIELDS } from "packages/projects/launched-fields";
import { checkAddress } from "./claim";
import { freeze } from "./deploys";

/**
 * Deploys a Project at the request's address, without a Draft. Allowed to its
 * owner, the members of its Team and admins (ADR 0012); the Deploy keeps the
 * owner. An address the Project holds is its own; a new one is the user's own
 * prefix or none, any prefix for admins (#775). See `freeze` for what refuses
 * it.
 */
export async function deployProject(
  currentUser: User | undefined,
  projectId: string,
  body: object
): Promise<Deploy> {
  const project = await loadProject(
    currentUser,
    projectId,
    "deploy",
    LAUNCHED_FIELDS
  );

  const request = toInstance(body, DeployRequest);
  await validate(request);
  await checkAddress(currentUser, project._id, request);

  return await freeze(project, request, currentUser);
}
