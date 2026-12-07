import { ConflictError } from "types/errors";
import omit from "lodash/omit";
import { DeployAddress, deployId, liveDeploy } from "./address";
import { DeployStore } from "./store";
import { toInstance } from "utils/transform";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";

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
 * Deploy or Draft at the address. Copies go in and out as plain
 * data, as they would through Mongo and Redis.
 */
export class MemoryDeployStore implements DeployStore {
  /** Stored Deploys by `_id`. */
  readonly stored = new Map<string, Plain>();
  /** Live Deploys' JSON by Redis key. */
  readonly live = new Map<string, string>();
  /** Stored Projects by `_id`. */
  readonly projects = new Map<string, Plain>();
  /** Drafts by `_id`. */
  readonly drafts = new Map<string, Plain>();

  /** Forgets everything, for a fresh test. */
  clear() {
    this.stored.clear();
    this.live.clear();
    this.projects.clear();
    this.drafts.clear();
  }

  private find(
    address: DeployAddress,
    copies: Map<string, Plain> = this.stored
  ): Plain | undefined {
    const found = copies.get(deployId(address));
    return found &&
      (found.prefix ?? null) === (address.prefix || null) &&
      found.slug === address.slug
      ? found
      : undefined;
  }

  // the rule of `checkClaim` and the upsert in the Mongo store
  private save(
    copies: Map<string, Plain>,
    claims: Map<string, Plain>,
    address: DeployAddress,
    project: string,
    plain: object,
    replace: boolean
  ) {
    const _id = deployId(address);
    // the other collection, then this one: another Project's copy here is
    // used, anything at another address with the same `_id` is taken
    for (const held of [claims, copies]) {
      const other = held.get(_id);
      const here = this.find(address, held);
      if (here && here.project?._id !== project) {
        throw new ConflictError(
          "This Deploy address is used by another Project"
        );
      }
      if (other && !here) {
        throw new ConflictError("This Deploy address is taken");
      }
    }
    // a Draft is replaced whole; a Deploy keeps fields it doesn't write but
    // drops stale attribution, as the Mongo store's `$unset`
    const kept = replace
      ? {}
      : omit(this.find(address, copies) ?? {}, [
          "deployedBy",
          "draftedBy",
          "draftedAt",
        ]);
    copies.set(_id, {
      ...kept,
      ...structuredClone(plain),
      _id,
      prefix: address.prefix || null,
      slug: address.slug,
    });
  }

  async saveStored(address: DeployAddress, project: string, plain: object) {
    this.save(this.stored, this.drafts, address, project, plain, false);
  }

  async saveDraft(address: DeployAddress, project: string, plain: object) {
    this.save(this.drafts, this.stored, address, project, plain, true);
  }

  async holder(address: DeployAddress) {
    const found =
      this.find(address, this.stored) ?? this.find(address, this.drafts);
    if (!found) {
      return undefined;
    }
    return found.project?._id ?? null;
  }

  async getDraft(address: DeployAddress) {
    const found = this.find(address, this.drafts);
    return found ? toInstance(structuredClone(found), DeployDraft) : null;
  }

  async removeDraft(address: DeployAddress, project: string, draftedAt?: Date) {
    const found = this.find(address, this.drafts);
    if (
      !found ||
      found.project?._id !== project ||
      (draftedAt &&
        new Date(found.draftedAt as string).getTime() !==
          new Date(draftedAt).getTime())
    ) {
      return false;
    }
    return this.drafts.delete(deployId(address));
  }

  async removeProjectDrafts(project: string) {
    for (const [_id, plain] of this.drafts) {
      if (plain.project?._id === project) {
        this.drafts.delete(_id);
      }
    }
  }

  async listDrafts(project?: string) {
    return (
      [...this.drafts.values()]
        .filter((plain) => !project || plain.project?._id === project)
        .sort(
          (a, b) =>
            new Date(b.draftedAt as string).getTime() -
            new Date(a.draftedAt as string).getTime()
        )
        // a row as the Mongo store's projection keeps it
        .map((plain) =>
          toInstance(
            omit(structuredClone(plain), [
              "pipeline",
              "launchRequest",
              "environment",
            ]),
            DeployDraft
          )
        )
    );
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
