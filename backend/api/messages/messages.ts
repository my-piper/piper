import api from "app/api";
import mongo from "app/mongo";
import clickhouse from "core-kit/packages/clickhouse";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { NotFoundError } from "core-kit/types/errors";
import { PipelineMessage } from "models/pipeline-message";
import { User } from "models/user";
import { checkLaunchVisible } from "packages/launches/access";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
  ProjectRef,
} from "packages/projects/access";
import sql from "sql-bricks";
import { checkAdmin, checkLogged, handle, isAdmin, toModels } from "utils/http";
import { PipelineMessagesFilter } from "./models/messages-filter";

api.get(
  "/api/pipeline-messages",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, PipelineMessagesFilter);
    await validate(filter);

    const { launch, project } = filter;
    await checkMessagesAccess(currentUser, { launch, project });

    const messages = toModels(
      await (
        await clickhouse.query({
          query: (() => {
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
          })(),
          format: "JSONEachRow",
        })
      ).json(),
      PipelineMessage
    );

    return messages.map((m) => toPlain(m));
  })
);

// Messages of a launch need launch access, of a project project access; a
// launch or project the user may not see looks missing (ADR 0008). Reading
// every message without a filter is for admins only.
async function checkMessagesAccess(
  user: User,
  { launch, project }: { launch?: string; project?: string }
) {
  if (!launch && !project) {
    checkAdmin(user);
    return;
  }
  if (isAdmin(user)) {
    return;
  }
  if (launch) {
    await checkLaunchVisible(user, launch);
  }
  if (project) {
    const stored = await mongo.projects.findOne<ProjectRef>(
      { _id: project },
      { projection: PROJECT_ACCESS_FIELDS }
    );
    if (!stored) {
      throw new NotFoundError();
    }
    await checkProjectAccess(user, stored);
  }
}
