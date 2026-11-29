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

/**
 * Counts the users each switch-off would lock out. Only identities linked
 * under the configured issuer sign in.
 */
export async function countAuthLockout(issuer: string): Promise<AuthLockout> {
  const provider = IdentityProvider.oidc;
  const current = { identities: { $elemMatch: { provider, issuer } } };
  const notCurrent = {
    identities: { $not: { $elemMatch: { provider, issuer } } },
  };
  const [ssoOnly, passwordOnly, ssoLinked, ssoStale] = await Promise.all([
    mongo.users.countDocuments({ ...NO_PASSWORD, ...current }),
    mongo.users.countDocuments({ ...HAS_PASSWORD, ...notCurrent }),
    mongo.users.countDocuments(current),
    mongo.users.countDocuments({
      "identities.provider": provider,
      ...notCurrent,
    }),
  ]);
  return new AuthLockout({ ssoOnly, passwordOnly, ssoLinked, ssoStale });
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
  const settings = await loadAuthSettings();
  return authSettingsView(
    settings,
    await countAuthLockout(settings.sso.issuer)
  );
}
