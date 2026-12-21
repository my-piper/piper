import { LaunchFailure } from "models/launch";
import {
  errorSignature,
  PLACEHOLDERS,
  SIGNATURE_INPUT_LIMIT,
  SIGNATURE_LIMIT,
  SIGNATURE_PATTERN,
  signedFailure,
} from "packages/launches/error-signature";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATION = join(
  __dirname,
  "../../../../migrations/mongo/000041_sign_launch_failures.up.json"
);

describe("the Error Signature of a message", () => {
  it.each([
    {
      message: "Launch 0f6c4a2e-9b1d-4c3a-8e2f-7a6b5c4d3e2f failed",
      signature: "Launch <uuid> failed",
    },
    {
      message: "Project 64f1a2b3c4d5e6f708192a3b not found",
      signature: "Project <id> not found",
    },
    {
      message: "Child launch summary (a1b2c3d4e5) failed: boom",
      signature: "Child launch summary (<hex>) failed: boom",
    },
    { message: "Bad pointer 0xDEADBEEF", signature: "Bad pointer <hex>" },
    {
      message: "Request failed with status code 429 after 2.5 seconds",
      signature: "Request failed with status code <n> after <n> seconds",
    },
    { message: "Timeout after 30s", signature: "Timeout after <n>s" },
    {
      message: `Unknown model "gpt-9" for 'chat' and \`tools\``,
      signature: "Unknown model <str> for <str> and <str>",
    },
    {
      message: "Can't read the file, it doesn't exist",
      signature: "Can't read the file, it doesn't exist",
    },
    {
      // Invalid path "a\"cat" and `b\`c` and 'it\'s'
      message: "Invalid path \"a\\\"cat\" and `b\\`c` and 'it\\'s'",
      signature: "Invalid path <str> and <str> and <str>",
    },
    {
      message: String.raw`Unclosed "a\" quote`,
      signature: String.raw`Unclosed "a\" quote`,
    },
    { message: "node1 failed in v2", signature: "node1 failed in v2" },
    { message: "Decaf facade", signature: "Decaf facade" },
    { message: "  boom \n", signature: "boom" },
  ])("of $message is $signature", ({ message, signature }) => {
    const signed = errorSignature(message);

    expect(signed).toBe(signature);
  });

  it("is the same for two occurrences of one error", () => {
    const first = errorSignature(
      'Upload of "cat.png" to bucket b-12 failed: HTTP 503'
    );

    const second = errorSignature(
      'Upload of "dog.jpg" to bucket b-7 failed: HTTP 502'
    );

    expect(first).toBe(second);
  });

  it("is the same for two downloads of different files in one folder", () => {
    const first = errorSignature(
      "can't download https://piper.artworks.ai/storage/artefacts/2026-12-21_d0000f14f3.png - not found"
    );

    const second = errorSignature(
      "can't download https://piper.artworks.ai/storage/artefacts/2026-12-20_abcdefabcd.png - not found"
    );

    expect(first).toBe(second);
    expect(first).toBe(
      "can't download piper.artworks.ai/storage/artefacts/… - not found"
    );
  });

  it("cuts a URL before its numbers become placeholders", () => {
    const signed = errorSignature(
      "can't download https://s3.example.io/uploads/2026/12/19/c27d4b1f.png."
    );

    expect(signed).toBe("can't download s3.example.io/uploads/<n>/<n>/<n>/….");
  });

  it("keeps the hosts and folders of URLs apart", () => {
    const first = errorSignature("GET https://a.example.io/v1/x.json failed");

    const second = errorSignature("GET https://b.example.io/v1/x.json failed");

    expect(first).not.toBe(second);
  });

  it("keeps a backslash-escaped quote inside the quoted string", () => {
    const first = errorSignature(String.raw`Invalid path "a\"cat"`);

    const second = errorSignature(String.raw`Invalid path "a\"dog"`);

    expect(first).toBe(second);
    expect(first).toBe("Invalid path <str>");
  });

  it("is capped in code points", () => {
    const message = "é".repeat(SIGNATURE_LIMIT + 50);

    const signed = errorSignature(message);

    expect(Array.from(signed)).toHaveLength(SIGNATURE_LIMIT);
  });

  it("reads only the head of a long message", () => {
    const message = `${"x".repeat(SIGNATURE_INPUT_LIMIT - 1)} 12345`;

    const signed = errorSignature(message);

    expect(signed).toBe("x".repeat(SIGNATURE_LIMIT));
  });
});

describe("a failure as a Launch stores it", () => {
  it("is signed from a Child Launch's cause, without its keys or ids", () => {
    const failure = new LaunchFailure({
      node: "summarize",
      message: "Child launch summary (a1b2c3d4e5) failed: Quota of 100 hit",
      child: "a1b2c3d4e5",
      cause: "Quota of 100 hit",
    });

    const signed = signedFailure(failure);

    expect(signed).toEqual(
      new LaunchFailure({
        ...failure,
        signature: "Quota of <n> hit",
        kind: "app",
      })
    );
  });

  it.each([
    { kind: "user" as const, stored: "user" },
    { kind: "app" as const, stored: "app" },
    { kind: undefined, stored: "app" },
  ])("keeps the kind $kind as $stored", ({ kind, stored }) => {
    const failure = new LaunchFailure({ node: "a", message: "boom", kind });

    const signed = signedFailure(failure);

    expect(signed.kind).toBe(stored);
  });
});

describe("the backfill of migration 000041", () => {
  // MongoDB has no regex replace: the migration signs with $regexFindAll, so
  // it must carry the same pattern, placeholders and limits
  const migration = readFileSync(MIGRATION, "utf8");

  it("signs with the same pattern and placeholders", () => {
    const pattern = JSON.stringify({
      input: "$$text",
      regex: SIGNATURE_PATTERN,
      options: "i",
    });

    const compact = JSON.stringify(JSON.parse(migration));

    expect(compact).toContain(pattern);
    expect(compact).toContain(JSON.stringify(PLACEHOLDERS));
  });

  it("caps with the same limits", () => {
    const compact = JSON.stringify(JSON.parse(migration));

    expect(compact).toContain(`"$$value.out"`);
    expect(compact).toContain(`,0,${SIGNATURE_INPUT_LIMIT}]`);
    expect(compact).toContain(`,0,${SIGNATURE_LIMIT}]`);
  });
});
