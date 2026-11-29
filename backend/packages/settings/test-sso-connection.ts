import { SsoConnectionResult, SsoConnectionTest } from "models/settings";
import { decryptSecret } from "packages/environment/crypt-environment";
import { discoverOidc } from "packages/oauth/oidc/discovery";
import { loadAuthSettings } from "./auth-settings";

/** Runs OIDC discovery on a client before an admin saves it. */
export async function testSsoConnection({
  issuer,
  clientId,
  clientSecret,
}: SsoConnectionTest): Promise<SsoConnectionResult> {
  let secret = clientSecret;
  if (!secret) {
    const stored = (await loadAuthSettings()).sso.clientSecret;
    secret = stored ? decryptSecret(stored) : "";
  }
  try {
    const configuration = await discoverOidc({
      issuer: issuer.trim(),
      clientId: clientId.trim(),
      clientSecret: secret,
    });
    return new SsoConnectionResult({
      ok: true,
      issuer: configuration.serverMetadata().issuer,
    });
  } catch (err) {
    return new SsoConnectionResult({
      ok: false,
      error: (err as Error).message,
    });
  }
}
