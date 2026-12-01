import "utils/env";
import { S3_BASE_URL, S3_ENDPOINT_URL } from "consts/s3";
import { intSetting } from "utils/settings";

/** A destination `download()` may reach on a private address. */
export type TrustedHost = { host: string; port: number | null };

const DEFAULT_PORTS: Record<string, number> = { "http:": 80, "https:": 443 };

export function bareHost(host: string): string {
  return host.replace(/^\[|\]$/g, "").toLowerCase();
}

/** Host and port of a URL, the port defaulting to the scheme's. */
export function hostPort(url: URL): { host: string; port: number } {
  return {
    host: bareHost(url.hostname),
    port: url.port ? Number(url.port) : (DEFAULT_PORTS[url.protocol] ?? 0),
  };
}

function originOf(url: string): TrustedHost | null {
  try {
    return hostPort(new URL(url));
  } catch {
    return null;
  }
}

// `host`, `host:port` or `[ipv6]:port`; a bare host allows any port.
function parseEntry(entry: string): TrustedHost | null {
  const match = /^(\[[^\]]+\]|[^:[\]]+)(?::(\d+))?$/.exec(entry);
  if (!match) {
    return null;
  }
  const [, host, port] = match;
  return { host: bareHost(host), port: port ? Number(port) : null };
}

// Our own storage (exactly its origins) and DOWNLOAD_ALLOWED_HOSTS, e.g. a
// model server on the private network whose output URLs Nodes return.
export const DOWNLOAD_TRUSTED_HOSTS: readonly TrustedHost[] = [
  originOf(S3_BASE_URL),
  originOf(S3_ENDPOINT_URL),
  ...(process.env["DOWNLOAD_ALLOWED_HOSTS"] || "")
    .split(",")
    .map((entry) => parseEntry(entry.trim())),
].filter((entry): entry is TrustedHost => !!entry);

export const DOWNLOAD_MAX_REDIRECTS = 5;

// The largest response `download()` reads, in bytes (decompressed); a larger
// one is refused. 256 MB by default.
export const DOWNLOAD_MAX_BYTES = intSetting(
  process.env["DOWNLOAD_MAX_BYTES"],
  256 * 1024 * 1024
);

// How long one download may take in all, in ms: connecting, every redirect and
// the last byte. 5 minutes by default.
export const DOWNLOAD_TIMEOUT = intSetting(
  process.env["DOWNLOAD_TIMEOUT"],
  300_000
);

// How long a download's socket may stay silent, in ms; not configurable.
export const DOWNLOAD_IDLE_TIMEOUT = 20_000;
