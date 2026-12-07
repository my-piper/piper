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

// the fields only some Deploys have: a write without them must drop them, so
// a direct deploy over a published Draft keeps no stale attribution
const ATTRIBUTION = ["deployedBy", "draftedBy", "draftedAt"] as const;

/**
 * Throws ConflictError unless `held` (the other collection) is free for the
 * Project at the address: another Project's Deploy or Draft there is taken,
 * and so is anything at another address with the same `_id`, the Project's
 * own included.
 */
async function checkClaim(
  held: typeof mongo.deploys,
  address: DeployAddress,
  project: string
) {
  const other = await held.findOne(
    { _id: deployId(address) },
    { projection: { prefix: 1, slug: 1, "project._id": 1 } }
  );
  if (!other) {
    return;
  }
  const found = other as {
    prefix?: string | null;
    slug?: string;
    project?: { _id?: string };
  };
  const here =
    (found.prefix ?? null) === (address.prefix || null) &&
    found.slug === address.slug;
  if (here && found.project?._id === project) {
    return;
  }
  throw new ConflictError(
    here
      ? "This Deploy address is used by another Project"
      : "This Deploy address is taken"
  );
}

/**
 * Upserts a Deploy or a Draft at exactly its address and Project. Matched by
 * its own prefix and slug too: the joined `_id` of another address (prefix
 * "a", slug "b_c" and slug "a_b_c") is taken, not replaced; and by its
 * Project: another Project's copy at the address is kept, the upsert then
 * fails on the `_id` index, so two writes can't race past it. A Draft is
 * replaced whole; a Deploy keeps fields it doesn't write but drops stale
 * attribution.
 */
async function upsertAt(
  collection: typeof mongo.deploys,
  address: DeployAddress,
  project: string,
  plain: object,
  replace: boolean
) {
  const filter = { ...storedDeploy(address), "project._id": project };
  try {
    if (replace) {
      await collection.replaceOne(filter, plain as { _id: string }, {
        upsert: true,
      });
    } else {
      const absent = ATTRIBUTION.filter((field) => !(field in plain));
      await collection.updateOne(
        filter,
        {
          $set: plain as { _id: string },
          ...(absent.length && {
            $unset: Object.fromEntries(absent.map((field) => [field, ""])),
          }),
        },
        { upsert: true }
      );
    }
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
    await upsertAt(mongo.deploys, address, project, plain, false);
  },

  async saveDraft(address, project, plain) {
    await checkClaim(mongo.deploys, address, project);
    await upsertAt(mongo.deployDrafts, address, project, plain, true);
  },

  async holder(address) {
    const options = { projection: { "project._id": 1 } };
    const found =
      (await mongo.deploys.findOne(storedDeploy(address), options)) ??
      (await mongo.deployDrafts.findOne(storedDeploy(address), options));
    if (!found) {
      return undefined;
    }
    return (found as { project?: { _id?: string } }).project?._id ?? null;
  },

  async getDraft(address) {
    const found = await mongo.deployDrafts.findOne(storedDeploy(address));
    return found ? toInstance(found, DeployDraft) : null;
  },

  async removeDraft(address, project, draftedAt) {
    const { deletedCount } = await mongo.deployDrafts.deleteOne({
      ...storedDeploy(address),
      "project._id": project,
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
