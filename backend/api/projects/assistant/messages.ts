import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { listChatMessages } from "packages/assistant/list-chat-messages";
import { handle } from "utils/http";

api.get(
  "/api/projects/:_id/assistant/chat",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    return toPlain(await listChatMessages(currentUser, _id));
  })
);
