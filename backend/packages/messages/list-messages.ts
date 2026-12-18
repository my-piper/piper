import clickhouse from "app/clickhouse";
import {
  ListedPipelineMessage,
  PipelineMessage,
} from "models/pipeline-message";
import { User } from "models/user";
import { loadLaunch, loadProject } from "packages/access";
import { toModels } from "utils/models";
import { checkAdmin, isAdmin } from "utils/roles";
import { cursorsOf, decodeMessagesCursor } from "./messages-cursor";

const PAGE_SIZE = 50;

export type MessagesQuery = {
  launch?: string;
  project?: string;
  /** The `cursor` of the last message of the page before, opaque. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

/**
 * A page of the Pipeline Messages of a Launch or Project the user can view,
 * newest first, each with the `cursor` that reads the page after it. A page
 * shorter than its size is the last one (ADR 0028).
 *
 * The order is total, `createdAt desc, launch, node, type, message`, as the
 * table has no ID: a cursor names the second of its message and how many of
 * that second were sent, and the next page skips those within the second.
 */
export async function listMessages(
  currentUser: User,
  { launch, project, cursor, limit = PAGE_SIZE }: MessagesQuery
): Promise<ListedPipelineMessage[]> {
  const after = cursor ? decodeMessagesCursor(cursor) : null;
  await checkMessagesAccess(currentUser, { launch, project });

  const where = [
    ...(launch ? ["launch = {launch: String}"] : []),
    ...(project ? ["project = {project: String}"] : []),
    // the sort key, so ClickHouse reads only the parts up to the cursor
    ...(after ? ["createdAt <= toDateTime({second: UInt32})"] : []),
  ];
  const query = [
    "SELECT createdAt, project, launch, node, type, message",
    "FROM pipeline_messages",
    ...(where.length > 0 ? [`WHERE ${where.join(" AND ")}`] : []),
    "ORDER BY createdAt DESC, launch, node, type, message",
    // the messages of the cursor's second come first: skip those sent
    after
      ? "LIMIT {limit: UInt32} OFFSET {sent: UInt32}"
      : "LIMIT {limit: UInt32}",
  ].join("\n");
  const result = await clickhouse.query({
    query,
    format: "JSONEachRow",
    query_params: {
      ...(launch ? { launch } : {}),
      ...(project ? { project } : {}),
      ...(after ?? {}),
      limit,
    },
  });

  const messages = toModels(await result.json(), PipelineMessage);
  const cursors = cursorsOf(
    messages.map(({ createdAt }) => Math.floor(createdAt.getTime() / 1000)),
    after
  );
  return messages.map(
    (message, i) =>
      new ListedPipelineMessage({ ...message, cursor: cursors[i] })
  );
}

// Messages of a launch need launch access, of a project project access; a
// launch or project the user may not see looks missing (ADR 0008). Reading
// every message without a filter is for admins only.
async function checkMessagesAccess(
  user: User,
  { launch, project }: Pick<MessagesQuery, "launch" | "project">
) {
  if (!launch && !project) {
    checkAdmin(user);
    return;
  }
  if (isAdmin(user)) {
    return;
  }
  if (launch) {
    await loadLaunch(user, launch, "view");
  }
  if (project) {
    await loadProject(user, project, "view");
  }
}
