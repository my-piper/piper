-- where a Launch was called from: its Deploy, parent Launch and node, and the
-- "<project>:<node>" hops from the top-level Launch. The Kafka consumers are
-- recreated with the new columns, their group keeps the offsets
DROP VIEW IF EXISTS launch_runs_mv;
DROP TABLE IF EXISTS launch_runs_consumer;
ALTER TABLE launch_runs
  ADD COLUMN IF NOT EXISTS deploy String,
  ADD COLUMN IF NOT EXISTS parent String,
  ADD COLUMN IF NOT EXISTS parentNode String,
  ADD COLUMN IF NOT EXISTS callers Array(String);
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
  callers Array(String)
) ENGINE = Kafka(
  'kafka:9092',
  'pipeline.runs.launches',
  'piper-clickhouse',
  'JSONEachRow'
);
CREATE MATERIALIZED VIEW launch_runs_mv TO launch_runs AS
SELECT *
FROM launch_runs_consumer;
DROP VIEW IF EXISTS node_executions_mv;
DROP TABLE IF EXISTS node_executions_consumer;
ALTER TABLE node_executions
  ADD COLUMN IF NOT EXISTS deploy String,
  ADD COLUMN IF NOT EXISTS parent String,
  ADD COLUMN IF NOT EXISTS parentNode String,
  ADD COLUMN IF NOT EXISTS callers Array(String);
CREATE TABLE node_executions_consumer (
  startedAt DateTime64(3),
  finishedAt DateTime64(3),
  launch String,
  project String,
  pipeline String,
  node String,
  launchedBy String,
  execution String,
  result String,
  waitMs UInt32,
  durationMs UInt32,
  activeMs UInt32,
  invocations UInt32,
  attempts UInt16,
  deploy String,
  parent String,
  parentNode String,
  callers Array(String)
) ENGINE = Kafka(
  'kafka:9092',
  'pipeline.runs.executions',
  'piper-clickhouse',
  'JSONEachRow'
);
CREATE MATERIALIZED VIEW node_executions_mv TO node_executions AS
SELECT *
FROM node_executions_consumer;
