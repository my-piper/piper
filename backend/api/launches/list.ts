import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, validate } from "core-kit/packages/transform";
import { visibleLaunches } from "packages/access";
import { checkLogged, handle } from "utils/http";
import { LaunchesFilter } from "./models/launches-filter";

api.get(
  "/api/launches",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, LaunchesFilter);
    await validate(filter);

    const { project, parent, cursor } = filter;

    return await mongo.launches
      .find({
        ...(await visibleLaunches(currentUser)),
        ...(() => (parent !== "null" ? { parent } : { parent: null }))(),
        ...(() => (project ? { "project._id": project } : {}))(),
        ...(() => (cursor ? { cursor: { $lt: cursor } } : {}))(),
      })
      .sort({ launchedAt: -1 })
      .limit(20)
      .toArray();
  })
);
