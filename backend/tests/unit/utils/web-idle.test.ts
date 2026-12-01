import { createServer, Server, ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowHttpTestServer } from "../../helpers/network";

// The idle timeout is fixed at 20 s in production; here it is shortened so the
// silent-socket path can be exercised. The test server's host is trusted.
vi.mock("consts/web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("consts/web")>()),
  DOWNLOAD_IDLE_TIMEOUT: 150,
  DOWNLOAD_TRUSTED_HOSTS: [{ host: "127.0.0.1", port: null }],
}));

let server: Server;
let origin: string;
let respond: (res: ServerResponse) => void;

beforeEach(async () => {
  server = createServer((_req, res) => respond(res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  allowHttpTestServer(port);
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("download idle timeout", () => {
  it("refuses a server that never sends headers", async () => {
    const { download } = await import("utils/web");
    const { DataError } = await import("types/errors");
    respond = () => {};

    const result = download(`${origin}/a.png`);

    await expect(result).rejects.toThrow(DataError);
    await expect(result).rejects.toThrow("took too long");
  });

  it("refuses a body that goes silent after the headers", async () => {
    const { download } = await import("utils/web");
    const { DataError } = await import("types/errors");
    respond = (res) => {
      res.writeHead(200, { "content-type": "image/png" }).write("par");
    };

    const result = download(`${origin}/a.png`);

    await expect(result).rejects.toThrow(DataError);
    await expect(result).rejects.toThrow("took too long");
  });
});

describe("download error responses", () => {
  it("frees the socket of a non-2xx response", async () => {
    const { download } = await import("utils/web");
    let closed!: () => void;
    const socketClosed = new Promise<void>((resolve) => (closed = resolve));
    respond = (res) => {
      res.socket?.once("close", closed);
      // a body that is never finished: only a client that lets go closes it
      res.writeHead(404, { "content-type": "text/plain" }).write("gone");
    };

    const result = download(`${origin}/a.png`);

    await expect(result).rejects.toMatchObject({ response: { status: 404 } });
    await socketClosed;
  });
});
