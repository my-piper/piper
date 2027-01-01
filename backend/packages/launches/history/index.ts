import { mongoHistory } from "./mongo-store";
import { LaunchHistory } from "./store";

export * from "./store";

/** The Launch history, kept in Mongo. Unit tests swap the store. */
export const launchHistory: LaunchHistory = mongoHistory;
