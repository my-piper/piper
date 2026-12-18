/** Results of the single sign-on flows, as the oauth process reports them. */
export const SSO_LINKED = "linked";

/** The message for an `sso_*` error code from `/login?error=` or `?sso=`. */
export function ssoErrorMessage(code: string, label: string): string {
  switch (code) {
    case "sso_account_exists":
      return `An account with this email already exists. Sign in with your password, then connect ${label} under Connected accounts in the account menu.`;
    case "sso_linked_elsewhere":
      return `This ${label} account is already connected to another user.`;
    case "sso_already_connected":
      return `Another ${label} account is already connected. Disconnect it first.`;
    case "sso_disabled":
      return "Single sign-on is turned off. Sign in with your password, or ask an admin.";
    case "sso_no_account":
      return `There is no account for this ${label} user. Ask an admin to create one.`;
    default:
      return `Single sign-on with ${label} failed. Please try again.`;
  }
}
