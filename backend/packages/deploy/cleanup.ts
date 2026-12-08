import { createLogger } from "utils/logger";
import { DeployAddress } from "./address";
import { deployStore as store } from "./mongo-redis-store";

// Keeping only the last N versions per address (#786, ADR 0023): a Project's
// `keepDeploys` setting, empty to keep all or at least 2. Each address keeps
// its current version and the newest others by `deployedAt`, N in total, so a
// rollback to an older version keeps it. The lock doesn't stop it, as it
// doesn't stop deleting a version (ADR 0019); a deleted Project's Deploys are
// never cleaned up, as nothing runs it for them.

const logger = createLogger("deploy-cleanup");

/** The fewest versions `keepDeploys` may keep per address. */
export const MIN_KEEP_DEPLOYS = 2;

/**
 * Deletes the versions the address keeps beyond `keep`: its current one and
 * the newest others stay. Each goes through `removeVersion`, which never
 * deletes the current version, also one made current meanwhile. Returns the
 * `_id`s deleted.
 */
export async function keepVersions(
  address: DeployAddress,
  keep: number
): Promise<string[]> {
  const at = await store.getAddress(address);
  if (!at) {
    return [];
  }
  const others = (await store.keptVersions(address)).filter(
    ({ _id }) => _id !== at.current
  );
  // the current version takes one of the places
  const places = at.current ? keep - 1 : keep;
  const deleted: string[] = [];
  for (const { _id } of others.slice(Math.max(places, 0))) {
    if (await store.removeVersion(address, _id)) {
      deleted.push(_id);
    }
  }
  return deleted;
}

/**
 * Applies the Project's `keepDeploys` to every address it holds, as when the
 * setting changes; nothing with keep-all (null). An address that fails is
 * logged and the others are still cleaned up.
 */
export async function keepProjectVersions(
  project: string,
  keep: number | null
): Promise<void> {
  if (!keep) {
    return;
  }
  for (const address of await store.projectAddresses(project)) {
    await safely(project, address, () => keepVersions(address, keep));
  }
}

// runs a cleanup, logging what failed instead of throwing: the next deploy or
// setting change cleans up again
async function safely(
  project: string,
  address: DeployAddress,
  cleanup: () => Promise<unknown>
) {
  try {
    await cleanup();
  } catch (e) {
    logger.error(
      {
        project,
        address: [address.prefix, address.slug].filter(Boolean).join("/"),
        error: e instanceof Error ? e.message : String(e),
      },
      "Can't clean up Deploy versions"
    );
  }
}

/**
 * Applies the Project's `keepDeploys` to the address after a new version
 * there. A failure is logged and never fails the deploy: the next deploy or
 * setting change cleans up again.
 */
export async function keepVersionsAfterDeploy(
  project: string,
  address: DeployAddress
): Promise<void> {
  await safely(project, address, async () => {
    const keep = await store.keepDeploys(project);
    if (keep) {
      await keepVersions(address, keep);
    }
  });
}
