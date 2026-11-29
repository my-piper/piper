import { DataError } from "core-kit/types/errors";
import { getAuthSettings } from "./auth-settings";

/** Refuses what needs password sign-in while it is off. */
export async function checkPasswordAuth() {
  const { password } = await getAuthSettings();
  if (!password) {
    throw new DataError("Password sign-in is disabled", {
      code: "password_disabled",
    });
  }
}

/** Self-signup works only while password sign-in is on too. */
export async function checkSignup() {
  await checkPasswordAuth();
  const { signup } = await getAuthSettings();
  if (!signup) {
    throw new DataError("Signup has been disabled", {
      code: "signup_disabled",
    });
  }
}

export async function checkSsoAuth() {
  const { sso } = await getAuthSettings();
  if (!sso.enabled) {
    throw new DataError("Single sign-on is disabled", {
      code: "sso_disabled",
    });
  }
}
