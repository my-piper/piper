/**
 * A Launch as stored in MongoDB. The Launch reads answer it as stored rather
 * than through the `Launch` model: the model drops the data of stored outputs
 * and inputs (their discriminator `type` sits beside `data`, not in it) and
 * masks the environment, so converting would change the answers.
 */
export type StoredLaunch = {
  _id: string;
  launchedBy?: { _id?: string };
  project?: {
    _id?: string;
    createdBy?: { _id?: string };
    team?: { _id?: string; name?: string };
  };
  [field: string]: unknown;
};
