import clickhouse from "core-kit/packages/clickhouse";
import { PipelineMessage } from "models/pipeline-message";
import { User } from "models/user";
import { loadLaunch, loadProject } from "packages/access";
import sql from "sql-bricks";
import { toModels } from "utils/models";
import { checkAdmin, isAdmin } from "utils/roles";

type MessagesFilter = { launch?: string; project?: string };

/** Pipeline Messages of a Launch or Project the user can view, newest first. */
export async function listMessages(
  currentUser: User,
  { launch, project }: MessagesFilter
): Promise<PipelineMessage[]> {
  await checkMessagesAccess(currentUser, { launch, project });

  const query = (() => {
    let query = sql
      .select()
      .from("pipeline_messages")
      .orderBy("createdAt desc");
    if (launch) {
      query = query.where({ launch });
    }
    if (project) {
      query = query.where({ project });
    }
    return query.toString();
  })();
  const result = await clickhouse.query({ query, format: "JSONEachRow" });
  return toModels(await result.json(), PipelineMessage);
}

// Messages of a launch need launch access, of a project project access; a
// launch or project the user may not see looks missing (ADR 0008). Reading
// every message without a filter is for admins only.
async function checkMessagesAccess(
  user: User,
  { launch, project }: MessagesFilter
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
