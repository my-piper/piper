import { ErrorGroup, ErrorsOrigin, ProjectErrors } from "models/error-groups";
import { StatsPeriod } from "models/project-stats";
import { User } from "models/user";
import { loadProject } from "packages/access";
import { periodDays, periodStart } from "packages/projects/period";
import { loadLaunchSettings } from "packages/settings/launch-settings";
import { errorSummary } from "packages/launches/error-summary";
import { launchHistory } from "packages/launches/history";
import { DataError } from "types/errors";
import { toInstance } from "utils/transform";

/** The Error Groups a Project's errors answer at most. */
export const ERROR_GROUPS_LIMIT = 100;

/**
 * The Error Groups of a Project's failed Launches (status `error`, not
 * interrupted) started in the period, from `origin`, with the number of
 * failed Launches they come from. A Launch counts once in each group its
 * failures fall in. Read from the `launches` documents, so the period may
 * not be longer than the Launch retention (`keepDays`, ADR 0024): a longer
 * one is a DataError.
 */
export async function listErrorGroups(
  currentUser: User,
  projectId: string,
  { period, origin }: { period: StatsPeriod; origin: ErrorsOrigin },
  now = new Date()
): Promise<ProjectErrors> {
  const project = await loadProject(currentUser, projectId, "view", {
    _id: 1,
  });
  const { keepDays } = await loadLaunchSettings();
  if (periodDays(period) > keepDays) {
    throw new DataError(
      `Launches are kept for ${keepDays} days: choose a period of at most ${keepDays} days`,
      { code: "period_exceeds_retention", keepDays }
    );
  }

  const since = periodStart(period, now);
  const { failed, groups } = await launchHistory.errorGroups({
    project: project._id,
    since,
    origin,
    limit: ERROR_GROUPS_LIMIT,
  });

  return new ProjectErrors({
    keepDays,
    since,
    failedLaunches: failed,
    groups: groups.map(({ latest, origins, ...group }) =>
      toInstance(
        {
          ...group,
          ...(latest.nodeTitle && { nodeTitle: latest.nodeTitle }),
          sample: latest.message,
          summary: errorSummary({
            message: latest.message,
            cause: latest.cause ?? undefined,
          }),
          origins: [...origins].sort(),
        },
        ErrorGroup
      )
    ),
  });
}
