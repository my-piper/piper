import { Authorization } from "models/authorization";
import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { IdentityProvider, User, UserIdentity } from "models/user";
import { ulid } from "ulid";
import { getToken } from "./auth";
import { startingName } from "./name";
import { usernameCandidates } from "./username";

export type OidcSignInErrorCode =
  | "sso_account_exists"
  | "sso_disabled"
  | "sso_no_account"
  | "sso_failed"
  | "sso_linked_elsewhere"
  | "sso_already_connected";

export class OidcSignInError extends Error {
  constructor(
    readonly code: OidcSignInErrorCode,
    message: string = code
  ) {
    super(message);
  }
}

export type OidcClaims = {
  /** The configured issuer the token came through, not a claim of it. */
  issuer: string;
  subject: string;
  email?: string;
  emailVerified?: boolean;
  preferredUsername?: string;
  /** The `name` claim, the starting display name of a new account. */
  name?: string;
};

const DUPLICATE_KEY = 11000;

function authorize(user: User): Authorization {
  const plain = new User({ _id: user._id, email: user.email });
  return new Authorization({ token: getToken(plain), user: plain });
}

export type OidcSignInOptions = {
  /** Create an account for an unknown user (`ssoCreateAccounts`). */
  createAccounts: boolean;
};

/**
 * Connects the identity to an account that has neither a password nor an
 * identity, as an admin creates it for a user who signs in only by SSO.
 * Google and Yandex accounts (`provider`) are not claimed. The filter repeats
 * the check, so a concurrent change can't be overwritten.
 */
async function claimAccount(
  _id: string,
  identity: UserIdentity
): Promise<boolean> {
  try {
    const { matchedCount } = await mongo.users.updateOne(
      {
        _id,
        password: { $in: [null, ""] },
        provider: { $exists: false },
        $or: [{ identities: { $exists: false } }, { identities: { $size: 0 } }],
      },
      { $set: { identities: [toPlain(identity)] } }
    );
    return matchedCount > 0;
  } catch (err) {
    if (err?.code === DUPLICATE_KEY) {
      throw new OidcSignInError("sso_failed", "Identity is already linked");
    }
    throw err;
  }
}

export async function signInWithOidc(
  {
    issuer,
    subject,
    email,
    emailVerified,
    preferredUsername,
    name,
  }: OidcClaims,
  { createAccounts }: OidcSignInOptions
): Promise<Authorization> {
  if (!issuer || !subject || !email) {
    throw new OidcSignInError("sso_failed", "ID token lacks sub or email");
  }

  const provider = IdentityProvider.oidc;
  const linked = (await mongo.users.findOne(
    // A subject is unique only within its issuer: one from another provider
    // must never sign in to the account it happens to match.
    { identities: { $elemMatch: { provider, issuer, subject } } },
    { projection: { _id: 1, email: 1 } }
  )) as User | null;
  if (linked) {
    await mongo.users.updateOne(
      { _id: linked._id },
      { $set: { "identities.$[identity].email": email } },
      {
        arrayFilters: [
          {
            "identity.provider": provider,
            "identity.issuer": issuer,
            "identity.subject": subject,
          },
        ],
      }
    );
    return authorize(linked);
  }

  // Claiming or creating an account takes the email as the account's own;
  // Google and Yandex sign-in match accounts by email, so it must be one the
  // provider has verified.
  if (!emailVerified) {
    throw new OidcSignInError("sso_failed", "Email is not verified");
  }

  const now = new Date();
  const owner = (await mongo.users.findOne(
    { email },
    {
      projection: { _id: 1, email: 1, password: 1, provider: 1, identities: 1 },
    }
  )) as User | null;
  if (owner) {
    const identity = new UserIdentity({
      provider,
      issuer,
      subject,
      email,
      linkedAt: now,
    });
    if (
      !owner.password &&
      !owner.provider &&
      !owner.identities?.length &&
      (await claimAccount(owner._id, identity))
    ) {
      return authorize(owner);
    }
    throw new OidcSignInError("sso_account_exists");
  }

  if (!createAccounts) {
    throw new OidcSignInError("sso_no_account");
  }

  for (const _id of usernameCandidates({
    preferred: preferredUsername,
    email,
  })) {
    const user = new User({
      _id,
      name: startingName(email, name),
      email,
      createdAt: now,
      cursor: ulid(),
      identities: [
        new UserIdentity({ provider, issuer, subject, email, linkedAt: now }),
      ],
    });
    try {
      await mongo.users.insertOne(toPlain(user) as { _id: string });
      return authorize(user);
    } catch (err) {
      if (err?.code !== DUPLICATE_KEY) {
        throw err;
      }
      if (err.keyPattern?.email) {
        throw new OidcSignInError("sso_account_exists");
      }
      if (!err.keyPattern?._id) {
        throw new OidcSignInError("sso_failed", "Identity is already linked");
      }
    }
  }

  throw new OidcSignInError("sso_failed", "No free username");
}
