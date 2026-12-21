import { Deploy } from "models/deploy";
import { DeployAddressRecord } from "models/deploy-address";
import { DeployDraft } from "models/deploy-draft";
import { DeployAddress } from "./address";

/**
 * Whose Deploys a user can pick (ADR 0022): those of these Projects and
 * those under this prefix, or every one.
 */
export type DeployOwnership = { projects: string[]; prefix: string } | "all";

/** A page of a Project's Deploy versions, newest first. */
export type VersionsQuery = {
  project: string;
  // only the versions at this address
  address?: DeployAddress;
  // only the versions listed after this one
  after?: string;
  limit: number;
};

/**
 * The Drafts of one Project, every one of them; or a page of the Drafts of
 * every Project, newest drafted first (ADR 0028).
 */
export type DraftsQuery =
  | { project: string }
  | {
      // only the Drafts listed after this one
      after?: string;
      limit: number;
    };

/** Who makes a version current, and when. */
export type CurrentChange = { since: Date; by?: string };

/**
 * The storage port of the Deploy module. A Deploy address (`deployAddresses`)
 * belongs to one Project and points to its current version; every version is
 * kept as its own stored document (`deploys`, ADR 0023). The live copy in
 * Redis, which launches read, mirrors the current version under the address.
 * A Draft (#751) is kept only in Mongo, apart from both, so nothing that
 * reads Deploys ever sees it. Unit tests swap the adapter for
 * `MemoryDeployStore`.
 */
export interface DeployStore {
  /**
   * Claims the address for the Project, gives the next version number there
   * and stores the version under a new `_id`, which the address keeps.
   * Throws ConflictError when another Project's Deploy (or one with no
   * Project) or Draft holds the address, or it is being removed. The address
   * keeps pointing to its current version.
   */
  addVersion(
    address: DeployAddress,
    project: string,
    plain: object
  ): Promise<{ _id: string; version: number }>;

  /**
   * Points the address to the version `current`, in one step, only while the
   * Project holds the address and the address keeps that version; whether it
   * did.
   */
  setCurrent(
    address: DeployAddress,
    project: string,
    current: string,
    change: CurrentChange
  ): Promise<boolean>;

  /** The address as stored, or null when no Deploy is there. */
  getAddress(address: DeployAddress): Promise<DeployAddressRecord | null>;

  /** A stored version, whole, or null when there is none. */
  getVersion(_id: string): Promise<Deploy | null>;

  /**
   * A page of a Project's versions, newest deployed first, as list rows (no
   * Pipeline, request or Environment), each with `current`, and with
   * `currentSince` and `currentBy` when current. An `after` that names no
   * version of the Project gives an empty page.
   */
  listVersions(query: VersionsQuery): Promise<Deploy[]>;

  /**
   * The current versions a user can pick, newest deployed first, with the
   * `fields` (dotted paths) besides the address, `deployedAt` and the
   * Project's title.
   */
  listCurrent(ownership: DeployOwnership, fields: string[]): Promise<Deploy[]>;

  /**
   * Removes a version unless it is current, in one step against making it
   * current; whether it was removed.
   */
  removeVersion(address: DeployAddress, _id: string): Promise<boolean>;

  /**
   * Removes every version and then the address, which takes no new version
   * and makes none current from the start; whether there was one.
   */
  removeAddress(address: DeployAddress): Promise<boolean>;

  /**
   * Writes the Draft at exactly its address, replacing the one the same
   * Project prepared there whole. Throws ConflictError as `addVersion` does:
   * a Draft claims its address as a Deploy does (#708).
   */
  saveDraft(
    address: DeployAddress,
    project: string,
    plain: object
  ): Promise<void>;

  /**
   * The `_id` of the Project holding the address with a Deploy or a Draft;
   * undefined when none does, null for a Deploy with no Project.
   */
  holder(address: DeployAddress): Promise<string | null | undefined>;

  /** The Draft at the address, or null when there is none. */
  getDraft(address: DeployAddress): Promise<DeployDraft | null>;

  /**
   * Removes the Project's Draft at the address, only if it was saved at
   * `draftedAt` when given; whether there was one.
   */
  removeDraft(
    address: DeployAddress,
    project: string,
    draftedAt?: Date
  ): Promise<boolean>;

  /** Removes every Draft of a Project. */
  removeProjectDrafts(project: string): Promise<void>;

  /**
   * The Drafts of a Project, or a page of those of every Project, newest
   * drafted first, Drafts drafted at once in `_id` order, as list rows (no
   * Pipeline, request or Environment). An `after` that names no Draft gives
   * an empty page.
   */
  listDrafts(query: DraftsQuery): Promise<DeployDraft[]>;

  /** The stored versions whose Project has no `createdBy`. */
  ownerless(): Promise<Deploy[]>;

  /** The current versions whose Project has a `createdBy`. */
  owned(): Promise<Deploy[]>;

  /** Sets `project.createdBy` of a stored version to the user. */
  setStoredOwner(_id: string, owner: string): Promise<void>;

  /** The JSON of the live copy, or null when there is none. */
  getLive(address: DeployAddress): Promise<string | null>;

  setLive(address: DeployAddress, json: string): Promise<void>;

  /** Removes the live copy; whether there was one. */
  removeLive(address: DeployAddress): Promise<boolean>;

  /** Records on a Project the address it was last deployed to. */
  markProject(project: string, address: DeployAddress): Promise<void>;

  /** The `createdBy._id` of a stored Project, or null when it is gone. */
  projectOwner(project: string): Promise<string | null>;

  /**
   * The `keepDeploys` setting of a stored Project: how many versions each of
   * its addresses keeps; null to keep all, or when the Project is gone.
   */
  keepDeploys(project: string): Promise<number | null>;

  /** The addresses the Project holds. */
  projectAddresses(project: string): Promise<DeployAddress[]>;

  /**
   * The versions the address keeps, newest deployed first, with only their
   * `_id` and `deployedAt`.
   */
  keptVersions(address: DeployAddress): Promise<Deploy[]>;

  /**
   * Claims the scope id for the Project (`scopeClaims`, #1051, ADR 0033), or
   * keeps the claim it has; either way the claim is dated now, and that date
   * is returned. Throws ConflictError when another Project holds it, also
   * when it claimed it meanwhile.
   */
  claimScope(scope: string, project: string): Promise<Date>;

  /** The `_id` of the Project holding the scope id; undefined when none does. */
  scopeHolder(scope: string): Promise<string | undefined>;

  /** The scope ids the Project holds. */
  projectScopes(project: string): Promise<string[]>;

  /**
   * Whether the current version at one of the Project's addresses, or one of
   * its Drafts, names the scope id; older versions never launch again.
   */
  scopeInUse(scope: string, project: string): Promise<boolean>;

  /**
   * Removes the Project's claim on the scope id, if it holds it and claimed
   * it no later than `claimedUntil`.
   */
  releaseScope(
    scope: string,
    project: string,
    claimedUntil: Date
  ): Promise<void>;
}
