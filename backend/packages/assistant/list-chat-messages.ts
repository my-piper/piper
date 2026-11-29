import mongo from "app/mongo";
import { ChatEntry } from "models/assistant";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { toModels } from "utils/models";

/** The assistant chat of a Project the user may view, oldest first. */
export async function listChatMessages(
  currentUser: User,
  _id: string
): Promise<ChatEntry[]> {
  const project = await loadProject(currentUser, _id, "view", {
    _id: 1,
    title: 1,
    pipeline: 1,
  });

  return toModels(
    await mongo.chatMessages
      .find(
        { project: project._id },
        {
          projection: {
            _id: 1,
            project: 1,
            createdAt: 1,
            from: 1,
            message: 1,
            changes: 1,
          },
        }
      )
      .sort({ createdAt: 1 })
      .toArray(),
    ChatEntry
  );
}
