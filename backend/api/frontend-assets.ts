import { NO_CACHE_HEADERS, SCP_HEADERS } from "consts/http";
import express, { RequestHandler } from "express";

const STATIC_FILE_EXT =
  /\.(js|css|png|jpg|jpeg|gif|svg|woff2?|ttf|eot|ico|webp|webm|mp3|mp4|wav|txt|html|json|md)$/;

/**
 * Serves the built frontend's files from `root`. A file that is not there
 * answers 404 instead of falling through to the app's index.html: a lazy chunk
 * of another build (a tab opened before a deploy, or a replica still on the
 * old build) must fail as a missing script, which the app recovers from by
 * reloading, not load HTML as JavaScript (#953).
 */
export function frontendAssets(root: string): RequestHandler {
  const serve = express.static(root, { etag: false });
  return (req, res, next) => {
    if (!STATIC_FILE_EXT.test(req.path)) return next();
    res.set(SCP_HEADERS);
    serve(req, res, () => {
      // never cached: the file may appear once the rollout reaches this replica
      res.set(NO_CACHE_HEADERS);
      res.status(404).type("text/plain").send("Not found");
    });
  };
}
