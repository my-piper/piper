import mongo from "app/mongo";
import redis from "app/redis";
import { toInstance, toPlain } from "utils/transform";
import { Deploy } from "models/deploy";
import { DeployAddressRecord } from "models/deploy-address";
import { DeployDraft } from "models/deploy-draft";
import { User } from "models/user";
import { MongoServerError, ObjectId } from "mongodb";
import { ConflictError } from "types/errors";
import { DeployAddress, deployId, liveDeploy, storedDeploy } from "./address";
import { DeployOwnership, DeployStore } from "./store";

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

// the fields a list of versions shows: no Pipeline, request or Environment
const VERSION_ROW = {
  _id: 1,
  prefix: 1,
  slug: 1,
  version: 1,
  deployedAt: 1,
  deployedBy: 1,
  draftedBy: 1,
  draftedAt: 1,
  whatIsChanged: 1,
} as const;

// newest deployed first; versions deployed at once in `_id` order
const NEWEST = { deployedAt: -1, _id: -1 } as const;

// newest drafted first; Drafts drafted at once in `_id` order
const NEWEST_DRAFT = { draftedAt: -1, _id: -1 } as const;

/**
 * The Mongo filter of the Drafts listed after `anchor`. The bound on
 * `draftedAt` keeps it one scan of `drafted_desc` (migration 000039) from the
 * anchor on.
 */
function draftsAfter({ _id, draftedAt }: { _id: string; draftedAt: Date }) {
  return {
    draftedAt: { $lte: draftedAt },
    $or: [{ draftedAt: { $lt: draftedAt } }, { _id: { $lt: _id } }],
  };
}

const TAKEN = "This Deploy address is used by another Project";

const SCOPE_TAKEN = "This scope ID is used by another Project";

/** The Mongo filter for the versions at exactly one address. */
function versionsAt({ prefix, slug }: DeployAddress) {
  return { prefix: prefix || null, slug };
}

/** The Mongo filter for an address that isn't being removed. */
function held(address: DeployAddress) {
  return { ...storedDeploy(address), removing: { $ne: true } };
}

function isDuplicateKey(e: unknown) {
  return e instanceof MongoServerError && e.code === 11000;
}

// the Mongo filter of the addresses a user can pick
function ownedAddresses(ownership: DeployOwnership) {
  if (ownership === "all") {
    return {};
  }
  return {
    $or: [
      { project: { $in: ownership.projects } },
      { prefix: ownership.prefix },
    ],
  };
}

/** Deploys stored in Mongo and live in Redis. */
export const deployStore: DeployStore = {
  async addVersion(address, project, plain) {
    // a Draft claims its address as a Deploy does (#751)
    const draft = await mongo.deployDrafts.findOne(storedDeploy(address), {
      projection: { "project._id": 1 },
    });
    if (
      draft &&
      (draft as { project?: { _id?: string } }).project?._id !== project
    ) {
      throw new ConflictError(TAKEN);
    }

    // matched by its Project too: another Project's address, or one being
    // removed, is kept, the upsert then fails on the `_id` index, so two
    // deploys can't race past it
    const _id = new ObjectId().toHexString();
    let claimed: object | null;
    try {
      claimed = await mongo.deployAddresses.findOneAndUpdate(
        { ...held(address), project },
        {
          $inc: { lastVersion: 1 },
          $push: { versions: _id },
          $setOnInsert: { ...versionsAt(address), current: null },
        },
        { upsert: true, returnDocument: "after" }
      );
    } catch (e) {
      if (!isDuplicateKey(e)) {
        throw e;
      }
      throw new ConflictError(TAKEN);
    }

    const { lastVersion: version, versions } = claimed as {
      lastVersion: number;
      versions: string[];
    };
    const stored = {
      ...plain,
      _id,
      ...versionsAt(address),
      version,
    } as { _id: string };
    try {
      await mongo.deploys.insertOne(stored);
    } catch (e) {
      if (!isDuplicateKey(e)) {
        throw e;
      }
      // a version left behind by an address removed halfway holds the
      // number: no address keeps it, so it goes
      await mongo.deploys.deleteMany({
        ...versionsAt(address),
        version,
        _id: { $nin: versions },
      });
      await mongo.deploys.insertOne(stored);
    }
    // an address removed meanwhile keeps no version of its own
    if (
      !(await mongo.deployAddresses.findOne({
        ...held(address),
        versions: _id,
      }))
    ) {
      await mongo.deploys.deleteOne({ _id });
      throw new ConflictError(TAKEN);
    }
    return { _id, version };
  },

  async setCurrent(address, project, current, { since, by }) {
    // only a version the Project's address still keeps
    const { matchedCount } = await mongo.deployAddresses.updateOne(
      { ...held(address), project, versions: current },
      {
        $set: {
          current,
          currentSince: since,
          ...(by && { currentBy: toPlain(new User({ _id: by })) }),
        },
        ...(!by && { $unset: { currentBy: "" } }),
      }
    );
    return matchedCount > 0;
  },

  async getAddress(address) {
    const found = await mongo.deployAddresses.findOne(storedDeploy(address));
    return found ? toInstance(found, DeployAddressRecord) : null;
  },

  async getVersion(_id) {
    const found = await mongo.deploys.findOne({ _id });
    return found ? toInstance(found, Deploy) : null;
  },

  async listVersions({ project, address, after, limit }) {
    const anchor = after
      ? await mongo.deploys.findOne<{ _id: string; deployedAt: Date }>(
          { _id: after, "project._id": project },
          { projection: { deployedAt: 1 } }
        )
      : null;
    // a cursor that names no version lists nothing, never the first page
    if (after && !anchor) {
      return [];
    }
    const documents = await mongo.deploys
      .find(
        {
          "project._id": project,
          ...(address && versionsAt(address)),
          ...(anchor && {
            $or: [
              { deployedAt: { $lt: anchor.deployedAt } },
              { deployedAt: anchor.deployedAt, _id: { $lt: anchor._id } },
            ],
          }),
        },
        { projection: VERSION_ROW }
      )
      .sort(NEWEST)
      .limit(limit)
      .toArray();

    const addressOf = (document: object) => deployId(document as DeployAddress);
    const ids = [...new Set(documents.map(addressOf))];
    const addresses = new Map(
      (await mongo.deployAddresses.find({ _id: { $in: ids } }).toArray()).map(
        (found) => [found._id, toInstance(found, DeployAddressRecord)]
      )
    );
    return documents.map((document) => {
      const deploy = toInstance(document, Deploy);
      const at = addresses.get(addressOf(document));
      deploy.current = at?.current === deploy._id;
      if (deploy.current) {
        deploy.currentSince = at.currentSince;
        deploy.currentBy = at.currentBy;
      }
      return deploy;
    });
  },

  async listCurrent(ownership, fields) {
    const addresses = await mongo.deployAddresses
      .find(ownedAddresses(ownership), { projection: { current: 1 } })
      .toArray();
    const documents = await mongo.deploys
      .find(
        {
          _id: {
            $in: addresses
              .map((found) => (found as { current?: string }).current)
              .filter((current): current is string => !!current),
          },
        },
        {
          projection: {
            prefix: 1,
            slug: 1,
            deployedAt: 1,
            "project.title": 1,
            ...Object.fromEntries(fields.map((field) => [field, 1])),
          },
        }
      )
      .sort(NEWEST)
      .toArray();
    return documents.map((document) => toInstance(document, Deploy));
  },

  async removeVersion(address, _id) {
    // one guarded update: a version made current meanwhile is kept, and one
    // let go here can no longer be made current
    const { modifiedCount } = await mongo.deployAddresses.updateOne(
      { ...held(address), versions: _id, current: { $ne: _id } },
      { $pull: { versions: _id } }
    );
    if (modifiedCount === 0) {
      return false;
    }
    await mongo.deploys.deleteOne({ _id });
    return true;
  },

  async removeAddress(address) {
    // marked first: nothing adds a version or makes one current from then
    // on, so no version outlives the address; a retry after a failure goes on
    const { matchedCount } = await mongo.deployAddresses.updateOne(
      storedDeploy(address),
      { $set: { removing: true } }
    );
    if (matchedCount === 0) {
      return false;
    }
    await mongo.deploys.deleteMany(versionsAt(address));
    await mongo.deployAddresses.deleteOne(storedDeploy(address));
    return true;
  },

  async saveDraft(address, project, plain) {
    const at = await mongo.deployAddresses.findOne(storedDeploy(address), {
      projection: { project: 1 },
    });
    if (at && (at as { project?: string | null }).project !== project) {
      throw new ConflictError(TAKEN);
    }
    // matched by its Project too: another Project's Draft is kept, the
    // replace then fails on the `_id` index
    try {
      await mongo.deployDrafts.replaceOne(
        { ...storedDeploy(address), "project._id": project },
        plain as { _id: string },
        { upsert: true }
      );
    } catch (e) {
      if (!isDuplicateKey(e)) {
        throw e;
      }
      throw new ConflictError(TAKEN);
    }
  },

  async holder(address) {
    const at = await mongo.deployAddresses.findOne(storedDeploy(address), {
      projection: { project: 1 },
    });
    if (at) {
      return (at as { project?: string | null }).project ?? null;
    }
    const draft = await mongo.deployDrafts.findOne(storedDeploy(address), {
      projection: { "project._id": 1 },
    });
    if (!draft) {
      return undefined;
    }
    return (draft as { project?: { _id?: string } }).project?._id ?? null;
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

  async listDrafts(query) {
    const project = "project" in query ? query.project : undefined;
    const { after, limit } = "project" in query ? {} : query;
    const anchor = after
      ? await mongo.deployDrafts.findOne<{ _id: string; draftedAt: Date }>(
          { _id: after },
          { projection: { draftedAt: 1 } }
        )
      : null;
    // a cursor that names no Draft lists nothing, never the first page
    if (after && !anchor) {
      return [];
    }
    const found = mongo.deployDrafts
      .find(
        {
          ...(project && { "project._id": project }),
          ...(anchor && draftsAfter(anchor)),
        },
        { projection: DRAFT_ROW }
      )
      .sort(NEWEST_DRAFT);
    const documents = await (limit ? found.limit(limit) : found).toArray();
    return documents.map((document) => toInstance(document, DeployDraft));
  },

  async ownerless() {
    const documents = await mongo.deploys
      .find(
        { "project.createdBy._id": { $exists: false } },
        { projection: { _id: 1, prefix: 1, slug: 1, version: 1, project: 1 } }
      )
      .toArray();
    return documents.map((document) => toInstance(document, Deploy));
  },

  async owned() {
    const addresses = await mongo.deployAddresses
      .find({ current: { $type: "string" } }, { projection: { current: 1 } })
      .toArray();
    const documents = await mongo.deploys
      .find(
        {
          _id: {
            $in: addresses.map(
              (found) => (found as { current?: string }).current
            ),
          },
          "project.createdBy._id": { $exists: true },
        },
        { projection: { _id: 1, prefix: 1, slug: 1, version: 1, project: 1 } }
      )
      .toArray();
    return documents.map((document) => toInstance(document, Deploy));
  },

  async setStoredOwner(_id, owner) {
    await mongo.deploys.updateOne(
      { _id },
      { $set: { "project.createdBy": toPlain(new User({ _id: owner })) } }
    );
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

  async keepDeploys(project) {
    const stored = await mongo.projects.findOne<{ keepDeploys?: number }>(
      { _id: project },
      { projection: { keepDeploys: 1 } }
    );
    return stored?.keepDeploys ?? null;
  },

  async projectAddresses(project) {
    const addresses = await mongo.deployAddresses
      .find({ project }, { projection: { prefix: 1, slug: 1 } })
      .toArray();
    return addresses.map((found) => {
      const { prefix, slug } = found as unknown as DeployAddress;
      return { prefix: prefix || null, slug };
    });
  },

  async keptVersions(address) {
    const at = await mongo.deployAddresses.findOne<{ versions?: string[] }>(
      storedDeploy(address),
      { projection: { versions: 1 } }
    );
    const documents = await mongo.deploys
      .find(
        { _id: { $in: at?.versions ?? [] } },
        { projection: { _id: 1, deployedAt: 1 } }
      )
      .sort(NEWEST)
      .toArray();
    return documents.map((document) => toInstance(document, Deploy));
  },

  async claimScope(scope, project) {
    const claimedAt = new Date();
    // matched by its Project too: another Project's claim is kept, the upsert
    // then fails on the `_id` index, so two first claims can't both win
    try {
      await mongo.scopeClaims.updateOne(
        { _id: scope, project },
        { $set: { claimedAt } },
        { upsert: true }
      );
    } catch (e) {
      if (!isDuplicateKey(e)) {
        throw e;
      }
      throw new ConflictError(SCOPE_TAKEN);
    }
    return claimedAt;
  },

  async scopeHolder(scope) {
    const claim = await mongo.scopeClaims.findOne({ _id: scope });
    return claim?.project;
  },

  async projectScopes(project) {
    const claims = await mongo.scopeClaims
      .find({ project }, { projection: { _id: 1 } })
      .toArray();
    return claims.map(({ _id }) => _id);
  },

  async scopeInUse(scope, project) {
    if (
      await mongo.deployDrafts.findOne(
        { "project._id": project, "scope.id": scope },
        { projection: { _id: 1 } }
      )
    ) {
      return true;
    }
    const addresses = await mongo.deployAddresses
      .find<{
        current: string;
      }>(
        { project, current: { $type: "string" } },
        { projection: { current: 1 } }
      )
      .toArray();
    const current = addresses.map((found) => found.current);
    return !!(await mongo.deploys.findOne(
      { _id: { $in: current }, "scope.id": scope },
      { projection: { _id: 1 } }
    ));
  },

  async releaseScope(scope, project, claimedUntil) {
    await mongo.scopeClaims.deleteOne({
      _id: scope,
      project,
      claimedAt: { $lte: claimedUntil },
    });
  },
};
