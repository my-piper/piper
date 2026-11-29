import clickhouse from "core-kit/packages/clickhouse";
import { LaunchRun } from "models/launch-run";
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
