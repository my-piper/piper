import { createLogger } from "core-kit/packages/logger";
import { Request, Response } from "express";
import { User } from "models/user";
import { resolveUser, WrongTokenError } from "packages/users/resolve-user";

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

function refuse(res: Response, message: string) {
  res
    .status(401)
    .set("WWW-Authenticate", "Bearer")
    .type("text/plain")
    .send(message);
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
    refuse(res, "You aren't logged");
    return undefined;
  }
  try {
    return await resolveUser({ apiToken });
  } catch (err) {
    logger.warn(err);
    refuse(res, err instanceof WrongTokenError ? err.message : "Wrong token");
    return undefined;
  }
}
