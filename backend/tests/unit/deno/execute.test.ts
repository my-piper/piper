import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("axios", () => ({
  default: {
    post: doubles.post,
    isAxiosError: (e: { isAxiosError?: boolean }) => e?.isAxiosError === true,
  },
}));

import { execute } from "packages/deno/execute";

function axiosError(status: number, data?: unknown) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });
}

function run() {
  return execute("function run() {}", "run", {});
}

beforeEach(() => {
  doubles.post.mockReset();
});

describe("Deno request errors", () => {
  it("keeps the message of an invalid request", async () => {
    doubles.post.mockRejectedValue(
      axiosError(400, { error: "script is required" })
    );

    const error = await run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: "script is required" });
    expect(error).not.toHaveProperty("code");
  });

  it("keeps the message and the code of a service fault", async () => {
    doubles.post.mockRejectedValue(
      axiosError(500, { error: "worker exited", code: "EPIPE" })
    );

    const error = await run().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: "worker exited", code: "EPIPE" });
  });

  it("sets no code for a service fault without one", async () => {
    doubles.post.mockRejectedValue(axiosError(500, { error: "worker exited" }));

    const error = await run().catch((e: unknown) => e);

    expect(error).toMatchObject({ message: "worker exited" });
    expect(error).not.toHaveProperty("code");
  });

  it.each([
    { name: "no body", data: undefined },
    { name: "an HTML body", data: "<html>Internal Server Error</html>" },
  ])("rethrows a 500 with $name as it came", async ({ data }) => {
    const original = axiosError(500, data);
    doubles.post.mockRejectedValue(original);

    const error = await run().catch((e: unknown) => e);

    expect(error).toBe(original);
  });
});
