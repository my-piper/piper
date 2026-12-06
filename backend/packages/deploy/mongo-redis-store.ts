import mongo from "app/mongo";
import redis from "app/redis";
import { toInstance, toPlain } from "utils/transform";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { User } from "models/user";
import { MongoServerError } from "mongodb";
import { ConflictError } from "types/errors";
import { DeployAddress, deployId, liveDeploy, storedDeploy } from "./address";
import { DeployStore } from "./store";

// the fields a list of Drafts shows: no Pipeline, request or Environment
const DRAFT_ROW = {
  _id: 1,
  prefix: 1,
  slug: 1,
  whatIsChanged: 1,
  draftedBy: 1,
  draftedAt: 1,
  scope: 1,
  "project._id": 1,
  "project.title": 1,
} as const;

/**
 * Throws ConflictError when another Project holds the address in `held`: its
 * Deploy or Draft there, or one at another address with the same `_id`.
 */
async function checkClaim(
  held: typeof mongo.deploys,
  address: DeployAddress,
  project: string
) {
  const other = await held.findOne(
    { _id: deployId(address), "project._id": { $ne: project } },
    { projection: { prefix: 1, slug: 1 } }
  );
  if (!other) {
    return;
  }
  const { prefix, slug } = other as { prefix?: string | null; slug?: string };
  throw new ConflictError(
    (prefix ?? null) === (address.prefix || null) && slug === address.slug
      ? "This Deploy address is used by another Project"
      : "This Deploy address is taken"
  );
}

/**
 * Upserts a Deploy or a Draft at exactly its address and Project. Matched by
 * its own prefix and slug too: the joined `_id` of another address (prefix
 * "a", slug "b_c" and slug "a_b_c") is taken, not replaced; and by its
 * Project: another Project's copy at the address is kept, the upsert then
 * fails on the `_id` index, so two writes can't race past it.
 */
async function upsertAt(
  collection: typeof mongo.deploys,
  address: DeployAddress,
  project: string,
  plain: object
) {
  try {
    await collection.updateOne(
      { ...storedDeploy(address), "project._id": project },
      { $set: plain as { _id: string } },
      { upsert: true }
    );
  } catch (e) {
    if (!(e instanceof MongoServerError && e.code === 11000)) {
      throw e;
    }
    const held = await collection.findOne(storedDeploy(address), {
      projection: { _id: 1 },
    });
    throw new ConflictError(
      held
        ? "This Deploy address is used by another Project"
        : "This Deploy address is taken"
    );
  }
}

/** Deploys stored in Mongo and live in Redis. */
export const deployStore: DeployStore = {
  async saveStored(address, project, plain) {
    // a Draft claims its address as a Deploy does (#751)
    await checkClaim(mongo.deployDrafts, address, project);
    await upsertAt(mongo.deploys, address, project, plain);
  },

  async saveDraft(address, project, plain) {
    await checkClaim(mongo.deploys, address, project);
    await upsertAt(mongo.deployDrafts, address, project, plain);
  },

  async getDraft(address) {
    const found = await mongo.deployDrafts.findOne(storedDeploy(address));
    return found ? toInstance(found, DeployDraft) : null;
  },

  async removeDraft(address, draftedAt) {
    const { deletedCount } = await mongo.deployDrafts.deleteOne({
      ...storedDeploy(address),
      ...(draftedAt && { draftedAt: new Date(draftedAt) }),
    });
    return deletedCount > 0;
  },

  async removeProjectDrafts(project) {
    await mongo.deployDrafts.deleteMany({ "project._id": project });
  },

  async listDrafts(project) {
    const documents = await mongo.deployDrafts
      .find(project ? { "project._id": project } : {}, {
        projection: DRAFT_ROW,
      })
      .sort({ draftedAt: -1 })
      .toArray();
    return documents.map((document) => toInstance(document, DeployDraft));
  },

  async removeStored(address) {
    const { deletedCount } = await mongo.deploys.deleteOne(
      storedDeploy(address)
    );
    return deletedCount > 0;
  },

  async ownerless() {
    const documents = await mongo.deploys
      .find(
        { "project.createdBy._id": { $exists: false } },
        { projection: { _id: 1, prefix: 1, slug: 1, project: 1 } }
      )
      .toArray();
    return documents.map((document) => toInstance(document, Deploy));
  },

  async owned() {
    const documents = await mongo.deploys
      .find(
        { "project.createdBy._id": { $exists: true } },
        { projection: { _id: 1, prefix: 1, slug: 1, project: 1 } }
      )
      .toArray();
    return documents.map((document) => toInstance(document, Deploy));
  },

  async setStoredOwner(address, owner) {
    await mongo.deploys.updateOne(storedDeploy(address), {
      $set: { "project.createdBy": toPlain(new User({ _id: owner })) },
    });
  },

  async getLive(address) {
    return (await redis.get(liveDeploy(address))) ?? null;
  },

  async setLive(address, json) {
    await redis.set(liveDeploy(address), json);
  },

  async removeLive(address) {
    return (await redis.del(liveDeploy(address))) > 0;
  },

  async markProject(project, { prefix, slug }: DeployAddress) {
    await mongo.projects.updateOne(
      { _id: project },
      { $set: { deploy: toPlain(new Deploy({ prefix, slug })) } }
    );
  },

  async projectOwner(project) {
    const stored = await mongo.projects.findOne<{
      createdBy?: { _id?: string };
    }>({ _id: project }, { projection: { createdBy: 1 } });
    return stored?.createdBy?._id ?? null;
  },
};
