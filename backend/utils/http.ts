import { NO_CACHE_HEADERS } from "consts/http";
import { createLogger } from "utils/logger";
import sentry from "app/sentry";
import { toPlain } from "utils/transform";
import {
  DataError,
  ForbiddenError,
  NotFoundError,
  PenTestingError,
  TooManyRequestsError,
  UnauthorizedError,
} from "types/errors";
import { Request, Response } from "express";
import assign from "lodash/assign";
import { resolveUser, WrongTokenError } from "packages/users/resolve-user";
import { ConflictError } from "types/errors";
import { Injector } from "types/injector";
import { User } from "models/user";
import { checkLogged } from "utils/roles";

const USER_TOKEN_HEADER = "user-token";
const API_TOKEN_HEADER = "api-token";

export const IP_ADDRESS_HEADER = "cf-connecting-ip";

const logger = createLogger("process-node");

export type ApiHandler = (
  injector: Injector
) => (
  req: Request,
  res?: Response
) => void | Promise<void | string | number | object>;

// Error messages go out as plain text: a string body would default to
// text/html, and a message must never be rendered as markup.
const TEXT_CONTENT_TYPE = "text/plain; charset=utf-8";

const OFFLINE_MESSAGE = "SERVICE_OFFLINE|Our service temporarily unavailable";

/**
 * Status and body for an error thrown by a handler. An unexpected one is
 * reported to Sentry with the id of the signed-in user, and nothing else of
 * them.
 */
function errorResponse(
  e: unknown,
  currentUser?: User
): { status: number; body: string | object } {
  if (e instanceof DataError) {
    const { details } = e;
    return {
      status: 400,
      body: details ? { message: e.message, ...toPlain(e) } : e.message,
    };
  } else if (e instanceof UnauthorizedError) {
    return { status: 401, body: e.message };
  } else if (e instanceof ForbiddenError) {
    return { status: 403, body: e.message };
  } else if (e instanceof NotFoundError) {
    return { status: 404, body: e.message };
  } else if (e instanceof ConflictError) {
    return { status: 409, body: e.message };
  } else if (e instanceof TooManyRequestsError) {
    return { status: 429, body: e.message };
  }
  if (currentUser) {
    sentry.captureException(e, { user: { id: currentUser._id } });
  } else {
    sentry.captureException(e);
  }
  logger.error(e);
  return { status: 500, body: OFFLINE_MESSAGE };
}

export const handle =
  (handler: ApiHandler) => async (req: Request, res: Response) => {
    const injector: Injector = {
      ip: (req.headers[IP_ADDRESS_HEADER] as string) || req.ip,
    };

    logger.debug(`Process ${req.method}: ${req.path}`);

    try {
      const apiToken = req.headers[API_TOKEN_HEADER] as string | undefined;
      const currentUser = await resolveUser({
        userToken: req.headers[USER_TOKEN_HEADER] as string | undefined,
        apiToken,
      });
      if (currentUser) {
        assign(injector, {
          currentUser,
          credential: apiToken ? "apiToken" : "userToken",
        });
      }
    } catch (err) {
      logger.error(err);
      res.set("Content-Type", TEXT_CONTENT_TYPE);
      res
        .status(401)
        .send(err instanceof WrongTokenError ? err.message : "Wrong token");
      return;
    }

    try {
      const answer = await handler(injector)(req, res);
      if (answer === null) {
        logger.debug("no answer");
        res.status(204).send();
      } else if (answer !== undefined) {
        logger.debug("send answer");
        res.set(NO_CACHE_HEADERS);
        if (answer) {
          res.status(200).send(answer);
        } else {
          res.status(204).send();
        }
      }
    } catch (e) {
      logger.error(e);
      if (e instanceof PenTestingError) {
        logger.error("pen testing detected");
        res.status(200).redirect("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        return;
      }
      const { status, body } = errorResponse(e, injector.currentUser);
      if (typeof body === "string") {
        res.set("Content-Type", TEXT_CONTENT_TYPE);
      }
      res.status(status).send(body);
    }
  };

/**
 * Requires a signed-in user's own session (`user-token`). Managing API
 * Tokens needs it, so a leaked token cannot mint a replacement for itself.
 */
export function checkSession({
  currentUser,
  credential,
}: Pick<Injector, "currentUser" | "credential">): User {
  checkLogged(currentUser);
  if (credential !== "userToken") {
    throw new DataError("API tokens can't manage API tokens; sign in instead");
  }
  return currentUser;
}

export {
  checkAdmin,
  checkEditor,
  checkLogged,
  checkRoles,
  isAdmin,
  isEditor,
} from "utils/roles";
export { toModel, toModels } from "utils/models";
