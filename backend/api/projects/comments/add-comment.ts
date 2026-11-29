import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { mapTo, toPlain, validate } from "core-kit/packages/transform";
import { ProjectComment } from "models/project";
import { User } from "models/user";
import { ulid } from "ulid";
import { loadProject } from "packages/access";
import { handle } from "utils/http";

api.post(
  "/api/projects/:project/comments",
  handle(({ currentUser }) => async ({ params: { project }, body }) => {
    await loadProject(currentUser, project, "view");

    const request = mapTo(body, ProjectComment);
    await validate(request);

    const { message } = request;

    const comment = mapTo(
      {
        _id: ulid(),
        createdAt: new Date(),
        createdBy: (() => {
          const { _id } = currentUser;
          return new User({ _id });
        })(),
        project,
        message,
      },
      ProjectComment
    );
    const plain = toPlain(comment);
    await mongo.projectComments.insertOne(plain as { _id: string });
    return plain;
  })
);
