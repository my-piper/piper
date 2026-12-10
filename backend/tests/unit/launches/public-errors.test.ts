import { LaunchFailure } from "models/launch";
import { publicErrors } from "packages/launches/public-errors";
import { describe, expect, it } from "vitest";

function failure(defs: Partial<LaunchFailure>): LaunchFailure {
  return new LaunchFailure({ node: "deploy_node", ...defs });
}

describe("public errors", () => {
  it("shows the recorded cause instead of the error with child keys and ids", () => {
    const message =
      "Child launch nested_1 (0b854b8638) failed: Execution timeout";

    const errors = publicErrors(
      [message],
      [failure({ message, child: "0b854b8638", cause: "Execution timeout" })]
    );

    expect(errors).toEqual(["Execution timeout"]);
  });

  it("keeps an error with no recorded cause as it is", () => {
    const errors = publicErrors(
      ["Upstream API is down"],
      [failure({ message: "Upstream API is down" })]
    );

    expect(errors).toEqual(["Upstream API is down"]);
  });

  it("shows each cause once, in the order it first appears", () => {
    const failures = [
      failure({ message: "a", cause: "Execution timeout" }),
      failure({ message: "b", cause: "Bad input" }),
      failure({ message: "c", cause: "Execution timeout" }),
    ];

    const errors = publicErrors(["a", "b", "c"], failures);

    expect(errors).toEqual(["Execution timeout", "Bad input"]);
  });

  it.each([
    {
      name: "nested child failures",
      stored:
        "Child launch nested_1 (0b854b8638) failed: Child launch inner (a1b2c3) failed: Execution timeout",
      shown: "Execution timeout",
    },
    {
      name: "several errors of a child",
      stored:
        "Child launch summary (child-1) failed: Bad input; Child launch inner (c2) failed: Execution timeout",
      shown: "Bad input; Execution timeout",
    },
    {
      name: "a child whose key has spaces",
      stored: "Child launch my summary (child-1) failed: Execution timeout",
      shown: "Execution timeout",
    },
    {
      name: "a child that is gone",
      stored: "Child launch summary (child-1) was not started or has expired",
      shown: "A child launch expired",
    },
  ])(
    "strips the child wording of $name stored without causes",
    ({ stored, shown }) => {
      const errors = publicErrors([stored]);

      expect(errors).toEqual([shown]);
    }
  );

  it("reads the errors alone when the failures don't match them", () => {
    const stored = "Child launch summary (child-1) failed: Execution timeout";

    const errors = publicErrors(
      [stored, "Later"],
      [failure({ message: stored, cause: "ignored" })]
    );

    expect(errors).toEqual(["Execution timeout", "Later"]);
  });
});
