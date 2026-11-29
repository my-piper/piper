import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { listAssetFolders } from "packages/assets/list-asset-folders";
import { checkLogged, handle } from "utils/http";
import { AssetsFilter } from "../models/assets-filter";

api.get(
  "/api/assets/folders",
  handle(({ currentUser }) => async ({ query }) => {
    checkLogged(currentUser);

    const filter = toInstance(query, AssetsFilter);
    await validate(filter);

    const { type, project } = filter;
    return await listAssetFolders(currentUser, { type, project });
  })
);
