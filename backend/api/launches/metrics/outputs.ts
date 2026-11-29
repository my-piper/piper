import api from "app/api";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import clickhouse from "core-kit/packages/clickhouse";
import { PipelineOutputMetric } from "models/pipeline-output-metric";
import { handle, toModels } from "utils/http";
import { loadLaunch } from "packages/access";

api.get(
  "/api/launches/:launch/metrics/outputs",
  handle(({ currentUser }) => async ({ params: { launch } }) => {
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

    const outputs = {};
    for (const metric of metrics) {
      outputs[metric.output] = metric;
    }

    return outputs;
  })
);
