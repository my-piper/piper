import { Check } from "./probes";

/** Every queue this worker processes still has running BullMQ workers. */
export function queuesRunning(
  queues: () => Iterable<{ isRunning(): boolean }>
): Check {
  return {
    name: "queues",
    run: async () => {
      for (const queue of queues()) {
        if (!queue.isRunning()) {
          throw new Error("A queue worker has stopped");
        }
      }
    },
  };
}

/** Puppeteer's browser has been launched and is still connected. */
export function browserConnected(
  browser: () => { connected: boolean } | undefined
): Check {
  return {
    name: "browser",
    run: async () => {
      if (!browser()?.connected) {
        throw new Error("Browser is not connected");
      }
    },
  };
}

type SocketsServer = {
  of(namespace: string): { adapter: { serverCount(): Promise<number> } };
};

/** The socket.io Redis adapter answers: counting servers asks its Redis. */
export function socketsAdapter(io: SocketsServer): Check {
  return {
    name: "io_redis",
    run: () => io.of("/").adapter.serverCount(),
  };
}
