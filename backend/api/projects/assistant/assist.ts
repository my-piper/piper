import api from "app/api";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { AssistantRequest } from "models/assistant";
import { askAssistant } from "packages/assistant/ask-assistant";
import { handle } from "utils/http";

api.post(
  "/api/projects/:_id/assist",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    const request = toInstance(body, AssistantRequest);
    return toPlain(await askAssistant(currentUser, _id, request));
  })
);
