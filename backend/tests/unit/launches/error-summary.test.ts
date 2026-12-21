import {
  errorSummary,
  dropIds,
  shortenUrls,
} from "packages/launches/error-summary";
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

  it("shortens the URLs of the cause", () => {
    const summary = errorSummary({
      message:
        "can't download https://s3.realistic-media.io/storage/uploads/2026/12/19/2d/c27d4b1f-17bc-4940-8f01-d2b172e6a676.png...",
    });

    expect(summary).toBe(
      "can't download s3.realistic-media.io/storage/uploads/2026/12/19/2d/…..."
    );
  });

  it("drops the ids of the cause", () => {
    const summary = errorSummary({
      message: "x",
      cause:
        "Generation failed for task 918113d6-d2c4-45b0-aafa-168369161982, HTTP 200: External",
    });

    expect(summary).toBe("Generation failed for task, HTTP 200: External");
  });

  it("keeps the ids of a cause that is nothing else", () => {
    const summary = errorSummary({
      message: "x",
      cause: "(918113d6-d2c4-45b0-aafa-168369161982)",
    });

    expect(summary).toBe("(918113d6-d2c4-45b0-aafa-168369161982)");
  });
});

describe("shorten urls", () => {
  it("cuts a URL to its host and path, with no file name", () => {
    const text = shortenUrls(
      "can't download https://piper.artworks.ai/storage/artefacts/2026-12-21_d0000f14f3.png - not found"
    );

    expect(text).toBe(
      "can't download piper.artworks.ai/storage/artefacts/… - not found"
    );
  });

  it("keeps the punctuation after a URL out of it", () => {
    const text = shortenUrls(
      "can't download https://s3.example.io/a/b/file.png... (see http://example.io/x?token=secret#top)."
    );

    expect(text).toBe(
      "can't download s3.example.io/a/b/…... (see example.io/…)."
    );
  });

  it("keeps the whole path of a URL to a folder", () => {
    expect(shortenUrls("GET https://api.example.io/v1/items/ failed")).toBe(
      "GET api.example.io/v1/items failed"
    );
  });

  it("keeps the host of a URL with no path", () => {
    expect(shortenUrls("GET https://api.example.io/ failed")).toBe(
      "GET api.example.io failed"
    );
  });

  it("keeps a text with no URL as it is", () => {
    const text = "Upstream API answered 503";

    expect(shortenUrls(text)).toBe(text);
  });
});

describe("drop ids", () => {
  it("drops UUIDs and long hex ids", () => {
    const text = dropIds(
      "Task 918113D6-D2C4-45B0-AAFA-168369161982 of project 64f1a2b3c4d5e6f708192a3b"
    );

    expect(text).toBe("Task of project");
  });

  it("keeps short ids, long numbers and long words", () => {
    const text =
      "Launch 0339aa63d7 took 12345678901234567890 ms in deadbeefcafebabe";

    expect(dropIds(text)).toBe(text);
  });

  it.each([
    {
      text: "Generation failed (918113d6-d2c4-45b0-aafa-168369161982)",
      dropped: "Generation failed",
    },
    {
      text: "task '918113d6-d2c4-45b0-aafa-168369161982' not found",
      dropped: "task not found",
    },
    {
      text: 'see ["64f1a2b3c4d5e6f708192a3b"] and `64f1a2b3c4d5e6f708192a3b`.',
      dropped: "see and.",
    },
    {
      text: "918113d6-d2c4-45b0-aafa-168369161982 failed: task 64f1a2b3c4d5e6f708192a3b; retry",
      dropped: "failed: task; retry",
    },
  ])("tidies $text to $dropped", ({ text, dropped }) => {
    expect(dropIds(text)).toBe(dropped);
  });

  it("keeps empty quotes that were not around an id", () => {
    const text = "Unknown model '' for 918113d6-d2c4-45b0-aafa-168369161982";

    expect(dropIds(text)).toBe("Unknown model '' for");
  });
});
