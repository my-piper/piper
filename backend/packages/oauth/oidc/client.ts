import { OIDC_CALLBACK_URL, OIDC_SCOPE } from "consts/oidc";
import {
  OIDC_LINK_KEY,
  OIDC_STATE_EXPIRED,
  OIDC_STATE_KEY,
} from "consts/redis";
import redis from "app/redis";
import { toInstance, toPlain } from "utils/transform";
import {
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  Configuration,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from "openid-client";
import { decryptSecret } from "packages/environment/crypt-environment";
import { getAuthSettings } from "packages/settings/auth-settings";
import { OidcClaims, OidcSignInError } from "packages/users/oidc-sign-in";
import { discoverOidc } from "./discovery";
import { OidcState } from "./models";

let configuration: {
  key: string;
  issuer: string;
  provider: Promise<Configuration>;
} | null = null;

/**
 * The discovered provider of the current settings. A change of the issuer or
 * the client discovers again.
 */
async function config(): Promise<{
  provider: Configuration;
  issuer: string;
}> {
  const { sso } = await getAuthSettings();
  const client = {
    issuer: sso.issuer,
    clientId: sso.clientId,
    clientSecret: sso.clientSecret ? decryptSecret(sso.clientSecret) : "",
  };
  const key = JSON.stringify(client);
  if (configuration?.key !== key) {
    const provider = discoverOidc(client);
    configuration = { key, issuer: sso.issuer, provider };
    provider.catch(() => {
      if (configuration?.provider === provider) {
        configuration = null;
      }
    });
  }
  const { issuer, provider } = configuration;
  return { issuer, provider: await provider };
}

/**
 * Starts a flow. With the `link` ticket that `POST /api/me/identities/oidc/link`
 * set as a cookie, the flow binds the identity to the ticket's user instead of
 * signing in. The state expires after `expiresIn` seconds.
 */
export async function authorizationUrl(link?: string): Promise<{
  url: string;
  state: string;
  expiresIn: number;
}> {
  // Discover first, so a provider outage doesn't use up the link ticket.
  const { provider } = await config();

  let userId: string | undefined;
  if (link) {
    userId = (await redis.getDel(OIDC_LINK_KEY(link))) ?? undefined;
    if (!userId) {
      throw new OidcSignInError("sso_failed", "Unknown or expired link ticket");
    }
  }

  const verifier = randomPKCECodeVerifier();
  const state = randomState();
  const nonce = randomNonce();

  await redis.setEx(
    OIDC_STATE_KEY(state),
    OIDC_STATE_EXPIRED,
    JSON.stringify(toPlain(new OidcState({ verifier, nonce, userId })))
  );

  const url = buildAuthorizationUrl(provider, {
    redirect_uri: OIDC_CALLBACK_URL,
    scope: OIDC_SCOPE,
    code_challenge: await calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
    nonce,
  });
  return { url: url.href, state, expiresIn: OIDC_STATE_EXPIRED };
}

/**
 * `browserState` is the state cookie set when this browser started the flow;
 * requiring it stops a callback link from signing a victim into someone
 * else's account (login CSRF).
 */
export async function exchangeCode(
  query: string,
  browserState: string | undefined
): Promise<{ claims: OidcClaims; userId?: string }> {
  const callback = new URL(OIDC_CALLBACK_URL);
  callback.search = query;
  const state = callback.searchParams.get("state");
  if (!state || state !== browserState) {
    throw new OidcSignInError("sso_failed", "State does not match browser");
  }

  const stored = await redis.getDel(OIDC_STATE_KEY(state));
  if (!stored) {
    throw new OidcSignInError("sso_failed", "Unknown or expired state");
  }
  const { verifier, nonce, userId } = toInstance(JSON.parse(stored), OidcState);

  const { provider, issuer } = await config();
  const tokens = await authorizationCodeGrant(provider, callback, {
    pkceCodeVerifier: verifier,
    expectedState: state,
    expectedNonce: nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  return {
    userId,
    claims: {
      issuer,
      subject: claims.sub,
      email: typeof claims.email === "string" ? claims.email : undefined,
      emailVerified: claims.email_verified === true,
      preferredUsername:
        typeof claims.preferred_username === "string"
          ? claims.preferred_username
          : undefined,
      name: typeof claims.name === "string" ? claims.name : undefined,
    },
  };
}
