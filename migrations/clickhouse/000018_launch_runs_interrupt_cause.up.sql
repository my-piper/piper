-- why an interrupted Launch was interrupted (models/interrupt-cause.ts), empty
-- for a run of any other status and for rows written before. The Kafka
-- consumer is recreated with the new column, its group keeps the offsets
DROP VIEW IF EXISTS launch_runs_mv;
DROP TABLE IF EXISTS launch_runs_consumer;
ALTER TABLE launch_runs
  ADD COLUMN IF NOT EXISTS interruptCause LowCardinality(String);
CREATE TABLE launch_runs_consumer (
  launchedAt DateTime64(3),
  startedAt DateTime64(3),
  finishedAt DateTime64(3),
  launch String,
  project String,
  pipeline String,
  launchedBy String,
  scope String,
  status String,
  queuedMs UInt32,
  durationMs UInt32,
  deploy String,
  parent String,
  parentNode String,
  callers Array(String),
  interruptCause LowCardinality(String)
) ENGINE = Kafka(
  'kafka:9092',
  'pipeline.runs.launches',
  'piper-clickhouse',
  'JSONEachRow'
);
CREATE MATERIALIZED VIEW launch_runs_mv TO launch_runs AS
SELECT *
FROM launch_runs_consumer;
