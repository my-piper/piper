import { ConflictError } from "types/errors";
import omit from "lodash/omit";
import pick from "lodash/pick";
import { DeployAddress, deployId, liveDeploy } from "./address";
import {
  DeployOwnership,
  DeployStore,
  DraftsQuery,
  VersionsQuery,
} from "./store";
import { toInstance } from "utils/transform";
import { Deploy } from "models/deploy";
import { DeployAddressRecord } from "models/deploy-address";
import { DeployDraft } from "models/deploy-draft";

// the fields of stored Deploys and Projects the store reads
type Owned = { createdBy?: { _id?: string } };
type Plain = {
  _id?: string;
  prefix?: string | null;
  slug?: string;
  version?: number;
  deployedAt?: string | Date;
  project?: { _id?: string; title?: string } & Owned;
  deploy?: object;
  [field: string]: unknown;
} & Owned;
type AddressPlain = {
  _id: string;
  prefix: string | null;
  slug: string;
  project: string | null;
  current: string | null;
  currentSince?: Date;
  currentBy?: { _id: string };
  versions: string[];
  removing?: boolean;
  lastVersion: number;
};

const TAKEN = "This Deploy address is used by another Project";
const SCOPE_TAKEN = "This scope ID is used by another Project";

// the fields a list of versions shows, as the Mongo store's projection
const VERSION_ROW = [
  "_id",
  "prefix",
  "slug",
  "version",
  "deployedAt",
  "deployedBy",
  "draftedBy",
  "draftedAt",
  "whatIsChanged",
];

function time(value: string | Date | undefined) {
  return value ? new Date(value).getTime() : 0;
}

// newest deployed first; versions deployed at once in `_id` order
function newest(a: Plain, b: Plain) {
  return (
    time(b.deployedAt) - time(a.deployedAt) ||
    (b._id as string).localeCompare(a._id as string)
  );
}

// newest drafted first; Drafts drafted at once in `_id` order, compared by
// code unit as Mongo compares strings
function newestDraft(a: Plain, b: Plain) {
  const [x, y] = [a._id as string, b._id as string];
  return (
    time(b.draftedAt as string) - time(a.draftedAt as string) ||
    (x < y ? 1 : x > y ? -1 : 0)
  );
}

function isAt(plain: Plain, { prefix, slug }: DeployAddress) {
  return (plain.prefix || null) === (prefix || null) && plain.slug === slug;
}

/**
 * An in-memory DeployStore for unit tests, keeping the rules of the real one:
 * an address belongs to one Project and points to its current version, each
 * version is stored under its own `_id`, numbered per address, and another
 * Project's Deploy or Draft at the address is a conflict. Copies go in and
 * out as plain data, as they would through Mongo and Redis.
 */
export class MemoryDeployStore implements DeployStore {
  /** Stored versions by `_id`. */
  readonly stored = new Map<string, Plain>();
  /** Addresses by `_id` (`deployId`). */
  readonly addresses = new Map<string, AddressPlain>();
  /** Live Deploys' JSON by Redis key. */
  readonly live = new Map<string, string>();
  /** Stored Projects by `_id`. */
  readonly projects = new Map<string, Plain>();
  /** Drafts by `_id`. */
  readonly drafts = new Map<string, Plain>();
  /** The Project holding each claimed scope id. */
  readonly scopeClaims = new Map<string, string>();
  /** When each scope id was last claimed. */
  readonly scopeClaimedAt = new Map<string, Date>();

  private ids = 0;

  /** Forgets everything, for a fresh test. */
  clear() {
    this.stored.clear();
    this.addresses.clear();
    this.live.clear();
    this.projects.clear();
    this.drafts.clear();
    this.scopeClaims.clear();
    this.scopeClaimedAt.clear();
    this.ids = 0;
  }

  /** The stored current version at the address ("prefix/slug" or "slug"). */
  currentAt(address: string): Plain | undefined {
    const current = this.addresses.get(address)?.current;
    return current ? this.stored.get(current) : undefined;
  }

  /** The stored versions at the address ("prefix/slug" or "slug"), oldest first. */
  versionsAt(address: string): Plain[] {
    return [...this.stored.values()]
      .filter((plain) => deployId(plain as DeployAddress) === address)
      .sort((a, b) => (a.version as number) - (b.version as number));
  }

  // a 24-digit hex id that sorts in the order it was given, as ObjectIds do
  private nextId() {
    this.ids += 1;
    return this.ids.toString(16).padStart(24, "0");
  }

  /**
   * Stores a version as an earlier deploy left it, for a test to start from:
   * the address is created or kept, the version numbered after the last one
   * there and, unless `current` is false, made current. No live copy is
   * written. Returns the version's `_id`.
   */
  seedVersion(
    plain: Plain & { slug: string },
    { current = true }: { current?: boolean } = {}
  ): string {
    const address = deployId(plain as DeployAddress);
    const at = this.addresses.get(address) ?? {
      _id: address,
      prefix: plain.prefix || null,
      slug: plain.slug,
      project: plain.project?._id ?? null,
      current: null,
      versions: [],
      lastVersion: 0,
    };
    at.lastVersion += 1;
    const _id = this.nextId();
    at.versions.push(_id);
    if (current) {
      at.current = _id;
    }
    this.addresses.set(address, at);
    this.stored.set(_id, {
      ...structuredClone(plain),
      _id,
      prefix: plain.prefix || null,
      version: at.lastVersion,
    });
    return _id;
  }

  async addVersion(address: DeployAddress, project: string, plain: object) {
    const _id = deployId(address);
    const draft = this.drafts.get(_id);
    const at = this.addresses.get(_id);
    if (
      (draft && draft.project?._id !== project) ||
      (at && (at.project !== project || at.removing))
    ) {
      throw new ConflictError(TAKEN);
    }
    const claimed = at ?? {
      _id,
      prefix: address.prefix || null,
      slug: address.slug,
      project,
      current: null,
      versions: [],
      lastVersion: 0,
    };
    claimed.lastVersion += 1;
    const versionId = this.nextId();
    claimed.versions.push(versionId);
    this.addresses.set(_id, claimed);

    const stored = {
      ...structuredClone(plain),
      _id: versionId,
      prefix: address.prefix || null,
      slug: address.slug,
      version: claimed.lastVersion,
    };
    this.stored.set(stored._id, stored);
    return { _id: stored._id, version: stored.version };
  }

  async setCurrent(
    address: DeployAddress,
    project: string,
    current: string,
    { since, by }: { since: Date; by?: string }
  ) {
    const at = this.addresses.get(deployId(address));
    if (
      !at ||
      at.removing ||
      at.project !== project ||
      !at.versions.includes(current)
    ) {
      return false;
    }
    at.current = current;
    at.currentSince = new Date(since);
    if (by) {
      at.currentBy = { _id: by };
    } else {
      delete at.currentBy;
    }
    return true;
  }

  async getAddress(address: DeployAddress) {
    const at = this.addresses.get(deployId(address));
    return at ? toInstance(structuredClone(at), DeployAddressRecord) : null;
  }

  async getVersion(_id: string) {
    const found = this.stored.get(_id);
    return found ? toInstance(structuredClone(found), Deploy) : null;
  }

  async listVersions({ project, address, after, limit }: VersionsQuery) {
    const anchor = after ? this.stored.get(after) : undefined;
    // a cursor that names no version lists nothing, never the first page
    if (after && anchor?.project?._id !== project) {
      return [];
    }
    return [...this.stored.values()]
      .filter((plain) => plain.project?._id === project)
      .filter((plain) => !address || isAt(plain, address))
      .sort(newest)
      .filter((plain) => !anchor || newest(anchor, plain) < 0)
      .slice(0, limit)
      .map((plain) => {
        const deploy = toInstance(
          structuredClone(pick(plain, VERSION_ROW)),
          Deploy
        );
        const at = this.addresses.get(deployId(plain as DeployAddress));
        deploy.current = at?.current === deploy._id;
        if (deploy.current) {
          const { currentSince, currentBy } = toInstance(
            structuredClone(at),
            DeployAddressRecord
          );
          deploy.currentSince = currentSince;
          deploy.currentBy = currentBy;
        }
        return deploy;
      });
  }

  async listCurrent(ownership: DeployOwnership, fields: string[]) {
    const currents = [...this.addresses.values()]
      .filter(
        (at) =>
          ownership === "all" ||
          ownership.projects.includes(at.project as string) ||
          at.prefix === ownership.prefix
      )
      .map((at) => at.current && this.stored.get(at.current))
      .filter((plain): plain is Plain => !!plain);
    return currents
      .sort(newest)
      .map((plain) =>
        toInstance(
          structuredClone(
            pick(plain, [
              "_id",
              "prefix",
              "slug",
              "deployedAt",
              "project.title",
              ...fields,
            ])
          ),
          Deploy
        )
      );
  }

  async removeVersion(address: DeployAddress, _id: string) {
    const at = this.addresses.get(deployId(address));
    if (
      !at ||
      at.removing ||
      at.current === _id ||
      !at.versions.includes(_id)
    ) {
      return false;
    }
    at.versions = at.versions.filter((kept) => kept !== _id);
    this.stored.delete(_id);
    return true;
  }

  async removeAddress(address: DeployAddress) {
    const at = this.addresses.get(deployId(address));
    if (!at) {
      return false;
    }
    at.removing = true;
    for (const [_id, plain] of this.stored) {
      if (isAt(plain, address)) {
        this.stored.delete(_id);
      }
    }
    this.addresses.delete(deployId(address));
    return true;
  }

  async saveDraft(address: DeployAddress, project: string, plain: object) {
    const _id = deployId(address);
    const at = this.addresses.get(_id);
    const draft = this.drafts.get(_id);
    if (
      (at && at.project !== project) ||
      (draft && draft.project?._id !== project)
    ) {
      throw new ConflictError(TAKEN);
    }
    // a Draft is replaced whole
    this.drafts.set(_id, {
      ...structuredClone(plain),
      _id,
      prefix: address.prefix || null,
      slug: address.slug,
    });
  }

  async holder(address: DeployAddress) {
    const at = this.addresses.get(deployId(address));
    if (at) {
      return at.project ?? null;
    }
    const draft = this.drafts.get(deployId(address));
    if (!draft) {
      return undefined;
    }
    return draft.project?._id ?? null;
  }

  async getDraft(address: DeployAddress) {
    const found = this.drafts.get(deployId(address));
    return found ? toInstance(structuredClone(found), DeployDraft) : null;
  }

  async removeDraft(address: DeployAddress, project: string, draftedAt?: Date) {
    const found = this.drafts.get(deployId(address));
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

  async listDrafts(query: DraftsQuery) {
    const project = "project" in query ? query.project : undefined;
    const { after, limit } = "project" in query ? {} : query;
    const anchor = after ? this.drafts.get(after) : undefined;
    // a cursor that names no Draft lists nothing, never the first page
    if (after && !anchor) {
      return [];
    }
    return (
      [...this.drafts.values()]
        .filter((plain) => !project || plain.project?._id === project)
        .sort(newestDraft)
        .filter((plain) => !anchor || newestDraft(anchor, plain) < 0)
        .slice(0, limit)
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

  async ownerless() {
    return [...this.stored.values()]
      .filter((plain) => !plain.project?.createdBy?._id)
      .map((plain) => toInstance(structuredClone(plain), Deploy));
  }

  async owned() {
    return [...this.addresses.values()]
      .map((at) => at.current && this.stored.get(at.current))
      .filter((plain): plain is Plain => !!plain)
      .filter((plain) => !!plain.project?.createdBy?._id)
      .map((plain) => toInstance(structuredClone(plain), Deploy));
  }

  async setStoredOwner(_id: string, owner: string) {
    const found = this.stored.get(_id);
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

  async keepDeploys(project: string) {
    return (this.projects.get(project)?.keepDeploys as number) ?? null;
  }

  async projectAddresses(project: string) {
    return [...this.addresses.values()]
      .filter((at) => at.project === project)
      .map(({ prefix, slug }) => ({ prefix, slug }));
  }

  async keptVersions(address: DeployAddress) {
    const at = this.addresses.get(deployId(address));
    return (at?.versions ?? [])
      .map((_id) => this.stored.get(_id))
      .filter((plain): plain is Plain => !!plain)
      .sort(newest)
      .map((plain) =>
        toInstance(structuredClone(pick(plain, ["_id", "deployedAt"])), Deploy)
      );
  }

  async claimScope(scope: string, project: string) {
    const holder = this.scopeClaims.get(scope);
    if (holder !== undefined && holder !== project) {
      throw new ConflictError(SCOPE_TAKEN);
    }
    const claimedAt = new Date();
    this.scopeClaims.set(scope, project);
    this.scopeClaimedAt.set(scope, claimedAt);
    return claimedAt;
  }

  async scopeHolder(scope: string) {
    return this.scopeClaims.get(scope);
  }

  async projectScopes(project: string) {
    return [...this.scopeClaims]
      .filter(([, holder]) => holder === project)
      .map(([scope]) => scope);
  }

  async scopeInUse(scope: string, project: string) {
    const names = (plain: Plain | undefined) =>
      (plain?.scope as { id?: string } | undefined)?.id === scope;
    const drafts = [...this.drafts.values()].filter(
      (draft) => draft.project?._id === project
    );
    const current = [...this.addresses.values()]
      .filter((at) => at.project === project && at.current)
      .map((at) => this.stored.get(at.current as string));
    return [...drafts, ...current].some(names);
  }

  async releaseScope(scope: string, project: string, claimedUntil: Date) {
    const claimedAt = this.scopeClaimedAt.get(scope) ?? new Date(0);
    if (this.scopeClaims.get(scope) === project && claimedAt <= claimedUntil) {
      this.scopeClaims.delete(scope);
      this.scopeClaimedAt.delete(scope);
    }
  }
}
