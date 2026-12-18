import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { listUsers } from "packages/users/list-users";
import { checkAdmin, handle } from "utils/http";
import { UsersFilter } from "./models/users-filter";

api.get(
  "/api/users",
  handle(({ currentUser }) => async ({ query }) => {
    checkAdmin(currentUser);

    const filter = toInstance(query, UsersFilter);
    await validate(filter);

    const { search, cursor, limit, ids } = filter;
    return toPlain(await listUsers({ search, cursor, limit, ids }));
  })
);
