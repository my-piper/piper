import api from "app/api";
import mongo from "app/mongo";
import { mapTo, toPlain, validate } from "core-kit/packages/transform";
import { Project, ProjectComment } from "models/project";
import { User } from "models/user";
import { ulid } from "ulid";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
} from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";

api.post(
  "/api/projects/:project/comments",
  handle(({ currentUser }) => async ({ params: { project }, body }) => {
    checkLogged(currentUser);

    await checkProjectAccess(
      currentUser,
      toModel(
        await mongo.projects.findOne(
          { _id: project },
          { projection: PROJECT_ACCESS_FIELDS }
        ),
        Project
      )
    );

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
