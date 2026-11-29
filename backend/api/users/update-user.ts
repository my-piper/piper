import ajv from "app/ajv";
import api from "app/api";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { DataError } from "core-kit/types/errors";
import omit from "lodash/omit";
import { User } from "models/user";
import { updateUser } from "packages/users/update-user";
import SCHEMAS from "schemas/compiled.json" with { type: "json" };
import { checkAdmin, handle } from "utils/http";

api.patch(
  "/api/users/:_id",
  handle(({ currentUser }) => async ({ params: { _id }, body }) => {
    checkAdmin(currentUser);

    const request = toInstance(body, User);
    const validate = ajv.compile(SCHEMAS.user);
    if (!validate(request)) {
      const { errors } = validate;
      throw new DataError(
        "User schema invalid",
        errors.map((e) => `${e.propertyName || e.instancePath}: ${e.message}`)
      );
    }

    const update = await updateUser(_id, request);
    return omit(toPlain(update), "password");
  })
);
