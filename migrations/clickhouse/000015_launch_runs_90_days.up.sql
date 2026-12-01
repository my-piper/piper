-- project stats read launch_runs for their 7/30/90-day periods, launch_runs_daily stays for Grafana's 12-month panels
ALTER TABLE launch_runs MODIFY TTL toDateTime(launchedAt) + INTERVAL 90 DAY;
