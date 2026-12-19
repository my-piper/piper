import { beforeEach, describe, expect, it, vi } from "vitest";

const { client, transaction } = vi.hoisted(() => {
  const transaction = {
    get: vi.fn(),
    set: vi.fn(),
    rPush: vi.fn(),
    exists: vi.fn(),
    eval: vi.fn(),
    exec: vi.fn(),
  };
  const client = {
    get: vi.fn(),
    set: vi.fn(),
    lRem: vi.fn(),
    lPos: vi.fn(),
    zAdd: vi.fn(),
    zScore: vi.fn(),
    zRangeWithScores: vi.fn(),
    eval: vi.fn(),
    multi: vi.fn(() => transaction),
  };
  return { client, transaction };
});

vi.mock("app/redis/redis", () => ({ default: client }));

const { redisStore } = await import("packages/launches/live-state/redis-store");

beforeEach(() => {
  client.multi.mockImplementation(() => transaction);
});

describe("the Redis store of the Launch live state", () => {
  it("runs one command directly on the client", async () => {
    client.get.mockResolvedValue("value");

    const replies = await redisStore.exec([{ op: "get", key: "launch:x" }]);

    expect(replies).toEqual(["value"]);
    expect(client.multi).not.toHaveBeenCalled();
  });

  it.each([
    {
      command: { ttl: 60 },
      options: { EX: 60 },
    },
    { command: { keepTtl: true }, options: { KEEPTTL: true } },
    { command: { ttl: 60, nx: true }, options: { EX: 60, NX: true } },
    { command: {}, options: {} },
  ])("maps set options $options", async ({ command, options }) => {
    await redisStore.exec([{ op: "set", key: "k", value: "v", ...command }]);

    expect(client.set).toHaveBeenCalledExactlyOnceWith("k", "v", options);
  });

  it("removes every occurrence of a value from a list", async () => {
    await redisStore.exec([{ op: "lRem", key: "scope", value: "launch" }]);

    expect(client.lRem).toHaveBeenCalledExactlyOnceWith("scope", 0, "launch");
  });

  it("finds the position of a value in a list", async () => {
    client.lPos.mockResolvedValue(2);

    const replies = await redisStore.exec([
      { op: "lPos", key: "scope", value: "launch" },
    ]);

    expect(replies).toEqual([2]);
    expect(client.lPos).toHaveBeenCalledExactlyOnceWith("scope", "launch");
  });

  it("adds a sorted set member with its score", async () => {
    await redisStore.exec([
      { op: "zAdd", key: "launches:running", member: "a", score: 5 },
    ]);

    expect(client.zAdd).toHaveBeenCalledExactlyOnceWith("launches:running", {
      score: 5,
      value: "a",
    });
  });

  it("reads the score of a sorted set member", async () => {
    client.zScore.mockResolvedValue(5);

    const replies = await redisStore.exec([
      { op: "zScore", key: "launches:running", member: "a" },
    ]);

    expect(replies).toEqual([5]);
    expect(client.zScore).toHaveBeenCalledExactlyOnceWith(
      "launches:running",
      "a"
    );
  });

  it("reads a whole sorted set with its scores", async () => {
    client.zRangeWithScores.mockResolvedValue([{ value: "a", score: 5 }]);

    const replies = await redisStore.exec([
      { op: "zRangeWithScores", key: "launches:running" },
    ]);

    expect(replies).toEqual([[{ value: "a", score: 5 }]]);
    expect(client.zRangeWithScores).toHaveBeenCalledExactlyOnceWith(
      "launches:running",
      0,
      -1
    );
  });

  it("runs a batch as one MULTI transaction and returns its replies", async () => {
    transaction.exec.mockResolvedValue(["OK", 1, 1]);

    const replies = await redisStore.exec([
      { op: "set", key: "a", value: "1", ttl: 5 },
      { op: "rPush", key: "b", values: ["x"] },
      { op: "exists", key: "a" },
    ]);

    expect(replies).toEqual(["OK", 1, 1]);
    expect(client.multi).toHaveBeenCalledOnce();
    expect(transaction.set).toHaveBeenCalledWith("a", "1", { EX: 5 });
    expect(transaction.rPush).toHaveBeenCalledWith("b", ["x"]);
    expect(transaction.exists).toHaveBeenCalledWith("a");
    expect(client.set).not.toHaveBeenCalled();
  });

  it.each([
    {
      command: {
        op: "setUnless" as const,
        key: "status",
        value: "v",
        ttl: 60,
        unless: "interrupted",
      },
      keys: ["status", "interrupted"],
      args: ["v", "60"],
    },
    {
      command: {
        op: "replace" as const,
        key: "status",
        from: "a",
        value: "b",
        ttl: 60,
      },
      keys: ["status"],
      args: ["a", "b", "60"],
    },
    {
      command: { op: "delUnless" as const, key: "status", unless: "flag" },
      keys: ["status", "flag"],
      args: [],
    },
    {
      command: { op: "delIf" as const, key: "lock", value: "run-1" },
      keys: ["lock"],
      args: ["run-1"],
    },
  ])(
    "runs $command.op as one script in the transaction",
    async ({ command, keys, args }) => {
      transaction.exec.mockResolvedValue(["OK", 1]);

      await redisStore.exec([{ op: "set", key: "a", value: "1" }, command]);

      expect(transaction.eval).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("redis.call"),
        { keys, arguments: args }
      );
      expect(client.eval).not.toHaveBeenCalled();
    }
  );

  describe("a guarded batch", () => {
    const guard = { key: "lock", value: "run-1" };

    it("reads the guard first, runs each write as a guarded script and reads plainly", async () => {
      transaction.exec.mockResolvedValue(["run-1", "OK", 1, 1]);

      const replies = await redisStore.execIf(
        [guard],
        [
          { op: "set", key: "a", value: "1", ttl: 5 },
          { op: "exists", key: "a" },
          { op: "expire", key: "a", ttl: 10 },
        ]
      );

      expect(replies).toEqual(["OK", 1, true]);
      expect(transaction.get).toHaveBeenCalledExactlyOnceWith("lock");
      expect(transaction.exists).toHaveBeenCalledExactlyOnceWith("a");
      expect(transaction.eval.mock.calls).toEqual([
        [
          expect.stringContaining('redis.call("GET", KEYS[1]) ~= ARGV[1]'),
          { keys: ["lock", "a"], arguments: ["run-1", "1", "EX", "5"] },
        ],
        [
          expect.stringContaining('redis.call("EXPIRE", KEYS[2]'),
          { keys: ["lock", "a"], arguments: ["run-1", "10"] },
        ],
      ]);
      expect(transaction.set).not.toHaveBeenCalled();
    });

    it("runs a conditional command behind the guard in the same script", async () => {
      transaction.exec.mockResolvedValue(["run-1", "OK"]);

      await redisStore.execIf(
        [guard],
        [
          {
            op: "setUnless",
            key: "status",
            value: "v",
            ttl: 60,
            unless: "interrupted",
          },
        ]
      );

      expect(transaction.eval).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('redis.call("EXISTS", KEYS[3])'),
        {
          keys: ["lock", "status", "interrupted"],
          arguments: ["run-1", "v", "60"],
        }
      );
    });

    it("checks a guard without a value for an absent key", async () => {
      transaction.exec.mockResolvedValue([null, 1]);

      const replies = await redisStore.execIf(
        [{ key: "lock", value: null }],
        [{ op: "del", key: "a" }]
      );

      expect(replies).toEqual([1]);
      expect(transaction.eval).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('redis.call("EXISTS", KEYS[1]) == 1'),
        { keys: ["lock", "a"], arguments: [] }
      );
    });

    it("checks every guard of a batch in each write", async () => {
      transaction.exec.mockResolvedValue([null, "run-1", 1]);

      const replies = await redisStore.execIf(
        [
          { key: "lock", value: null },
          { key: "last", value: "run-1" },
        ],
        [{ op: "del", key: "a" }]
      );

      expect(replies).toEqual([1]);
      expect(transaction.get.mock.calls).toEqual([["lock"], ["last"]]);
      expect(transaction.eval).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('redis.call("GET", KEYS[2]) ~= ARGV[1]'),
        { keys: ["lock", "last", "a"], arguments: ["run-1"] }
      );
    });

    it.each([
      { guard: { key: "lock", value: "run-1" }, held: "run-2" },
      { guard: { key: "lock", value: "run-1" }, held: null },
      { guard: { key: "lock", value: null }, held: "run-2" },
    ])(
      "gives no replies when the guard holds $held",
      async ({ guard, held }) => {
        transaction.exec.mockResolvedValue([held, null]);

        const replies = await redisStore.execIf(
          [guard],
          [{ op: "del", key: "a" }]
        );

        expect(replies).toBeNull();
      }
    );
  });
});
