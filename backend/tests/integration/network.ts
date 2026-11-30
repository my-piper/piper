import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";
import { vi } from "vitest";

const connectSocket = net.Socket.prototype.connect;
const nativeFetch = globalThis.fetch;
// ports of HTTP servers a suite itself listens on
const testServerPorts = new Set<number>();

/** Lets the suite connect, and fetch, to its own server on the port. */
export function allowTestServer(port: number) {
  testServerPorts.add(port);
}

function isTestServer(input: Parameters<typeof fetch>[0]) {
  const url = new URL(input instanceof Request ? input.url : input);
  return (
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    testServerPorts.has(Number(url.port))
  );
}

export function restrictNetwork() {
  const ports = [
    new URL(process.env.MONGO_URL).port,
    process.env.BULL_REDIS_PORT,
    new URL(process.env.DENO_URL).port,
    new URL(process.env.CLICKHOUSE_URL).port,
  ].map(Number);
  const reject = () => {
    throw new Error(
      "Integration connections must use this run's disposable services"
    );
  };

  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (
    this: net.Socket,
    ...args: unknown[]
  ) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const destination = first as {
      host?: string;
      port?: number;
      path?: string;
    };
    if (
      destination?.host === "127.0.0.1" &&
      (ports.includes(Number(destination.port)) ||
        testServerPorts.has(Number(destination.port))) &&
      (destination.path === undefined || destination.path === null)
    ) {
      return connectSocket.apply(this, args);
    }
    return reject();
  });
  vi.spyOn(tls, "connect").mockImplementation(reject);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
    isTestServer(input) ? nativeFetch(input, init) : reject()
  );
  syncBuiltinESMExports();
}
