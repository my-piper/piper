import { httpDoubles } from "./http-boundaries";

/** A scope id's claim (ADR 0033), as `scopeClaims` stores it. */
export type ScopeClaimDocument = {
  _id: string;
  project: string;
  claimedAt: Date;
};

// The `scopeClaims` collection in memory, for the filters the scope store
// sends; an upsert of another Project's id fails as on the `_id` index.
export function storeScopeClaims() {
  const claims = new Map<string, ScopeClaimDocument>();

  httpDoubles.scopeClaims.findOne.mockImplementation(async ({ _id }) =>
    claims.has(_id) ? structuredClone(claims.get(_id)) : null
  );
  httpDoubles.scopeClaims.find.mockImplementation(({ project }) => ({
    toArray: async () =>
      [...claims.values()]
        .filter((claim) => claim.project === project)
        .map(({ _id }) => ({ _id })),
  }));
  httpDoubles.scopeClaims.updateOne.mockImplementation(
    async ({ _id, project }, { $set }) => {
      const claim = claims.get(_id);
      if (claim && claim.project !== project) {
        throw Object.assign(new Error("E11000 duplicate key"), {
          code: 11000,
        });
      }
      claims.set(_id, { _id, project, ...claim, ...$set });
      return { matchedCount: claim ? 1 : 0 };
    }
  );
  httpDoubles.scopeClaims.deleteOne.mockImplementation(
    async ({ _id, project, claimedAt }) => {
      const claim = claims.get(_id);
      const deletedCount =
        claim?.project === project && claim.claimedAt <= claimedAt.$lte ? 1 : 0;
      if (deletedCount) claims.delete(_id);
      return { deletedCount };
    }
  );
  return claims;
}
