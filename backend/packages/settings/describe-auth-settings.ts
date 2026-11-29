import mongo from "app/mongo";
import { OIDC_CALLBACK_URL } from "consts/oidc";
import {
  AuthLockout,
  AuthSettings,
  AuthSettingsView,
  SsoSettingsView,
} from "models/settings";
import { IdentityProvider } from "models/user";
import { loadAuthSettings } from "./auth-settings";

const NO_PASSWORD = { password: { $in: [null, ""] } };
const HAS_PASSWORD = { password: { $nin: [null, ""] } };

/** Counts the users each method's switch-off would lock out. */
export async function countAuthLockout(): Promise<AuthLockout> {
  const provider = IdentityProvider.oidc;
  const [ssoOnly, passwordOnly] = await Promise.all([
    mongo.users.countDocuments({
      ...NO_PASSWORD,
      "identities.provider": provider,
    }),
    mongo.users.countDocuments({
      ...HAS_PASSWORD,
      "identities.provider": { $ne: provider },
    }),
  ]);
  return new AuthLockout({ ssoOnly, passwordOnly });
}

export function authSettingsView(
  settings: AuthSettings,
  lockout: AuthLockout
): AuthSettingsView {
  const { sso } = settings;
  return new AuthSettingsView({
    password: settings.password,
    signup: settings.signup,
    sso: new SsoSettingsView({
      enabled: sso.enabled,
      issuer: sso.issuer,
      clientId: sso.clientId,
      clientSecretSet: !!sso.clientSecret,
      label: sso.label,
    }),
    ssoCreateAccounts: settings.ssoCreateAccounts,
    redirectUri: OIDC_CALLBACK_URL,
    lockout,
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy,
  });
}

/** The Authentication section as stored, for the admin page. */
export async function describeAuthSettings(): Promise<AuthSettingsView> {
  const [settings, lockout] = await Promise.all([
    loadAuthSettings(),
    countAuthLockout(),
  ]);
  return authSettingsView(settings, lockout);
}
