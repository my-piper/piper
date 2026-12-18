import { NO_CACHE_HEADERS, SCP_HEADERS } from "consts/http";
import express, { RequestHandler } from "express";
import { readdirSync } from "node:fs";
import path from "node:path";

const STATIC_FILE_EXT =
  /\.(js|css|png|jpg|jpeg|gif|svg|woff2?|ttf|eot|ico|webp|webm|mp3|mp4|wav|txt|html|json|md)$/;

/**
 * Serves the built frontend's files from `root`. A missing file in one of the
 * build's folders answers 404 instead of falling through to the app's
 * index.html: a lazy chunk of another build (a tab opened before a deploy, or
 * a replica still on the old build) must fail as a missing script, which the
 * app recovers from by reloading, not load HTML as JavaScript (#953). A path
 * outside the build's folders, such as the user editor for the id `ops.js`,
 * is still the app's.
 */
export function frontendAssets(root: string): RequestHandler {
  const serve = express.static(root, { etag: false });
  let folders: Set<string> | undefined;
  return (req, res, next) => {
    if (!STATIC_FILE_EXT.test(req.path)) return next();
    res.set(SCP_HEADERS);
    serve(req, res, (error?: unknown) => {
      if (error) return next(error);
      folders ??= buildFolders(root);
      if (!folders.has(path.posix.dirname(req.path))) return next();
      // never cached: the file may appear once the rollout reaches this replica
      res.set(NO_CACHE_HEADERS);
      res.status(404).type("text/plain").send("Not found");
    });
  };
}

/**
 * The build's folders as URL paths ("/", "/media", "/assets/monaco"), read once: the
 * build doesn't change while the server runs, and a request path never
 * reaches the file system here.
 */
function buildFolders(root: string): Set<string> {
  const folders = new Set<string>();
  const walk = (folder: string) => {
    folders.add(folder);
    let entries;
    try {
      entries = readdirSync(path.join(root, folder), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.posix.join(folder, entry.name));
    }
  };
  walk("/");
  return folders;
}
