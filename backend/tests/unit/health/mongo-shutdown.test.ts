import { beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (signal: NodeJS.Signals) => Promise<void>;

const { order, client } = vi.hoisted(() => {
  const order: string[] = [];
  const client = {
    db: () => ({ collection: () => ({}) }),
    connect: async () => undefined,
    close: async () => {
      order.push("mongo");
    },
  };
  return { order, client };
});

// the real module, on a client double that never connects
vi.unmock("app/mongo");
vi.mock("mongodb", () => ({
  MongoClient: class {
    constructor() {
      return client;
    }
  },
}));

let handlers: Map<string, Handler>;
let exit: ReturnType<typeof vi.fn>;

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;

beforeEach(() => {
  order.length = 0;
  handlers = new Map();
  vi.spyOn(process, "on").mockImplementation(((
    event: string,
    handler: Handler
  ) => {
    handlers.set(event, handler);
    return process;
  }) as never);
  exit = vi.fn();
  vi.spyOn(process, "exit").mockImplementation(exit as never);
});

describe("app/mongo", () => {
  it("closes the Mongo client on shutdown, after stopping", async () => {
    await import("app/mongo");
    const { onShutdown } = await import("utils/shutdown");
    onShutdown(logger, async () => {
      order.push("stop");
    });

    await handlers.get("SIGTERM")("SIGTERM");

    expect(order).toEqual(["stop", "mongo"]);
    expect(exit).toHaveBeenCalledWith(0);
  });
});
