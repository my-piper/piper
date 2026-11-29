import clickhouse from "core-kit/packages/clickhouse";
import { PipelineFinishedMetric } from "models/pipeline-finished-metric";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import { toModels } from "utils/models";

/**
 * The metric recorded when a Launch the user may see finished, or null
 * before that.
 */
export async function getFinishedMetric(
  currentUser: User,
  launch: string
): Promise<PipelineFinishedMetric | null> {
  await loadLaunch(currentUser, launch, "view");

  const [metric] = toModels(
    await (
      await clickhouse.query({
        query: `select * from pipeline_metrics_finished where launch = {launch: String} limit 1`,
        format: "JSONEachRow",
        query_params: { launch },
      })
    ).json(),
    PipelineFinishedMetric
  );
  return metric ?? null;
}
