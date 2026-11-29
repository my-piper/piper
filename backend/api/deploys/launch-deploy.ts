import api from "app/api";
import { toInstance, toPlain } from "core-kit/packages/transform";
import merge from "lodash/merge";
import { Launch, LaunchOptions } from "models/launch";
import { LaunchRequest } from "models/launch-request";
import { Project } from "models/project";
import { User } from "models/user";
import { loadDeploy } from "packages/access";
import * as launches from "packages/launches";
import { handle } from "utils/http";

const launch = handle(
  ({ currentUser }) =>
    async ({ params: { slug, prefix }, body, ip }) => {
      const {
        project,
        pipeline,
        launchRequest: deployLaunchRequest,
        environment,
        scope,
      } = await loadDeploy(currentUser, { prefix, slug }, "launch");

      const launchRequest = toInstance(
        merge(toPlain(deployLaunchRequest), body),
        LaunchRequest
      );

      const { comment } = body;
      const { _id, url } = await launches.run({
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
        scope,
        options: new LaunchOptions({
          notify: false,
        }),
        comment: comment || `API call from ${ip}`,
      });
      return toPlain(new Launch({ _id, url }));
    }
);

api.post("/api/:slug/launch", launch);
api.post("/api/:prefix/:slug/launch", launch);
