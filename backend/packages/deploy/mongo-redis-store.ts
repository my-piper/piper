import mongo from "app/mongo";
import redis from "app/redis";
import { toInstance, toPlain } from "utils/transform";
import { Deploy } from "models/deploy";
import { User } from "models/user";
import { MongoServerError } from "mongodb";
import { ConflictError } from "types/errors";
import { DeployAddress, liveDeploy, storedDeploy } from "./address";
import { DeployStore } from "./store";

/** Deploys stored in Mongo and live in Redis. */
export const deployStore: DeployStore = {
  async saveStored(address, project, plain) {
    // matched by its own prefix and slug too: the joined `_id` of another
    // address (prefix "a", slug "b_c" and slug "a_b_c") is taken, not replaced;
    // and by its Project: another Project's Deploy at the address is kept, the
    // upsert then fails on the `_id` index, so two deploys can't race past it
    try {
      await mongo.deploys.updateOne(
        { ...storedDeploy(address), "project._id": project },
        { $set: plain as { _id: string } },
        { upsert: true }
      );
    } catch (e) {
      if (!(e instanceof MongoServerError && e.code === 11000)) {
        throw e;
      }
      const held = await mongo.deploys.findOne(storedDeploy(address), {
        projection: { _id: 1 },
      });
      throw new ConflictError(
        held
          ? "This Deploy address is used by another Project"
          : "This Deploy address is taken"
      );
    }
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
