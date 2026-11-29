import api from "app/api";
import mongo from "app/mongo";
import { DEPLOY } from "consts/redis";
import redis from "core-kit/packages/redis";
import { NotFoundError } from "core-kit/types/errors";
import { checkDeploy, storedDeploy } from "packages/access";
import { handle } from "utils/http";

const remove = handle(
  ({ currentUser }) =>
    async ({ params: { slug, prefix } }) => {
      // another user's Deploy looks missing before anything is touched
      await checkDeploy(currentUser, { prefix, slug }, "remove");

      // The live copy first: its key is unambiguous and deleting it again is
      // harmless, so a retry after a failure still finishes. The stored one by
      // its own prefix and slug as well as the `_id`, which joins them with
      // "_" that slugs may contain: `owner/x_y` must not reach the unprefixed
      // Deploy `owner_x_y`.
      const live = await redis.del(DEPLOY(slug, prefix || null));
      const { deletedCount } = await mongo.deploys.deleteOne(
        storedDeploy({ prefix, slug })
      );
      if (live <= 0 && deletedCount <= 0) {
        throw new NotFoundError();
      }
      return null;
    }
);

api.delete("/api/deploys/:slug", remove);
api.delete("/api/deploys/:prefix/:slug", remove);
