import { InterruptCause } from "src/models/interrupt-cause";
import {
  interruptCauseText,
  runInterruptCause,
} from "src/utils/interrupt-cause";

describe("interruptCauseText", () => {
  it("words each cause as a short phrase", () => {
    const cases: [InterruptCause, string][] = [
      ["user", "Stopped by a user"],
      ["agent", "Stopped by an agent"],
      ["caller_ended", "Dropped by its caller"],
      ["parent_failed", "Its parent failed"],
      ["parent_interrupted", "Its parent was stopped"],
      ["parent_finished", "Its parent finished without it"],
      ["sibling_failed", "A sibling launch failed"],
      ["start_failed", "Could not start"],
      ["failed", "Stopped after it failed"],
      ["outputs_awaited", "Stopped once its awaited outputs were set"],
    ];

    const texts = cases.map(([cause]) => interruptCauseText(cause));

    expect(texts).toEqual(cases.map(([, text]) => text));
  });

  it("says nothing without a cause or for one it doesn't know", () => {
    // a Launch interrupted before causes were kept, and a newer backend's cause
    const causes = [undefined, null, "", "quota_exceeded", "toString"];

    const texts = causes.map((cause) => interruptCauseText(cause));

    expect(texts).toEqual([null, null, null, null, null]);
  });
});

describe("runInterruptCause", () => {
  it("tells why only for an interrupted run that recorded its cause", () => {
    const runs = [
      { status: "interrupted" as const, interruptCause: "user" as const },
      { status: "interrupted" as const },
      // a failed Launch is stopped too, but it ended with its error
      { status: "error" as const, interruptCause: "failed" as const },
      null,
    ];

    const texts = runs.map((run) => runInterruptCause(run));

    expect(texts).toEqual(["Stopped by a user", null, null, null]);
  });
});
