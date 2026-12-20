import mongo from "app/mongo";
import { DataError } from "types/errors";
import escapeRegExp from "lodash/escapeRegExp";
import { Project } from "models/project";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";
import { toModels } from "utils/models";
import { isAdmin } from "utils/roles";

// "/" in a group name nests folders, spaces around it are not significant
const SEPARATOR = "/";
const MAX_LENGTH = 100;

function toSegments(path: string): string[] {
  return path
    .split(SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Renames or moves a group (folder) with every folder below it on the
 * Projects the user may edit, or on every Project for admins; a viewer's
 * rename leaves the Projects of the Teams they view alone (ADR 0030). Returns how
 * many Projects were moved.
 */
export async function renameGroup(
  currentUser: User,
  { from: fromPath, to: toPath }: { from: string; to: string }
): Promise<number> {
  const from = toSegments(fromPath);
  const to = toSegments(toPath);
  if (from.length === 0 || to.length === 0) {
    throw new DataError("Folder name can't be empty");
  }
  // a folder can't become its own subfolder
  if (
    to.length > from.length &&
    from.every((segment, i) => segment === to[i])
  ) {
    throw new DataError("Folder can't be moved into itself");
  }

  // the folder itself and every folder below it
  const prefix = from
    .map((s) => escapeRegExp(s))
    .join(`\\s*${escapeRegExp(SEPARATOR)}\\s*`);
  const projects = toModels(
    await mongo.projects
      .find(
        {
          group: { $regex: new RegExp(`^\\s*${prefix}\\s*(/|$)`) },
          // admins rename the folder on every project, as before
          ...(isAdmin(currentUser)
            ? {}
            : await accessibleProjects(currentUser, { edit: true })),
        },
        { projection: { group: 1 } }
      )
      .toArray(),
    Project
  );

  const updates = projects.map(({ _id, group }) => ({
    _id,
    group: [...to, ...toSegments(group).slice(from.length)].join(SEPARATOR),
  }));
  if (updates.some(({ group }) => group.length > MAX_LENGTH)) {
    throw new DataError("Folder name is too long");
  }

  if (updates.length > 0) {
    await mongo.projects.bulkWrite(
      updates.map(({ _id, group }) => ({
        updateOne: { filter: { _id }, update: { $set: { group } } },
      }))
    );
  }

  return updates.length;
}
