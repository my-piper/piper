import mongo from "app/mongo";
import { ErrorGroup, ErrorsOrigin, ProjectErrors } from "models/error-groups";
import { StatsPeriod } from "models/project-stats";
import { User } from "models/user";
import { loadProject } from "packages/access";
import { periodDays, periodStart } from "packages/projects/period";
import { loadLaunchSettings } from "packages/settings/launch-settings";
import { errorSummary } from "packages/launches/error-summary";
import { DataError } from "types/errors";
import { toInstance } from "utils/transform";

/** The Error Groups a Project's errors answer at most. */
export const ERROR_GROUPS_LIMIT = 100;

// the Launches an origin counts, as the launches list's `parent` picks them
const PARENT: Record<ErrorsOrigin, object> = {
  all: {},
  direct: { parent: null },
  called: { parent: { $ne: null } },
};

// where a Launch came from (LaunchOrigin): a Deploy Launch stored before
// `calledVia` (#545) was called through the API
const ORIGIN = {
  $switch: {
    branches: [
      {
        case: {
          $or: [
            { $eq: ["$calledVia", "child"] },
            { $ne: [{ $ifNull: ["$parent", null] }, null] },
          ],
        },
        then: "child",
      },
      {
        case: { $in: ["$calledVia", ["api", "mcp", "draft", "test"]] },
        then: "$calledVia",
      },
      { case: { $ne: [{ $ifNull: ["$deploy", null] }, null] }, then: "api" },
    ],
    default: "ui",
  },
};

// a Launch's failures, or its errors with no Node when it stored none
// (before #784); migration 000041 turned those into failures already
const FAILURES = {
  $cond: [
    { $gt: [{ $size: { $ifNull: ["$failures", []] } }, 0] },
    "$failures",
    {
      $map: {
        input: { $ifNull: ["$errors", []] },
        as: "error",
        in: { node: "", message: "$$error" },
      },
    },
  ],
};

type GroupRow = {
  _id: { node: string; signature: string; kind: "user" | "app" };
  launches: number;
  firstSeen: Date;
  lastSeen: Date;
  latest: {
    message: string;
    cause?: string | null;
    nodeTitle?: string | null;
  };
  origins: string[];
};

/**
 * The Error Groups of a Project's failed Launches (status `error`, not
 * interrupted) started in the period, from `origin`, with the number of
 * failed Launches they come from. A Launch counts once in each group its
 * failures fall in. Read from the `launches` documents, so the period may
 * not be longer than the Launch retention (`keepDays`, ADR 0024): a longer
 * one is a DataError.
 */
export async function listErrorGroups(
  currentUser: User,
  projectId: string,
  { period, origin }: { period: StatsPeriod; origin: ErrorsOrigin },
  now = new Date()
): Promise<ProjectErrors> {
  const project = await loadProject(currentUser, projectId, "view", {
    _id: 1,
  });
  const { keepDays } = await loadLaunchSettings();
  if (periodDays(period) > keepDays) {
    throw new DataError(
      `Launches are kept for ${keepDays} days: choose a period of at most ${keepDays} days`,
      { code: "period_exceeds_retention", keepDays }
    );
  }

  const since = periodStart(period, now);
  const match = {
    "project._id": project._id,
    status: "error",
    launchedAt: { $gte: since },
    ...PARENT[origin],
  };
  // one read for the count and the groups, so a group's share of the failed
  // Launches never passes 100%
  const [{ failed, rows }] = await mongo.launches
    .aggregate<{ failed: { count: number }[]; rows: GroupRow[] }>([
      { $match: match },
      {
        $facet: {
          failed: [{ $count: "count" }],
          rows: [
            {
              $project: {
                launchedAt: 1,
                origin: ORIGIN,
                failure: FAILURES,
              },
            },
            { $unwind: "$failure" },
            // one row per Launch and group
            {
              $group: {
                _id: {
                  launch: "$_id",
                  node: { $ifNull: ["$failure.node", ""] },
                  signature: {
                    $ifNull: ["$failure.signature", "$failure.message"],
                  },
                  kind: { $ifNull: ["$failure.kind", "app"] },
                },
                launchedAt: { $first: "$launchedAt" },
                origin: { $first: "$origin" },
                message: { $first: "$failure.message" },
                cause: { $first: "$failure.cause" },
                nodeTitle: { $first: "$failure.nodeTitle" },
              },
            },
            {
              $group: {
                _id: {
                  node: "$_id.node",
                  signature: "$_id.signature",
                  kind: "$_id.kind",
                },
                launches: { $sum: 1 },
                firstSeen: { $min: "$launchedAt" },
                lastSeen: { $max: "$launchedAt" },
                latest: {
                  $top: {
                    sortBy: { launchedAt: -1 },
                    output: {
                      message: "$message",
                      cause: "$cause",
                      nodeTitle: "$nodeTitle",
                    },
                  },
                },
                origins: { $addToSet: "$origin" },
              },
            },
            {
              $sort: {
                launches: -1,
                lastSeen: -1,
                "_id.node": 1,
                "_id.signature": 1,
                "_id.kind": 1,
              },
            },
            { $limit: ERROR_GROUPS_LIMIT },
          ],
        },
      },
    ])
    .toArray();
  const failedLaunches = failed[0]?.count ?? 0;

  return new ProjectErrors({
    keepDays,
    since,
    failedLaunches,
    groups: rows.map(
      ({ _id, launches, firstSeen, lastSeen, latest, origins }) =>
        toInstance(
          {
            ..._id,
            ...(latest.nodeTitle && { nodeTitle: latest.nodeTitle }),
            sample: latest.message,
            summary: errorSummary({
              message: latest.message,
              cause: latest.cause ?? undefined,
            }),
            launches,
            firstSeen,
            lastSeen,
            origins: [...origins].sort(),
          },
          ErrorGroup
        )
    ),
  });
}
