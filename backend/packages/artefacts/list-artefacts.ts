import mongo from "app/mongo";
import { LaunchArtefact } from "models/launch";
import { User, UserRole } from "models/user";
import { toModels } from "utils/models";
import { checkRoles } from "utils/roles";

const PAGE_SIZE = 20;

export type ArtefactsQuery = {
  type?: string;
  project?: string;
  launch?: string;
  node?: string;
  /** Artefacts before this cursor, newest first. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

/**
 * A page of the Launch Artefacts of the user's Launches, newest first; admins
 * see every one. A page shorter than its size is the last one (ADR 0028).
 */
export async function listArtefacts(
  currentUser: User,
  { type, project, launch, node, cursor, limit = PAGE_SIZE }: ArtefactsQuery
): Promise<LaunchArtefact[]> {
  const documents = await mongo.launchArtefacts
    .find({
      ...(checkRoles(currentUser, UserRole.admin)
        ? {}
        : { "launchedBy._id": currentUser._id }),
      ...(type ? { type } : {}),
      ...(project ? { project } : {}),
      ...(launch ? { launch } : {}),
      ...(node ? { node } : {}),
      ...(cursor ? { cursor: { $lt: cursor } } : {}),
    })
    .sort({ cursor: -1 })
    .limit(limit)
    .toArray();

  return toModels(documents, LaunchArtefact);
}
