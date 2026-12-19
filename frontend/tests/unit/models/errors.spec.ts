import { InternalError, NetworkError } from "src/models/errors";

describe("an AppError", () => {
  it("has no message when none is given", () => {
    const error = new NetworkError();

    expect(error.message).toBe("");
  });

  it("has no message when it is given null", () => {
    const error = new InternalError(null);

    expect(error.message).toBe("");
  });

  it("keeps a given message", () => {
    const error = new InternalError("boom");

    expect(error.message).toBe("boom");
  });
});
