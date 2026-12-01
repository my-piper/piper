import mongo from "app/mongo";
import { toInstance } from "core-kit/packages/transform";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { ownDeploys } from "packages/access/deploys";
import { canFinish } from "packages/launches/finished";

/**
 * The Deploys a user can pick for a Node, newest first: those under their own
 * prefix, and for admins also the unprefixed ones. A Deploy without a
 * pipeline output fed by a Flow is left out, as its Child Launch would never
 * finish. Only the fields a Deploy Node shows are loaded, and the `fields`
 * (dotted paths) a caller adds.
 */
export async function listPickableDeploys(
  user: User,
  fields: string[] = []
): Promise<Deploy[]> {
  const documents = await mongo.deploys
    .find(ownDeploys(user), {
      projection: {
        prefix: 1,
        slug: 1,
        deployedAt: 1,
        "project.title": 1,
        "pipeline.outputs": 1,
        ...Object.fromEntries(fields.map((field) => [field, 1])),
      },
    })
    .sort({ deployedAt: -1 })
    .toArray();

  return documents
    .map((document) => toInstance(document, Deploy))
    .filter(({ pipeline }) => pipeline && canFinish({ pipeline }));
}
