import api from "app/api";
import mongo from "app/mongo";
import { toInstance, toPlain, validate } from "core-kit/packages/transform";
import merge from "lodash/merge";
import { LaunchOptions } from "models/launch";
import { LaunchRequest } from "models/launch-request";
import { Project } from "models/project";
import { User } from "models/user";
import { run } from "packages/launches/launching";
import {
  checkProjectAccess,
  PROJECT_ACCESS_FIELDS,
} from "packages/projects/access";
import { checkLogged, handle, toModel } from "utils/http";

api.post(
  "/api/projects/:_id/launch",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkLogged(currentUser);

    const project = toModel(
      await mongo.projects.findOne(
        {
          _id,
        },
        {
          projection: {
            _id: 1,
            title: 1,
            ...PROJECT_ACCESS_FIELDS,
            pipeline: 1,
            launchRequest: 1,
            environment: 1,
          },
        }
      ),
      Project
    );
    await checkProjectAccess(currentUser, project);

    const {
      pipeline,
      launchRequest: projectLaunchRequest,
      environment,
    } = project;

    const launchRequest = toInstance(
      merge(toPlain(projectLaunchRequest), body),
      LaunchRequest
    );

    await validate(launchRequest);

    const launch = await run({
      launchedBy: (() => {
        const { _id } = currentUser;
        return new User({ _id });
      })(),
      project: (() => {
        const { _id, title, createdBy } = project;
        return new Project({ _id, title, createdBy });
      })(),
      pipeline,
      launchRequest,
      environment,
      options: new LaunchOptions({
        notify: true,
      }),
      comment: "UI call",
    });
    const plain = toPlain(launch);
    delete plain["pipeline"];
    return plain;
  })
);
