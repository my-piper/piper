import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, validate } from "core-kit/packages/transform";
import { UserRole } from "models/user";
import { checkLogged, checkRoles, handle } from "utils/http";
import { AssetsFilter } from "./models/assets-filter";

api.get(
  "/api/assets",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, AssetsFilter);
    await validate(filter);

    const { folder, type, project, cursor } = filter;

    return await mongo.assets
      .find({
        ...(() => {
          return checkRoles(currentUser, UserRole.admin)
            ? {}
            : { "createdBy._id": currentUser._id };
        })(),
        ...(() => (type ? { type } : {}))(),
        ...(() => (project ? { project } : {}))(),
        ...(() => (folder ? { folder } : {}))(),
        ...(cursor ? { cursor: { $lt: cursor } } : {}),
      })
      .sort({ createdAt: -1 })
      .limit(30)
      .toArray();
  })
);

api.get(
  "/api/assets/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);
    return await mongo.assets.findOne({ _id });
  })
);
