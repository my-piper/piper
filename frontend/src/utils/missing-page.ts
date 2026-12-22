import { catchError, MonoTypeOperatorFunction, throwError } from "rxjs";
import {
  MissingPage,
  MissingPageError,
  NotFoundError,
} from "src/models/errors";

/** Names the missing page in a resolver's 404; other errors pass as they are. */
export function orMissing<T>(page: MissingPage): MonoTypeOperatorFunction<T> {
  return catchError((err: unknown) =>
    throwError(() =>
      err instanceof NotFoundError ? new MissingPageError(page) : err,
    ),
  );
}
