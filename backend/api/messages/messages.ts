import api from "app/api";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import { listMessages } from "packages/messages/list-messages";
import { checkLogged, handle } from "utils/http";
import { PipelineMessagesFilter } from "./models/messages-filter";

api.get(
  "/api/pipeline-messages",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, PipelineMessagesFilter);
    await validate(filter);

    const { launch, project } = filter;
    const messages = await listMessages(currentUser, { launch, project });
    return messages.map((m) => toPlain(m));
  })
);
