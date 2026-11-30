import clickhouse from "core-kit/packages/clickhouse";
import { LaunchRun, LaunchRunStatus } from "models/launch-run";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import { toModels } from "utils/models";

/**
 * The recorded outcome of a finished Launch the user may see (one row per
 * Launch, written by recordLaunchRun), or null while it is unfinished or
 * after the row expired.
 */
export async function getLaunchRun(
  currentUser: User,
  launch: string
): Promise<LaunchRun | null> {
  await loadLaunch(currentUser, launch, "view");

  const [run] = toModels(
    await (
      await clickhouse.query({
        query: `select * from launch_runs where launch = {launch: String} limit 1`,
        format: "JSONEachRow",
        query_params: { launch },
      })
    ).json(),
    LaunchRun
  );
  return run ?? null;
}

/**
 * The recorded outcome of each of the Launches that has a launch run, by
 * Launch; a Launch without one (unfinished, or its row expired) is left out.
 * It does not check access: the caller loaded the Launches for the user.
 */
export async function launchRunStatuses(
  launches: string[]
): Promise<Map<string, LaunchRunStatus>> {
  if (launches.length === 0) {
    return new Map();
  }
  const rows = toModels(
    await (
      await clickhouse.query({
        query: `select launch, status from launch_runs where launch in {launches: Array(String)}`,
        format: "JSONEachRow",
        query_params: { launches },
      })
    ).json(),
    LaunchRun
  );
  return new Map(rows.map(({ launch, status }) => [launch, status]));
}
