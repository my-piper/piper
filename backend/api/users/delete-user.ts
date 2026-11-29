import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { checkAdmin, handle } from "utils/http";

api.delete(
  "/api/users/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }, _res) => {
    checkAdmin(currentUser);

    const { deletedCount } = await mongo.users.deleteOne({ _id });
    if (deletedCount <= 0) {
      throw new NotFoundError();
    }
    await mongo.teams.updateMany({ members: _id }, { $pull: { members: _id } });

    return null;
  })
);
