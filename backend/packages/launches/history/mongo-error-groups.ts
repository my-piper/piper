import mongo from "app/mongo";
import { ErrorsOrigin } from "models/error-groups";
import { ErrorGroupRow, ErrorGroupsQuery } from "./store";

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

type Row = Omit<ErrorGroupRow, "node" | "signature" | "kind"> & {
  _id: Pick<ErrorGroupRow, "node" | "signature" | "kind">;
};

/** `LaunchHistory.errorGroups`, in one aggregation. */
export async function readErrorGroups({
  project,
  since,
  origin,
  limit,
}: ErrorGroupsQuery): Promise<{ failed: number; groups: ErrorGroupRow[] }> {
  // one read for the count and the groups, so a group's share of the failed
  // Launches never passes 100%
  const [{ failed, rows }] = await mongo.launches
    .aggregate<{ failed: { count: number }[]; rows: Row[] }>([
      {
        $match: {
          "project._id": project,
          status: "error",
          launchedAt: { $gte: since },
          ...PARENT[origin],
        },
      },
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
            { $limit: limit },
          ],
        },
      },
    ])
    .toArray();
  return {
    failed: failed[0]?.count ?? 0,
    groups: rows.map(({ _id, ...row }) => ({ ..._id, ...row })),
  };
}
