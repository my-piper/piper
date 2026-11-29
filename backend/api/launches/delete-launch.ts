import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { handle } from "utils/http";
import { loadLaunch } from "packages/access";

api.delete(
  "/api/launches/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    await loadLaunch(currentUser, _id, "remove");

    const { deletedCount } = await mongo.launches.deleteOne({ _id });
    if (deletedCount <= 0) {
      throw new NotFoundError();
    }
    await mongo.launchArtefacts.deleteMany({ launch: _id });
    return null;
  })
);
