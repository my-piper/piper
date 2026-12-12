import api from "app/api";
import { toInstance, toPlain, validate } from "utils/transform";
import { AuthSettingsUpdate, SsoConnectionTest } from "models/settings";
import {
  authSettingsView,
  countAuthLockout,
  describeAuthSettings,
} from "packages/settings/describe-auth-settings";
import { testSsoConnection } from "packages/settings/test-sso-connection";
import { updateAuthSettings } from "packages/settings/update-auth-settings";
import { checkAdmin, handle } from "utils/http";

api.get(
  "/api/settings/auth",
  handle(({ currentUser }) => async () => {
    checkAdmin(currentUser);

    return toPlain(await describeAuthSettings());
  })
);

api.put(
  "/api/settings/auth",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const request = toInstance(body as object, AuthSettingsUpdate);
    await validate(request);

    const settings = await updateAuthSettings(currentUser._id, request);
    return toPlain(
      await authSettingsView(
        settings,
        await countAuthLockout(settings.sso.issuer)
      )
    );
  })
);

api.post(
  "/api/settings/auth/test-connection",
  handle(({ currentUser }) => async ({ body }) => {
    checkAdmin(currentUser);

    const request = toInstance(body as object, SsoConnectionTest);
    await validate(request);

    return toPlain(await testSsoConnection(request));
  })
);
