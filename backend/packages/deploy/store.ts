import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { DeployAddress } from "./address";

/**
 * The storage port of the Deploy module. A Deploy is kept twice: the stored
 * copy in Mongo, which lists and migrations read, and the live copy in Redis,
 * which launches read. A Draft (#751) is kept only in Mongo, apart from both,
 * so nothing that reads Deploys ever sees it. Unit tests swap the adapter for
 * `MemoryDeployStore`.
 */
export interface DeployStore {
  /**
   * Writes the stored copy at exactly its address (`storedDeploy`), replacing
   * the one the same Project froze there. Throws ConflictError when another
   * Project's Deploy (or one with no Project) or Draft holds the address, or
   * another address holds its `_id`.
   */
  saveStored(
    address: DeployAddress,
    project: string,
    plain: object
  ): Promise<void>;

  /**
   * Writes the Draft at exactly its address, replacing the one the same
   * Project prepared there whole. Throws ConflictError as `saveStored` does: a Draft
   * claims its address as a Deploy does (#708).
   */
  saveDraft(
    address: DeployAddress,
    project: string,
    plain: object
  ): Promise<void>;

  /**
   * The `_id` of the Project whose stored Deploy or Draft is at exactly the
   * address; undefined when there is none, null for a Deploy with no Project.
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

  /** The Drafts of a Project, or of every Project without one, newest first. */
  listDrafts(project?: string): Promise<DeployDraft[]>;

  /** Removes the stored copy; whether there was one. */
  removeStored(address: DeployAddress): Promise<boolean>;

  /** The stored Deploys whose Project has no `createdBy`. */
  ownerless(): Promise<Deploy[]>;

  /** The stored Deploys whose Project has a `createdBy`. */
  owned(): Promise<Deploy[]>;

  /** Sets `project.createdBy` of a stored copy to the user. */
  setStoredOwner(address: DeployAddress, owner: string): Promise<void>;

  /** The JSON of the live copy, or null when there is none. */
  getLive(address: DeployAddress): Promise<string | null>;

  setLive(address: DeployAddress, json: string): Promise<void>;

  /** Removes the live copy; whether there was one. */
  removeLive(address: DeployAddress): Promise<boolean>;

  /** Records on a Project the address it was last deployed to. */
  markProject(project: string, address: DeployAddress): Promise<void>;

  /** The `createdBy._id` of a stored Project, or null when it is gone. */
  projectOwner(project: string): Promise<string | null>;
}
