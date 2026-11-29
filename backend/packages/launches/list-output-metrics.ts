import clickhouse from "core-kit/packages/clickhouse";
import { PipelineOutputMetric } from "models/pipeline-output-metric";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import { toModels } from "utils/models";

/** The metrics of the pipeline outputs of a Launch the user may see, by output. */
export async function listOutputMetrics(
  currentUser: User,
  launch: string
): Promise<Record<string, PipelineOutputMetric>> {
  await loadLaunch(currentUser, launch, "view");

  const metrics = toModels(
    await (
      await clickhouse.query({
        query: `select * from pipeline_metrics_outputs where launch = {launch: String}`,
        format: "JSONEachRow",
        query_params: { launch },
      })
    ).json(),
    PipelineOutputMetric
  );

  const outputs: Record<string, PipelineOutputMetric> = {};
  for (const metric of metrics) {
    outputs[metric.output] = metric;
  }
  return outputs;
}
