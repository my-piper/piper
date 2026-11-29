import api from "app/api";
import { clearChat } from "packages/assistant/clear-chat";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/assistant/clear",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await clearChat(currentUser, _id);
    return null;
  })
);
