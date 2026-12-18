import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { ListedPipelineMessage } from "models/pipeline-message";
import { listMessages } from "packages/messages/list-messages";
import { checkLogged, handle } from "utils/http";
import { PipelineMessagesFilter } from "./models/messages-filter";

api.get(
  "/api/pipeline-messages",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, PipelineMessagesFilter);
    await validate(filter);

    const { launch, project, cursor, limit } = filter;
    const messages = await listMessages(currentUser, {
      launch,
      project,
      cursor,
      limit,
    });
    return messages.map(pipelineMessageResponse);
  })
);

// The plain message with its date as ISO 8601 in UTC: toPlain writes it in the
// zone-less ClickHouse form, which a browser would read as local time (#506).
function pipelineMessageResponse(message: ListedPipelineMessage) {
  return {
    ...toPlain(message),
    createdAt: message.createdAt?.toISOString(),
  };
}
