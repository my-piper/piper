import { ConflictError } from "types/errors";
import { DeployAddress, deployId, liveDeploy } from "./address";
import { DeployStore } from "./store";
import { toInstance } from "utils/transform";
import { Deploy } from "models/deploy";

// the fields of stored Deploys and Projects the store reads
type Owned = { createdBy?: { _id?: string } };
type Plain = {
  _id?: string;
  prefix?: string | null;
  slug?: string;
  project?: { _id?: string } & Owned;
  deploy?: object;
  [field: string]: unknown;
} & Owned;

/**
 * An in-memory DeployStore for unit tests, keeping the rules of the real one:
 * a stored Deploy is matched by its `_id`, prefix and slug, another
 * address with the same `_id` is a conflict, and so is another Project's
 * Deploy at the address. Copies go in and out as plain
 * data, as they would through Mongo and Redis.
 */
export class MemoryDeployStore implements DeployStore {
  /** Stored Deploys by `_id`. */
  readonly stored = new Map<string, Plain>();
  /** Live Deploys' JSON by Redis key. */
  readonly live = new Map<string, string>();
  /** Stored Projects by `_id`. */
  readonly projects = new Map<string, Plain>();

  /** Forgets everything, for a fresh test. */
  clear() {
    this.stored.clear();
    this.live.clear();
    this.projects.clear();
  }

  private find(address: DeployAddress): Plain | undefined {
    const found = this.stored.get(deployId(address));
    return found &&
      (found.prefix ?? null) === (address.prefix || null) &&
      found.slug === address.slug
      ? found
      : undefined;
  }

  async saveStored(address: DeployAddress, project: string, plain: object) {
    const _id = deployId(address);
    const held = this.find(address);
    if (held && held.project?._id !== project) {
      throw new ConflictError("This Deploy address is used by another Project");
    }
    if (this.stored.has(_id) && !held) {
      throw new ConflictError("This Deploy address is taken");
    }
    this.stored.set(_id, {
      ...this.find(address),
      ...structuredClone(plain),
      _id,
      prefix: address.prefix || null,
      slug: address.slug,
    });
  }

  async removeStored(address: DeployAddress) {
    return !!this.find(address) && this.stored.delete(deployId(address));
  }

  async ownerless() {
    return [...this.stored.values()]
      .filter((plain) => !plain.project?.createdBy?._id)
      .map((plain) => toInstance(structuredClone(plain), Deploy));
  }

  async owned() {
    return [...this.stored.values()]
      .filter((plain) => !!plain.project?.createdBy?._id)
      .map((plain) => toInstance(structuredClone(plain), Deploy));
  }

  async setStoredOwner(address: DeployAddress, owner: string) {
    const found = this.find(address);
    if (found) {
      found.project = { ...found.project, createdBy: { _id: owner } };
    }
  }

  async getLive(address: DeployAddress) {
    return this.live.get(liveDeploy(address)) ?? null;
  }

  async setLive(address: DeployAddress, json: string) {
    this.live.set(liveDeploy(address), json);
  }

  async removeLive(address: DeployAddress) {
    return this.live.delete(liveDeploy(address));
  }

  async markProject(project: string, { prefix, slug }: DeployAddress) {
    const found = this.projects.get(project);
    if (found) {
      found.deploy = { prefix, slug };
    }
  }

  async projectOwner(project: string) {
    return this.projects.get(project)?.createdBy?._id ?? null;
  }
}
