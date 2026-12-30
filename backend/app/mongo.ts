import { createLogger } from "utils/logger";
import { minutesToMilliseconds } from "date-fns";
import { MongoClient } from "mongodb";
import { MONGO_DB, MONGO_URL } from "../consts/core";
import type { ApiTokenDocument } from "models/api-token";
import { closeOnShutdown } from "utils/shutdown";

const logger = createLogger("mongo");

// Mongo's connection limit is shared by every process, and a rolling update
// runs old and new tasks side by side: the driver's defaults (100 connections
// each, idle ones kept for good) ran production out of them (#1070). An
// operation over the cap waits for a free connection.
const MAX_POOL_SIZE = 20;
const MAX_IDLE_TIME = minutesToMilliseconds(5);

export const mongo = new MongoClient(MONGO_URL, {
  maxPoolSize: MAX_POOL_SIZE,
  maxIdleTimeMS: MAX_IDLE_TIME,
});
const db = mongo.db(MONGO_DB);

/**
 * Connects the client. A long-running process awaits it before it serves:
 * when the first connect fails, the driver closes the client for good, and a
 * process that kept running would fail every Mongo call (#1028). Without it
 * the driver connects on the first operation, which is all the CLI needs.
 */
export function connectMongo(): Promise<unknown> {
  logger.debug("Connect to mongo");
  return mongo.connect();
}

// close() skips the server round-trip when no server is selectable, so it
// doesn't wait while Mongo is down
closeOnShutdown("mongo", () => mongo.close());

export default {
  users: db.collection<object & { _id: string }>("users"),
  launches: db.collection<object & { _id: string }>("launches"),
  launchArtefacts: db.collection<object & { _id: string }>("launchArtefacts"),
  // a finished Launch's Nodes, archived from the live state (ADR 0025)
  launchNodes: db.collection<object & { _id: string }>("launchNodes"),
  // the pipelines of archived Launches, one per content hash (ADR 0027)
  pipelineSnapshots: db.collection<object & { _id: string }>(
    "pipelineSnapshots"
  ),
  projects: db.collection<object & { _id: string }>("projects"),
  deploys: db.collection<object & { _id: string }>("deploys"),
  deployDrafts: db.collection<object & { _id: string }>("deployDrafts"),
  deployAddresses: db.collection<object & { _id: string }>("deployAddresses"),
  // _id is a scope id, `project` the Project holding it (ADR 0033)
  scopeClaims: db.collection<{
    _id: string;
    project: string;
    claimedAt: Date;
  }>("scopeClaims"),
  projectComments: db.collection<object & { _id: string }>("projectComments"),
  // the Test Cases of Projects (ADR 0040)
  testCases: db.collection<object & { _id: string }>("testCases"),
  // the Test Runs of Projects, each with its results (ADR 0040)
  testRuns: db.collection<object & { _id: string }>("testRuns"),
  buckets: db.collection<object & { _id: string }>("buckets"),
  assets: db.collection<object & { _id: string }>("assets"),
  nodes: db.collection<object & { _id: string }>("nodes"),
  nodePackages: db.collection<object & { _id: string }>("nodePackages"),
  teams: db.collection<object & { _id: string }>("teams"),
  settings: db.collection<object & { _id: string }>("settings"),
  apiTokens: db.collection<ApiTokenDocument>("apiTokens"),
  // _id is the tag's raw stored text
  tagColors: db.collection<{ _id: string; color: string }>("tagColors"),
};
