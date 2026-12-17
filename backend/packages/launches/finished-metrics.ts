import clickhouse from "app/clickhouse";
import { PipelineFinishedMetric } from "models/pipeline-finished-metric";
import { toModels } from "utils/models";

/**
 * How long before the earliest launch a finish may be recorded: the worker
 * that records it and the server that launched it may run on clocks apart.
 */
const CLOCK_SKEW_S = 300;

/**
 * The seconds from start to finish (`fromStart`) of each of these Launches
 * that finished, by Launch, in one ClickHouse read. The table is ordered by
 * `finishedAt`, so the read is bounded by the earliest launch too. It does
 * not check access: the caller loaded the Launches for the user.
 */
export async function finishedSecondsOf(
  launches: { _id: string; launchedAt?: Date }[]
): Promise<Map<string, number>> {
  if (launches.length === 0) {
    return new Map();
  }
  const times = launches
    .map(({ launchedAt }) => launchedAt?.getTime())
    .filter((time) => Number.isFinite(time));
  const since =
    times.length === launches.length
      ? Math.max(0, Math.floor(Math.min(...times) / 1000) - CLOCK_SKEW_S)
      : 0;
  const metrics = toModels(
    await (
      await clickhouse.query({
        query: `select launch, fromStart from pipeline_metrics_finished
          where finishedAt >= toDateTime({since: UInt32})
            and launch in {launches: Array(String)}
          limit 1 by launch`,
        format: "JSONEachRow",
        query_params: {
          since,
          launches: launches.map(({ _id }) => _id),
        },
      })
    ).json(),
    PipelineFinishedMetric
  );
  return new Map(metrics.map(({ launch, fromStart }) => [launch, fromStart]));
}
