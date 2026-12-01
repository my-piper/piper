import {
  DataError,
  FatalError,
  MemoryLimitError,
  NotFoundError,
  PenTestingError,
  TimeoutError,
  TooManyRequestsError,
  UnauthorizedError,
  UnexpectedTimeout,
  UnknownError,
} from "core-kit/types/errors";
import { toInstance, toPlain } from "core-kit/packages/transform";
import { describe, expect, it } from "vitest";

describe("error defaults", () => {
  it.each([
    { make: () => new MemoryLimitError(), message: "Memory limit exceeded" },
    { make: () => new FatalError(), message: "Fatal error" },
    { make: () => new UnknownError(), message: "Unknown error" },
    { make: () => new PenTestingError(), message: "Pen testing error" },
    { make: () => new DataError(), message: "Data error" },
    { make: () => new NotFoundError(), message: "Not found" },
    { make: () => new UnauthorizedError(), message: "Unauthorized" },
    { make: () => new TooManyRequestsError(), message: "Too many requests" },
    { make: () => new TimeoutError(), message: "Task timeout" },
  ])("uses the message $message by default", ({ make, message }) => {
    const error = make();

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(message);
  });

  it.each([
    { make: () => new MemoryLimitError("m"), message: "m" },
    { make: () => new FatalError("m"), message: "m" },
    { make: () => new UnknownError("m"), message: "m" },
    { make: () => new PenTestingError("m"), message: "m" },
    { make: () => new DataError("m"), message: "m" },
    { make: () => new NotFoundError("m"), message: "m" },
    { make: () => new UnauthorizedError("m"), message: "m" },
    { make: () => new TooManyRequestsError("m"), message: "m" },
    { make: () => new TimeoutError("m"), message: "m" },
    { make: () => new UnexpectedTimeout("m"), message: "m" },
  ])("keeps a given message", ({ make, message }) => {
    const error = make();

    expect(error.message).toBe(message);
  });

  it.each([
    { make: () => new MemoryLimitError("m", "trace") },
    { make: () => new FatalError("m", "trace") },
    { make: () => new UnknownError("m", "trace") },
    { make: () => new DataError("m", undefined, "trace") },
    { make: () => new TimeoutError("m", "trace") },
  ])("replaces the stack with a given one", ({ make }) => {
    const error = make();

    expect(error.stack).toBe("trace");
  });

  it.each([
    { make: () => new MemoryLimitError() },
    { make: () => new FatalError() },
    { make: () => new UnknownError() },
    { make: () => new DataError() },
    { make: () => new TimeoutError() },
  ])("drops the stack when none is given", ({ make }) => {
    const error = make();

    expect(error.stack).toBeUndefined();
  });

  it.each([
    { make: () => new PenTestingError() },
    { make: () => new NotFoundError() },
    { make: () => new UnauthorizedError() },
    { make: () => new TooManyRequestsError() },
    { make: () => new UnexpectedTimeout("m") },
  ])("keeps the native stack", ({ make }) => {
    const error = make();

    expect(error.stack).toContain("Error");
  });

  it("names every error Error", () => {
    // Suspicious: no subclass sets its own name
    const names = [
      new FatalError(),
      new NotFoundError(),
      new DataError(),
      new UnexpectedTimeout("m"),
    ].map((e) => e.name);

    expect(names).toEqual(["Error", "Error", "Error", "Error"]);
  });

  it("tells the classes apart by type", () => {
    const error = new NotFoundError();

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).not.toBeInstanceOf(UnauthorizedError);
    expect(error).not.toBeInstanceOf(DataError);
  });
});

describe("DataError details", () => {
  it("has no details by default", () => {
    const error = new DataError("bad");

    expect(error.details).toBeUndefined();
  });

  it.each([
    { details: { field: "name" } },
    { details: [{ field: "a" }, { field: "b" }] },
    { details: null },
  ])("keeps details $details", ({ details }) => {
    const error = new DataError("bad", details as object);

    expect(error.details).toEqual(details);
  });

  it("serializes only the details through toPlain", () => {
    const error = new DataError("bad", { field: "name" });

    const plain = toPlain(error);

    expect(plain).toEqual({ details: { field: "name" } });
  });

  it("serializes an array of details", () => {
    const error = new DataError("bad", [{ field: "a" }]);

    const plain = toPlain(error);

    expect(plain).toEqual({ details: [{ field: "a" }] });
  });

  it("serializes nothing without details", () => {
    const error = new DataError("bad");

    const plain = toPlain(error);

    expect(plain).toEqual({});
  });

  it("reads details from JSON text", () => {
    const error = toInstance({ details: '{"field":"name"}' }, DataError);

    expect(error).toBeInstanceOf(DataError);
    expect(error.details).toEqual({ field: "name" });
  });
});
