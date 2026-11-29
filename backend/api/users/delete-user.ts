import api from "app/api";
import { deleteUser } from "packages/users/delete-user";
import { checkAdmin, handle } from "utils/http";

api.delete(
  "/api/users/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }, _res) => {
    checkAdmin(currentUser);

    await deleteUser(_id);
    return null;
  })
);
