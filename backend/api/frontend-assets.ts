import { NO_CACHE_HEADERS, SCP_HEADERS } from "consts/http";
import express, { RequestHandler } from "express";
import { statSync } from "node:fs";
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
  return (req, res, next) => {
    if (!STATIC_FILE_EXT.test(req.path)) return next();
    res.set(SCP_HEADERS);
    serve(req, res, (error?: unknown) => {
      if (error) return next(error);
      if (!isBuildFolder(root, path.posix.dirname(req.path))) return next();
      // never cached: the file may appear once the rollout reaches this replica
      res.set(NO_CACHE_HEADERS);
      res.status(404).type("text/plain").send("Not found");
    });
  };
}

function isBuildFolder(root: string, folder: string): boolean {
  const base = path.resolve(root);
  let decoded: string;
  try {
    decoded = decodeURIComponent(folder);
  } catch {
    return false;
  }
  const target = path.resolve(base, `.${decoded}`);
  if (target !== base && !target.startsWith(base + path.sep)) return false;
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}
