import { HttpsAgent } from "agentkeepalive";
import HttpAgent from "agentkeepalive";
import axios from "axios";
import {
  bareHost,
  DOWNLOAD_MAX_REDIRECTS,
  DOWNLOAD_TRUSTED_HOSTS,
  hostPort,
} from "consts/web";
import dns, { LookupAddress, LookupOptions } from "node:dns";
import net from "node:net";
import { DataError } from "types/errors";
import { createLogger } from "utils/logger";

const CONTENT_TYPE_HEADER = "content-type";

const logger = createLogger("utils/web");

// Addresses a downloaded URL must not reach (SSRF): loopback, private,
// link-local (cloud metadata), CGNAT, unspecified, multicast and reserved.
// IPv4-mapped IPv6 addresses are matched against the IPv4 rules.
const BLOCKED = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  BLOCKED.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED.addSubnet(address, prefix, "ipv6");
}

function blockedAddress(address: string): boolean {
  const family = net.isIP(address);
  return family !== 0 && BLOCKED.check(address, family === 4 ? "ipv4" : "ipv6");
}

function forbidden(url: string, reason: string): DataError {
  return new DataError(`Can't download ${url}: ${reason}`);
}

function parse(value: string | URL): URL {
  try {
    return new URL(value);
  } catch {
    throw forbidden(String(value), "malformed URL");
  }
}

/** Whether a URL's host and port are trusted to be on a private address. */
function trusted(url: URL): boolean {
  const { host, port } = hostPort(url);
  return DOWNLOAD_TRUSTED_HOSTS.some(
    (entry) =>
      entry.host === host && (entry.port === null || entry.port === port)
  );
}

/**
 * Rejects a URL that is not http(s) or names a private IP address unless it is
 * trusted; returns whether it is trusted.
 */
export function checkUrl(value: string | URL): boolean {
  const url = parse(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw forbidden(url.href, `scheme ${url.protocol} is not allowed`);
  }
  if (trusted(url)) {
    return true;
  }
  if (blockedAddress(bareHost(url.hostname))) {
    throw forbidden(url.href, "destination not allowed");
  }
  return false;
}

/**
 * DNS lookup for the guarded agents: a host name that resolves to a private
 * address is refused when the connection opens, so DNS rebinding and every
 * redirect hop are checked too. IP literals skip lookup; `checkUrl` covers them.
 */
export function guardedLookup(
  host: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number
  ) => void
): void {
  dns.lookup(host, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, []);
      return;
    }
    const blocked = addresses.find(({ address }) => blockedAddress(address));
    if (blocked) {
      logger.warn(`Refused ${host}: resolves to ${blocked.address}`);
      callback(forbidden(host, "destination not allowed"), []);
      return;
    }
    if (options.all) {
      callback(null, addresses);
    } else {
      const [{ address, family }] = addresses;
      callback(null, address, family);
    }
  });
}

// axios and follow-redirects wrap a refused lookup or redirect in their own
// errors; find our DataError in the cause chain.
function refusal(error: unknown): DataError | null {
  for (let e = error; e instanceof Error; e = e.cause) {
    if (e instanceof DataError) return e;
  }
  return null;
}

const HTTPS_OPTIONS = {
  keepAliveMsecs: 5000,
  maxSockets: 150,
  maxFreeSockets: 10,
  timeout: 20000,
  freeSocketTimeout: 30000,
};

// Trusted destinations connect without the lookup guard; every other request
// and redirect hop goes through the guarded agents.
const AGENTS = {
  trusted: {
    http: new HttpAgent(),
    https: new HttpsAgent(HTTPS_OPTIONS),
  },
  guarded: {
    http: new HttpAgent({ lookup: guardedLookup }),
    https: new HttpsAgent({ ...HTTPS_OPTIONS, lookup: guardedLookup }),
  },
};

function agentsFor(isTrusted: boolean) {
  return isTrusted ? AGENTS.trusted : AGENTS.guarded;
}

const httpClient = axios.create();

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** Downloads an external URL; private addresses are refused (see `checkUrl`). */
export async function download(
  url: string
): Promise<{ mimeType: string; data: Buffer }> {
  logger.debug(`Downloading url from ${url}`);
  const agents = agentsFor(checkUrl(url));
  const { data, headers } = await (async () => {
    try {
      return await httpClient({
        httpAgent: agents.http,
        httpsAgent: agents.https,
        // An HTTP(S)_PROXY would connect to the proxy, not the target, and
        // bypass the lookup guard: downloads always connect directly.
        proxy: false,
        method: "get",
        headers: {
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          "User-Agent": USER_AGENT,
        },
        url,
        responseType: "arraybuffer",
        maxRedirects: DOWNLOAD_MAX_REDIRECTS,
        beforeRedirect: (options: { href: string; agents?: object }) => {
          options.agents = agentsFor(checkUrl(options.href));
        },
      });
    } catch (e) {
      throw refusal(e) ?? e;
    }
  })();

  let mimeType = headers[CONTENT_TYPE_HEADER];
  // TODO: temporary
  if (mimeType === "application/octet-stream") {
    mimeType = "video/mp4";
  }

  return { mimeType, data: data as Buffer };
}

export function extFromMime(type: string): string {
  switch (type) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "application/octet-stream":
    case "video/mp4":
      return "mp4";
    default:
      throw new Error(`Can't find type ${type}`);
  }
}
