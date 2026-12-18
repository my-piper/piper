import { NO_CACHE_HEADERS, SCP_HEADERS } from "consts/http";
import { RequestHandler } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The first path segments that belong to other services or to this server's
 * own endpoints, never to the app: behind the proxy they reach the API, the
 * OAuth, sockets and MCP servers, the image proxy and the public storage, and
 * the probes. A miss there answers a plain 404, not the app's page.
 */
export const RESERVED_SEGMENTS = [
  "api",
  "oauth",
  "socket.io",
  "mcp",
  "storage",
  "xyz",
  "nocodb",
  "livez",
  "readyz",
  "health",
  "metrics",
];

const RESERVED = new Set(RESERVED_SEGMENTS);

/**
 * Answers every other GET with the app's index.html from `root`, its
 * `PRERENDER = {};` replaced by the runtime config `prerender()` returns
 * (ADR 0028). The app is served at "/", so any path is one of its routes,
 * including the stored `launch.url` values (`/launches/<id>`). Mount after
 * the API routes and the static files.
 */
export function frontendApp(
  root: string,
  prerender: () => Promise<object>
): RequestHandler {
  const index = path.join(root, "index.html");
  // read once: the build doesn't change while the server runs
  let page: Promise<string> | undefined;
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const segment = req.path.split("/")[1]?.toLowerCase() ?? "";
    if (RESERVED.has(segment)) {
      res.set(NO_CACHE_HEADERS);
      res.status(404).type("text/plain").send("Not found");
      return;
    }
    page ??= readFile(index, "utf-8").catch((error) => {
      page = undefined; // a later request tries again
      throw error;
    });
    Promise.all([page, prerender()])
      .then(([html, config]) => {
        res.set(NO_CACHE_HEADERS);
        res.set(SCP_HEADERS);
        res.type("html").send(
          html.replace(
            "PRERENDER = {};",
            // "<" escaped, so a value cannot close the <script>
            () =>
              `PRERENDER = ${JSON.stringify(config).replace(/</g, "\\u003c")}`
          )
        );
      })
      .catch(next);
  };
}
