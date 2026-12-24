import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("axios", () => ({
  default: {
    post: doubles.post,
    isAxiosError: (e: { isAxiosError?: boolean }) => e?.isAxiosError === true,
  },
}));

import { execute } from "packages/deno/execute";
import { workerMetrics } from "packages/monitoring/worker-metrics";

const NODE = { execution: "deferred", package: "openai", _id: "chat" };

function axiosError(status?: number, data: object = {}) {
  return Object.assign(new Error("request failed"), {
    isAxiosError: true,
    response: status ? { status, data } : undefined,
  });
}

beforeEach(() => {
  doubles.post.mockReset();
});

describe("Deno request metrics", () => {
  it("observes a request that returns a result as 2xx", async () => {
    const observe = vi.spyOn(workerMetrics, "observeDenoRequest");
    doubles.post.mockResolvedValue({
      status: 200,
      data: { result: { __type: "next" }, logs: [] },
    });

    await execute("function run() {}", "run", {}, { node: NODE });

    expect(observe).toHaveBeenCalledExactlyOnceWith(
      NODE,
      "2xx",
      expect.any(Number)
    );
  });

  it.each([
    { name: "a failed script", error: axiosError(422, {}), status: "4xx" },
    {
      name: "a script that rejects the user's input",
      error: axiosError(422, { code: "USER_ERROR" }),
      status: "user",
    },
    {
      name: "a script that ran out of time",
      error: axiosError(422, { code: "TIMEOUT_ERROR" }),
      status: "4xx",
    },
    { name: "a Deno failure", error: axiosError(500), status: "5xx" },
    { name: "no response", error: axiosError(), status: "error" },
    {
      name: "a draining sandbox",
      error: axiosError(503),
      status: "unavailable",
    },
    {
      name: "a sandbox that is not there",
      error: Object.assign(axiosError(), { code: "ECONNREFUSED" }),
      status: "unavailable",
    },
  ])("observes $name as $status", async ({ error, status }) => {
    const observe = vi.spyOn(workerMetrics, "observeDenoRequest");
    doubles.post.mockRejectedValue(error);

    await expect(
      execute("function run() {}", "run", {}, { node: NODE })
    ).rejects.toBeDefined();

    expect(observe).toHaveBeenCalledExactlyOnceWith(
      NODE,
      status,
      expect.any(Number)
    );
  });
});
