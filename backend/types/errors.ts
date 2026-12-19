import { Expose, objectTransformer, Transform } from "utils/transform";

export class MemoryLimitError extends Error {
  constructor(message: string = "Memory limit exceeded", stack?: string) {
    super(message);
    this.stack = stack;
  }
}

export class FatalError extends Error {
  constructor(message: string = "Fatal error", stack?: string) {
    super(message);
    this.stack = stack;
  }
}

export class UnknownError extends Error {
  constructor(message: string = "Unknown error", stack?: string) {
    super(message);
    this.stack = stack;
  }
}

export class PenTestingError extends Error {
  constructor(message: string = "Pen testing error") {
    super(message);
  }
}

export class DataError extends Error {
  @Expose()
  @Transform(objectTransformer)
  details?: object | object[];

  constructor(
    message: string = "Data error",
    details?: object | object[],
    stack?: string
  ) {
    super(message);
    this.details = details;
    this.stack = stack;
  }
}

/**
 * The user's input, or what was made from it, is rejected: moderation blocked
 * a generated image, a Child Launch's inputs are invalid. Not a fault of the
 * app: a Node failing with it doesn't run again and isn't sent to Sentry.
 */
export class UserError extends Error {
  @Expose()
  @Transform(objectTransformer)
  details?: object | object[];

  constructor(
    message: string = "User error",
    details?: object | object[],
    stack?: string
  ) {
    super(message);
    this.details = details;
    this.stack = stack;
  }
}

/** Who caused an error: the user (UserError) or the app (any other). */
export const ERROR_KINDS = ["user", "app"] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export function errorKind(error: unknown): ErrorKind {
  return error instanceof UserError ? "user" : "app";
}

export class NotFoundError extends Error {
  constructor(message: string = "Not found") {
    super(message);
  }
}

export class UnauthorizedError extends Error {
  constructor(message: string = "Unauthorized") {
    super(message);
  }
}

/** The user may see the resource but not do this with it; answered with HTTP 403. */
export class ForbiddenError extends Error {
  constructor(message: string = "Forbidden") {
    super(message);
  }
}

export class TooManyRequestsError extends Error {
  constructor(message: string = "Too many requests") {
    super(message);
  }
}

/**
 * The Deno sandbox could not run the script, through no fault of the script:
 * it could not be reached, dropped the request (a restart), was draining,
 * stopped answering, or loaded the script too slowly (SANDBOX_NOT_READY). The
 * node waits and runs again without using an attempt (see
 * packages/nodes/sandbox-wait).
 */
export class SandboxUnavailableError extends Error {
  constructor(message: string = "Sandbox unavailable") {
    super(message);
    this.name = "SandboxUnavailableError";
  }
}

export class TimeoutError extends Error {
  constructor(message: string = "Task timeout", stack?: string) {
    super(message);
    this.stack = stack;
  }
}

export class UnexpectedTimeout extends Error {
  constructor(message: string) {
    super(message);
  }
}

/** A write clashes with data that already exists; answered with HTTP 409. */
export class ConflictError extends Error {
  constructor(message: string = "Conflict") {
    super(message);
  }
}
