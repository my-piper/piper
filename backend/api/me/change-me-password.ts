import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
import bcrypt from "bcrypt";
import { mapTo, toPlain, validate } from "core-kit/packages/transform";
import { User } from "models/user";
import { checkPasswordAuth } from "packages/settings/check-auth";
import { checkLogged, handle } from "utils/http";
import { ChangePasswordRequest } from "./models/change-password-request";

api.post(
  "/api/me/change-password",
  handle(({ currentUser }) => async ({ body }) => {
    checkLogged(currentUser);
    await checkPasswordAuth();

    const request = mapTo(body, ChangePasswordRequest);
    await validate(request);

    const { password } = request;
    const { _id } = currentUser;

    const user = new User({
      password: await bcrypt.hash(password, 10),
    });
    await mongo.users.updateOne({ _id }, { $set: toPlain(user) });
    return null;
  })
);
