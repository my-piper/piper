/**
 * What a Launch of a Project runs, and a Deploy or a Draft freezes of it: the
 * projection to load a Project with, besides its access fields.
 */
export const LAUNCHED_FIELDS = {
  _id: 1,
  title: 1,
  pipeline: 1,
  launchRequest: 1,
  environment: 1,
} as const;
