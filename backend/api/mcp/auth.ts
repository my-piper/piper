import { createLogger } from "core-kit/packages/logger";
import { Request, Response } from "express";
import { User } from "models/user";
import { resolveUser } from "packages/users/resolve-user";
import { rpcError, RPC_ERRORS } from "./rpc-error";

const logger = createLogger("mcp");

const BEARER = /^Bearer\s+(\S+)\s*$/i;
const API_TOKEN_HEADER = "api-token";

/**
 * The API token of an MCP request: `Authorization: Bearer <token>`, else the
 * `api-token` header. A `user-token` is not taken.
 */
export function apiTokenOf(req: Request): string | undefined {
  const bearer = BEARER.exec(req.headers.authorization ?? "");
  if (bearer) {
    return bearer[1];
  }
  const header = req.headers[API_TOKEN_HEADER];
  return typeof header === "string" && header ? header : undefined;
}

const NOT_LOGGED = "You aren't logged";
const WRONG_TOKEN = "Wrong API token";

function refuse(
  res: Response,
  message: typeof NOT_LOGGED | typeof WRONG_TOKEN
) {
  res.set("WWW-Authenticate", "Bearer");
  rpcError(res, 401, RPC_ERRORS.unauthorized, message);
}

/**
 * The user behind the request's API token, checked as the REST API checks
 * it; or undefined once it answered 401 with `WWW-Authenticate: Bearer` for
 * a missing or wrong token.
 */
export async function authenticate(
  req: Request,
  res: Response
): Promise<User | undefined> {
  const apiToken = apiTokenOf(req);
  if (!apiToken) {
    refuse(res, NOT_LOGGED);
    return undefined;
  }
  try {
    return await resolveUser({ apiToken });
  } catch (err) {
    // resolveUser wraps every failure of an API token in a WrongTokenError
    logger.warn(err);
    refuse(res, WRONG_TOKEN);
    return undefined;
  }
}
