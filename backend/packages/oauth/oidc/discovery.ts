import { allowInsecureRequests, Configuration, discovery } from "openid-client";

const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

export type OidcClient = {
  issuer: string;
  clientId: string;
  clientSecret: string;
};

/** Reads `<issuer>/.well-known/openid-configuration`. */
export function discoverOidc({
  issuer,
  clientId,
  clientSecret,
}: OidcClient): Promise<Configuration> {
  const url = new URL(issuer);
  return discovery(
    url,
    clientId,
    clientSecret,
    undefined,
    // Plain HTTP only for a local provider, such as the compose `sso` profile.
    url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname)
      ? { execute: [allowInsecureRequests] }
      : {}
  );
}
