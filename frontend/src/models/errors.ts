import { Expose, Transform, Type } from "class-transformer";
import { objectTransformer } from "src/transformers/object";

export class AppError extends Error {
  code!: string;

  // Set only on DataError (validation details from the API); absent otherwise.
  details?: object | object[];

  // an absent message stays "", never "null"
  constructor(message: string | null = null) {
    super(message ?? undefined);
  }
}

// An error a component shows: HTTP failures arrive as AppError subclasses, other
// failures as plain Error, so `details` may be missing.
export type DisplayError = Error & Pick<AppError, "details">;

/**
 * An error's details as readable lines (#477). Empty details and `{ code }`
 * details (those are for the app's logic) show nothing; an object shows its
 * `message`, or else its `key: value` pairs.
 */
export function formatErrorDetails(details: unknown): string[] {
  if (details == null) {
    return [];
  }
  const list = Array.isArray(details) ? details : [details];
  return list.map(formatDetail).filter((line) => line.length > 0);
}

function formatDetail(detail: unknown): string {
  if (detail == null) {
    return "";
  }
  if (typeof detail !== "object") {
    return String(detail);
  }
  const { message } = detail as { message?: unknown };
  if (typeof message === "string") {
    return message;
  }
  const entries = Object.entries(detail);
  if (entries.length === 1 && entries[0][0] === "code") {
    return "";
  }
  return entries
    .map(([key, value]) => `${key}: ${formatValue(value)}`)
    .join(", ");
}

function formatValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export class NetworkError extends AppError {}

export class UnauthorizedError extends AppError {}

export class NotFoundError extends AppError {}

/** The page a missing resource leads back to. */
export type MissingPage = {
  title: string;
  back: { link: string; label: string };
};

/** A 404 for what a page shows, which knows how to say so (#1095). */
export class MissingPageError extends NotFoundError {
  constructor(readonly page: MissingPage) {
    super(page.title);
  }
}

// 403: the user may see the resource but not do this with it, e.g. delete a
// locked project (ADR 0019)
export class ForbiddenError extends AppError {}

// 409: the write clashes with existing data, e.g. a taken project title
export class ConflictError extends AppError {}

export class InternalError extends AppError {}

export class DataError extends AppError {
  @Expose()
  @Type(() => String)
  override message!: string;

  // Open-ended: strings, `{ code }` for the app's logic, or `{ message }`.
  @Expose()
  @Transform(objectTransformer)
  override details?: object | object[];
}

export class RequestTooLargeError extends AppError {}

export class ClientClosedRequestError extends AppError {}

export class TooManyRequestsError extends AppError {}
