/**
 * The fields a stored Deploy may lack: a write without one drops it, so a
 * deploy or publish never keeps an earlier scope, changelog or attribution.
 */
export const OPTIONAL_DEPLOY_FIELDS = [
  "scope",
  "whatIsChanged",
  "deployedBy",
  "draftedBy",
  "draftedAt",
] as const;
