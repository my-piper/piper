import { DEPLOY } from "consts/redis";

/** A Deploy as addressed in a URL: a missing prefix is an unprefixed Deploy. */
export type DeployAddress = { prefix?: string | null; slug: string };

/**
 * The `_id` of a stored Deploy or Draft: its path, prefix and slug joined with
 * "/" (#778). Neither a prefix nor a slug may contain "/", so the `_id` names
 * exactly one address: `a/b_c` and `a_b/c` are two.
 */
export function deployId({ prefix, slug }: DeployAddress) {
  return [...(prefix ? [prefix] : []), slug].join("/");
}

/** The Mongo filter for exactly one stored Deploy or Draft. */
export function storedDeploy(address: DeployAddress) {
  return { _id: deployId(address) };
}

/** The Redis key of the live copy of a Deploy. */
export function liveDeploy({ prefix, slug }: DeployAddress) {
  return DEPLOY(slug, prefix || null);
}
