import { createServer, Server } from "node:http";
import { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowHttpTestServer } from "../../helpers/network";

let server: Server;
let origin: string;
let requests: string[];
let redirectTo: string | undefined;

async function load(allowedHosts: string) {
  vi.stubEnv("DOWNLOAD_ALLOWED_HOSTS", allowedHosts);
  vi.resetModules();
  const { DataError } = await import("types/errors");
  const web = await import("utils/web");
  return { DataError, ...web };
}

function lookup(
  guardedLookup: Awaited<ReturnType<typeof load>>["guardedLookup"],
  host: string
) {
  return new Promise<string>((resolve, reject) =>
    guardedLookup(host, {}, (err, address) =>
      err ? reject(err) : resolve(address as string)
    )
  );
}

beforeEach(async () => {
  requests = [];
  redirectTo = undefined;
  server = createServer((req, res) => {
    requests.push(req.url ?? "");
    if (redirectTo) {
      res.writeHead(302, { location: redirectTo }).end();
    } else {
      res.writeHead(200, { "content-type": "image/png" }).end("png-bytes");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  allowHttpTestServer(port);
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("download", () => {
  it("downloads from an allowed host and port", async () => {
    const { download } = await load(origin.replace("http://", ""));

    const result = await download(`${origin}/a.png`);

    expect(result.mimeType).toBe("image/png");
    expect(result.data.toString()).toBe("png-bytes");
    expect(requests).toEqual(["/a.png"]);
  });

  it("connects directly even when an environment proxy is set", async () => {
    const { download } = await load(origin.replace("http://", ""));
    vi.stubEnv("HTTP_PROXY", "http://127.0.0.1:1");

    const result = await download(`${origin}/a.png`);

    expect(result.data.toString()).toBe("png-bytes");
    expect(requests).toEqual(["/a.png"]);
  });

  it("downloads from an allowed bare host on any port", async () => {
    const { download } = await load("127.0.0.1");

    const result = await download(`${origin}/a.png`);

    expect(result.data.toString()).toBe("png-bytes");
  });

  it("refuses an allowed host on another port", async () => {
    const { download, DataError } = await load("127.0.0.1:1");

    const result = download(`${origin}/a.png`);

    await expect(result).rejects.toThrow(DataError);
    await expect(result).rejects.toThrow("destination not allowed");
    expect(requests).toEqual([]);
  });

  it.each([
    { name: "loopback", url: () => `${origin}/a.png` },
    { name: "IPv4-mapped loopback", url: () => "http://[::ffff:127.0.0.1]/" },
    { name: "IPv6 loopback", url: () => "http://[::1]/" },
    { name: "cloud metadata", url: () => "http://169.254.169.254/latest" },
    { name: "private network", url: () => "http://10.0.0.5:8188/out.png" },
    { name: "hex-encoded loopback", url: () => "http://0x7f.1/" },
  ])("refuses a $name address", async ({ url }) => {
    const { download, DataError } = await load("");

    const result = download(url());

    await expect(result).rejects.toThrow(DataError);
    await expect(result).rejects.toThrow("destination not allowed");
    expect(requests).toEqual([]);
  });

  it("refuses a malformed URL", async () => {
    const { download, DataError } = await load("");

    const result = download("not a url");

    await expect(result).rejects.toThrow(DataError);
    await expect(result).rejects.toThrow("malformed URL");
  });

  it.each(["file:///etc/passwd", "ftp://example.com/a.png"])(
    "refuses the scheme of %s",
    async (url) => {
      const { download, DataError } = await load("");

      const result = download(url);

      await expect(result).rejects.toThrow(DataError);
      await expect(result).rejects.toThrow("is not allowed");
    }
  );

  it.each([
    { name: "IPv6 loopback", location: "http://[::1]/secret" },
    { name: "cloud metadata", location: "http://169.254.169.254/latest" },
    { name: "another port", location: "http://127.0.0.1:6379/" },
  ])(
    "refuses a redirect from an allowed origin to $name",
    async ({ location }) => {
      const { download, DataError } = await load(origin.replace("http://", ""));
      redirectTo = location;

      const result = download(`${origin}/a.png`);

      await expect(result).rejects.toThrow(DataError);
      await expect(result).rejects.toThrow("destination not allowed");
      expect(requests).toEqual(["/a.png"]);
    }
  );
});

describe("guardedLookup", () => {
  it("refuses a host name that resolves to a private address", async () => {
    const { guardedLookup, DataError } = await load("localhost");

    const result = lookup(guardedLookup, "localhost");

    await expect(result).rejects.toThrow(DataError);
    await expect(result).rejects.toThrow(
      "Can't download localhost: destination not allowed"
    );
  });
});
