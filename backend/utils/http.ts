import { NO_CACHE_HEADERS } from "consts/http";
import { ALL_LANGUAGES, DEFAULT_LANGUAGE, Languages } from "utils/locale";
import { createLogger } from "utils/logger";
import sentry from "app/sentry";
import { toPlain } from "utils/transform";
import {
  DataError,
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

const USER_TOKEN_HEADER = "user-token";
const API_TOKEN_HEADER = "api-token";

const LANGUAGE_QUERY_PARAM = "language";
export const LANGUAGE_COOKIE = "language";
const LANGUAGE_HEADER = "language";
const ACCEPT_LANGUAGE_HEADER = "accept-language";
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
function sendText(res: Response, status: number, message: string) {
  res.status(status).type("text/plain").send(message);
}

export const handle =
  (handler: ApiHandler) => async (req: Request, res: Response) => {
    const injector: Injector = {
      ip: (req.headers[IP_ADDRESS_HEADER] as string) || req.ip,
      language: DEFAULT_LANGUAGE,
    };

    logger.debug(`Process ${req.method}: ${req.path}`);

    {
      const language = (() => {
        const param = req.query[LANGUAGE_QUERY_PARAM];
        if (param) {
          return param as string;
        }

        {
          const header = req.headers[LANGUAGE_HEADER] as Languages;
          if (!!header && ALL_LANGUAGES.includes(header)) {
            return header;
          }
        }

        const cookie = req.cookies[LANGUAGE_COOKIE];
        if (!!cookie && ALL_LANGUAGES.includes(cookie)) {
          return cookie;
        }

        {
          const header = req.headers[ACCEPT_LANGUAGE_HEADER]?.split(
            ","
          )[0] as Languages;
          if (!!header && ALL_LANGUAGES.includes(header)) {
            return header;
          }
          return null;
        }
      })();
      if (language) {
        assign(injector, { language });
      }
    }

    try {
      const currentUser = await resolveUser({
        userToken: req.headers[USER_TOKEN_HEADER] as string | undefined,
        apiToken: req.headers[API_TOKEN_HEADER] as string | undefined,
      });
      if (currentUser) {
        assign(injector, { currentUser });
      }
    } catch (err) {
      logger.error(err);
      sendText(
        res,
        401,
        err instanceof WrongTokenError ? err.message : "Wrong token"
      );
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
      if (e instanceof DataError) {
        const { details } = e;
        if (details) {
          res.status(400).send({ message: e.message, ...toPlain(e) });
        } else {
          sendText(res, 400, e.message);
        }
      } else if (e instanceof UnauthorizedError) {
        sendText(res, 401, e.message);
      } else if (e instanceof NotFoundError) {
        sendText(res, 404, e.message);
      } else if (e instanceof ConflictError) {
        sendText(res, 409, e.message);
      } else if (e instanceof TooManyRequestsError) {
        sendText(res, 429, e.message);
      } else if (e instanceof PenTestingError) {
        logger.error("pen testing detected");
        res.status(200).redirect("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
      } else {
        sentry.captureException(e);
        logger.error(e);
        sendText(
          res,
          500,
          "SERVICE_OFFLINE|Our service temporarily unavailable"
        );
      }
    }
  };

export {
  checkAdmin,
  checkEngineer,
  checkLogged,
  checkRoles,
  isAdmin,
  isEngineer,
} from "utils/roles";
export { toModel, toModels } from "utils/models";
