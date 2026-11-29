import api from "app/api";
import { toPlain } from "core-kit/packages/transform";
import { getUser } from "packages/users/get-user";
import { checkLogged, handle } from "utils/http";

api.get(
  "/api/users/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const user = await getUser(_id);
    return user ? toPlain(user) : null;
  })
);
