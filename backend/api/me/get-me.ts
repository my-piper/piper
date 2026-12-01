import api from "app/api";
import { toPlain } from "utils/transform";
import { getSignIns } from "packages/users/get-sign-ins";
import { checkLogged, handle } from "utils/http";
import { Me } from "./models/me";

api.get(
  "/api/me",
  handle(({ currentUser }) => async () => {
    checkLogged(currentUser);

    const { password, identities } = await getSignIns(currentUser._id);
    return toPlain(
      new Me({
        _id: currentUser._id,
        name: currentUser.name,
        prefix: currentUser.prefix ?? currentUser._id,
        email: currentUser.email,
        roles: currentUser.roles,
        createdAt: currentUser.createdAt,
        identities,
        hasPassword: !!password,
      })
    );
  })
);
