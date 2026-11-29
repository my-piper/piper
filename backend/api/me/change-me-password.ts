import api from "app/api";
import { mapTo, validate } from "core-kit/packages/transform";
import { changePassword } from "packages/users/change-password";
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

    await changePassword(currentUser._id, request.password);
    return null;
  })
);
