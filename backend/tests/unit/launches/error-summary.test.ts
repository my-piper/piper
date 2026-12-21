import { errorSummary, shortenIds } from "packages/launches/error-summary";
import { describe, expect, it } from "vitest";

describe("error summary", () => {
  it("shows the recorded root cause of a nested Child Launch", () => {
    const message =
      "Child launch nested_1 (0339aa63d7) failed: Child launch nested_2 (5f1e2d3c4b) failed: Execution timeout";

    const summary = errorSummary({ message, cause: "Execution timeout" });

    expect(summary).toBe("Execution timeout");
  });

  it("drops the Child Launch wording of a failure stored with no cause", () => {
    const message =
      "Child launch nested_1 (0339aa63d7) failed: Child launch nested_2 (5f1e2d3c4b) failed: Execution timeout";

    const summary = errorSummary({ message });

    expect(summary).toBe("Execution timeout");
  });

  it("keeps a failure with no Child Launch and no ids as it is", () => {
    const summary = errorSummary({ message: "Upstream API answered 503" });

    expect(summary).toBe("Upstream API answered 503");
  });

  it("shortens the ids of the cause", () => {
    const summary = errorSummary({
      message: "x",
      cause:
        "Generation failed for task 918113d6-d2c4-45b0-aafa-168369161982, HTTP 200: External",
    });

    expect(summary).toBe(
      "Generation failed for task 918113d6…, HTTP 200: External"
    );
  });
});

describe("shorten ids", () => {
  it("cuts UUIDs and long hex ids to their first 8 characters", () => {
    const text = shortenIds(
      "Task 918113D6-D2C4-45B0-AAFA-168369161982 of project 64f1a2b3c4d5e6f708192a3b"
    );

    expect(text).toBe("Task 918113D6… of project 64f1a2b3…");
  });

  it("keeps short ids, long numbers and long words", () => {
    const text =
      "Launch 0339aa63d7 took 12345678901234567890 ms in deadbeefcafebabe";

    expect(shortenIds(text)).toBe(text);
  });
});
