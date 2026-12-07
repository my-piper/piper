import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { allowTestServer } from "./network";

/**
 * A TCP proxy in front of the run's Deno, so the suite can take the sandbox
 * away (a restart: connections reset, then refused) without stopping the
 * Deno the other suites share.
 */
function createDenoProxy(denoPort: number) {
  const sockets = new Set<net.Socket>();
  let server: net.Server;

  const start = (port = 0) =>
    new Promise<number>((resolve) => {
      server = net.createServer((client) => {
        const upstream = net.connect({ host: "127.0.0.1", port: denoPort });
        for (const socket of [client, upstream]) {
          sockets.add(socket);
          socket.on("close", () => sockets.delete(socket));
          socket.on("error", () => socket.destroy());
        }
        client.pipe(upstream).pipe(client);
      });
      server.listen(port, "127.0.0.1", () =>
        resolve((server.address() as net.AddressInfo).port)
      );
    });

  // drops the open connections with a reset, as a restarting Deno does
  const resetConnections = () =>
    sockets.forEach((socket) => socket.resetAndDestroy());

  const stop = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      resetConnections();
    });

  return { start, stop, resetConnections };
}

const SLOW_SCRIPT = `export async function run() {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  return "finished";
}`;

describe("a Deno restart", () => {
  const denoPort = Number(new URL(process.env.DENO_URL).port);
  const proxy = createDenoProxy(denoPort);
  let port: number;
  let execute: typeof import("packages/deno/execute").execute;
  // from the modules loaded after the reset, as execute throws it
  let SandboxUnavailableError: typeof import("types/errors").SandboxUnavailableError;

  beforeAll(async () => {
    port = await proxy.start();
    allowTestServer(port);
    // the network guard reads DENO_URL, stubbed below, for each test: the
    // proxy itself still connects to the real Deno
    allowTestServer(denoPort);
    vi.stubEnv("DENO_URL", `http://127.0.0.1:${port}/`);
    vi.resetModules();
    ({ execute } = await import("packages/deno/execute"));
    ({ SandboxUnavailableError } = await import("types/errors"));
  });

  afterAll(async () => {
    await proxy.stop();
    vi.unstubAllEnvs();
  });

  it("makes a run in flight, and runs while it is down, sandbox unavailable", async () => {
    const run = (script: string) =>
      execute(script, "run", {}, { isolation: "none", timeout: 10_000 });

    const inFlight = run(SLOW_SCRIPT).catch((e: unknown) => e);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await proxy.stop();
    const dropped = await inFlight;
    const refused = await run(SLOW_SCRIPT).catch((e: unknown) => e);
    await proxy.start(port);
    const back = await run(`export function run() { return "back"; }`);

    expect(dropped).toBeInstanceOf(SandboxUnavailableError);
    expect(refused).toBeInstanceOf(SandboxUnavailableError);
    expect(back.result).toBe("back");
  });
});
