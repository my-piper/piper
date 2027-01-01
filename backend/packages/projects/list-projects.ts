import mongo from "app/mongo";
import escapeRegExp from "lodash/escapeRegExp";
import { Project } from "models/project";
import { User } from "models/user";
import { accessibleProjects, withAccess } from "packages/access/projects";
import { toModels } from "utils/models";
import { withUserNames } from "packages/users/user-names";
import { withTeamNames } from "./teams";

const PAGE_SIZE = 20;

/**
 * The Mongo filter that leaves Archived Projects out unless they are asked
 * for: the projects list and what is counted from it show the same set (ADR
 * 0042).
 */
export function archivedFilter(archived?: boolean) {
  return archived ? {} : { archive: null };
}
// the `team` filter value for projects without a Team
const PERSONAL = "personal";

export type ProjectsQuery = {
  /** Part of the title, in any case. */
  search?: string;
  /** Projects with all of these tags. */
  tags?: string[];
  /** Projects in this group (folder). */
  group?: string;
  /** Projects outside any group, when no group is asked. */
  ungrouped?: boolean;
  /** A Team's ID, or "personal" for projects without a Team. */
  team?: string;
  /** With Archived Projects, which are left out otherwise (ADR 0042). */
  archived?: boolean;
  /** Projects before this cursor, newest first. */
  cursor?: string;
  /** The page size of the list, PAGE_SIZE by default; the export reads all. */
  limit?: number;
};

/**
 * The Mongo filter for the Projects the user may open that match the query;
 * the projects list and the export read the same set.
 */
export async function projectsFilter(
  currentUser: User,
  { tags, group, ungrouped, search, team, archived, cursor }: ProjectsQuery
) {
  return {
    ...(search
      ? { title: { $regex: new RegExp(escapeRegExp(search), "i") } }
      : {}),
    ...(tags?.length > 0 ? { tags: { $all: tags } } : {}),
    ...(group ? { group } : ungrouped ? { group: null } : {}),
    ...(team === PERSONAL
      ? { "team._id": null }
      : team
        ? { "team._id": team }
        : {}),
    ...archivedFilter(archived),
    ...(cursor ? { cursor: { $lt: cursor } } : {}),
    ...(await accessibleProjects(currentUser)),
  };
}

/**
 * A page of the Projects the user may open, newest first, with the fields
 * the projects list shows, the current names of their Teams and authors and
 * what the user may do with each (`access`).
 * A page shorter than its size is the last one (ADR 0028).
 */
export async function listProjects(
  currentUser: User,
  query: ProjectsQuery
): Promise<Project[]> {
  const { limit = PAGE_SIZE } = query;
  const projects = toModels(
    await mongo.projects
      .find(await projectsFilter(currentUser, query), {
        projection: {
          _id: 1,
          tags: 1,
          group: 1,
          team: 1,
          lock: 1,
          archive: 1,
          createdAt: 1,
          createdBy: 1,
          title: 1,
          updatedAt: 1,
          updatedBy: 1,
          "pipeline.thumbnail": 1,
          "pipeline.description": 1,
          "pipeline.version": 1,
          cursor: 1,
        },
      })
      .sort({ cursor: -1 })
      .limit(limit)
      .toArray(),
    Project
  );

  await withTeamNames(projects);
  await withAccess(currentUser, projects);
  await withUserNames(
    projects.flatMap(({ lock, archive }) => [lock, archive].filter(Boolean))
  );
  return await withUserNames(projects);
}
