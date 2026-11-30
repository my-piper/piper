ALTER TABLE launch_runs MODIFY TTL toDateTime(launchedAt) + INTERVAL 7 DAY;
