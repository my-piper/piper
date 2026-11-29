import api from "app/api";
import { toInstance, validate } from "core-kit/packages/transform";
import { VariableRename } from "models/variable-rename";
import { renameGlobalVariable } from "packages/environment/rename-global-variable";
import { checkAdmin, handle } from "utils/http";

api.post(
  "/api/environment/:key/rename",
  handle(({ currentUser }) => async ({ params: { key }, body }) => {
    checkAdmin(currentUser);

    const rename = toInstance(body, VariableRename);
    await validate(rename);

    await renameGlobalVariable(key, rename.name);
    return null;
  })
);
