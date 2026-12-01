import mongo from "app/mongo";
import { mapTo, toPlain } from "utils/transform";
import { Project, ProjectComment } from "models/project";
import { User } from "models/user";
import { ulid } from "ulid";

/**
 * Comments on a Project as the user; the caller has loaded the Project for
 * `view` with `loadProject`, which every user who may view it passes.
 */
export async function addProjectComment(
  currentUser: User,
  project: Project,
  message: string
): Promise<ProjectComment> {
  const comment = mapTo(
    {
      _id: ulid(),
      createdAt: new Date(),
      createdBy: new User({ _id: currentUser._id }),
      project: project._id,
      message,
    },
    ProjectComment
  );
  await mongo.projectComments.insertOne(toPlain(comment) as { _id: string });

  // stored with the `_id` only; the answer shows the author's name
  comment.createdBy = new User({
    _id: currentUser._id,
    name: currentUser.name,
  });
  return comment;
}
