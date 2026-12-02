import mongo from "app/mongo";
import { User } from "models/user";
import { ApiToken } from "models/api-token";
import { activeOf, toApiToken } from "./tokens";

/** The current user's API Tokens that have not expired, newest first. */
export async function listApiTokens(currentUser: User): Promise<ApiToken[]> {
  const documents = await mongo.apiTokens
    .find(activeOf(currentUser._id, new Date()), { projection: { hash: 0 } })
    .sort({ createdAt: -1 })
    .toArray();
  return documents.map((document) => toApiToken(document));
}
