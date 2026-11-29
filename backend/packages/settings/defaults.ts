import { toInstance, toPlain } from "core-kit/packages/transform";
import { AuthSettings, SsoSettings } from "models/settings";

export const AUTH_SETTINGS_ID = "auth";

export function defaultAuthSettings(): AuthSettings {
  return new AuthSettings({
    _id: AUTH_SETTINGS_ID,
    password: true,
    signup: false,
    sso: new SsoSettings({
      enabled: false,
      issuer: "",
      clientId: "",
      label: "SSO",
    }),
    ssoCreateAccounts: true,
  });
}

/** Fills what the stored document lacks with the defaults. */
export function withDefaults(stored: object | null): AuthSettings {
  const defaults = toPlain(defaultAuthSettings()) as Record<string, object>;
  const plain = (stored ?? {}) as Record<string, object>;
  return toInstance(
    {
      ...defaults,
      ...plain,
      sso: { ...defaults.sso, ...(plain.sso ?? {}) },
    },
    AuthSettings
  );
}
