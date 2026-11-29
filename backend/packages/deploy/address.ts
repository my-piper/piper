import { DEPLOY } from "consts/redis";

/** A Deploy as addressed in a URL: a missing prefix is an unprefixed Deploy. */
export type DeployAddress = { prefix?: string | null; slug: string };

/**
 * The `_id` of a stored Deploy: its prefix and slug joined with "_". Slugs may
 * contain "_", so the `_id` alone doesn't name one address: `owner/x_y` and the
 * unprefixed `owner_x_y` share it. Match stored Deploys with `storedDeploy`.
 */
export function deployId({ prefix, slug }: DeployAddress) {
  return [...(prefix ? [prefix] : []), slug].join("_");
}

/**
 * The Mongo filter for exactly one stored Deploy: its `_id` and its own
 * `prefix` and `slug` fields (`null` also matches an unset prefix).
 */
export function storedDeploy(address: DeployAddress) {
  return {
    _id: deployId(address),
    prefix: address.prefix || null,
    slug: address.slug,
  };
}

/** The Redis key of the live copy of a Deploy, unambiguous unlike its `_id`. */
export function liveDeploy({ prefix, slug }: DeployAddress) {
  return DEPLOY(slug, prefix || null);
}
