import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { checkAdmin, handle } from "utils/http";

// The Team's Projects become personal again (ADR 0012).
api.delete(
  "/api/teams/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkAdmin(currentUser);

    const { deletedCount } = await mongo.teams.deleteOne({ _id });
    if (deletedCount <= 0) {
      throw new NotFoundError();
    }
    await mongo.projects.updateMany(
      { "team._id": _id },
      { $unset: { team: "" } }
    );

    return null;
  })
);
