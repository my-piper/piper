import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { toInstance, validate } from "core-kit/packages/transform";
import escapeRegExp from "lodash/escapeRegExp";
import { checkAdmin, handle } from "utils/http";
import { UsersFilter } from "./models/users-filter";

const PAGE_SIZE = 30;

api.get(
  "/api/users",
  handle(({ currentUser }) => async ({ query }) => {
    checkAdmin(currentUser);

    const filter = toInstance(query, UsersFilter);
    await validate(filter);

    const { search, cursor, ids } = filter;

    const found = mongo.users
      .find(
        {
          ...(search
            ? {
                email: { $regex: new RegExp(escapeRegExp(search), "i") },
              }
            : {}),
          ...(ids ? { _id: { $in: ids } } : {}),
          // the asked users are one answer, so the cursor doesn't page them
          ...(cursor && !ids ? { cursor: { $lt: cursor } } : {}),
        },
        {
          projection: {
            createdAt: 1,
            name: 1,
            email: 1,
            provider: 1,
            roles: 1,
            cursor: 1,
          },
        }
      )
      .sort({ cursor: -1 });

    return await (ids ? found : found.limit(PAGE_SIZE)).toArray();
  })
);
