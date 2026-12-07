-- who caused an error: "user" (the input or content was rejected) or "app".
-- The Kafka consumer is recreated with the new column, its group keeps the
-- offsets. Rows written before have an empty kind
DROP VIEW IF EXISTS pipeline_errors_mv;
DROP TABLE IF EXISTS pipeline_errors_consumer;
ALTER TABLE pipeline_errors
  ADD COLUMN IF NOT EXISTS kind LowCardinality(String);
CREATE TABLE pipeline_errors_consumer (
  occurredAt DateTime,
  launch String,
  project String,
  projectTitle String,
  node String,
  nodeTitle String,
  attempt UInt32,
  maxAttempts UInt32,
  message String,
  kind LowCardinality(String)
) ENGINE = Kafka(
  'kafka:9092',
  'pipeline.errors',
  'piper-clickhouse',
  'JSONEachRow'
);
CREATE MATERIALIZED VIEW pipeline_errors_mv TO pipeline_errors AS
SELECT *
FROM pipeline_errors_consumer;
