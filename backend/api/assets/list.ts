import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { getAsset } from "packages/assets/get-asset";
import { listAssets } from "packages/assets/list-assets";
import { checkLogged, handle } from "utils/http";
import { AssetsFilter } from "./models/assets-filter";

api.get(
  "/api/assets",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, AssetsFilter);
    await validate(filter);

    const { folder, type, project, cursor, limit } = filter;
    return toPlain(
      await listAssets(currentUser, { folder, type, project, cursor, limit })
    );
  })
);

api.get(
  "/api/assets/:_id",
  handle(({ currentUser }) => async ({ params: { _id } }) => {
    checkLogged(currentUser);

    const asset = await getAsset(_id);
    return asset ? toPlain(asset) : null;
  })
);
