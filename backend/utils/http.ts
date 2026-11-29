import { NO_CACHE_HEADERS } from "consts/http";
import {
  ALL_LANGUAGES,
  DEFAULT_LANGUAGE,
  Languages,
} from "core-kit/packages/locale";
import { createLogger } from "core-kit/packages/logger";
import sentry from "core-kit/packages/sentry";
import { toPlain } from "core-kit/packages/transform";
import {
  DataError,
  NotFoundError,
  PenTestingError,
  TooManyRequestsError,
  UnauthorizedError,
} from "core-kit/types/errors";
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
      if (e instanceof DataError) {
        const { details } = e;
        res
          .status(400)
          .send(details ? { message: e.message, ...toPlain(e) } : e.message);
      } else if (e instanceof UnauthorizedError) {
        res.status(401).send(e.message);
      } else if (e instanceof NotFoundError) {
        res.status(404).send(e.message);
      } else if (e instanceof ConflictError) {
        res.status(409).send(e.message);
      } else if (e instanceof TooManyRequestsError) {
        res.status(429).send(e.message);
      } else if (e instanceof PenTestingError) {
        logger.error("pen testing detected");
        res.status(200).redirect("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
      } else {
        sentry.captureException(e);
        logger.error(e);
        res
          .status(500)
          .send("SERVICE_OFFLINE|Our service temporarily unavailable");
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
