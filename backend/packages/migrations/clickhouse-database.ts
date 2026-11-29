import {
  CLICKHOUSE_DB,
  CLICKHOUSE_NATIVE_URL,
  CLICKHOUSE_PASSWORD,
  CLICKHOUSE_USER,
} from "core-kit/packages/clickhouse/consts";
import qs from "qs";

/**
 * The ClickHouse database the migrations apply to: where it is, for logs, and
 * the `migrate` tool's database URL, which carries the credentials.
 */
export function clickhouseMigrationDatabase(): {
  location: string;
  url: string;
} {
  const connection = qs.stringify({
    database: CLICKHOUSE_DB,
    "x-multi-statement": true,
    "x-migrations-table-engine": "MergeTree",
    ...(CLICKHOUSE_USER && { username: CLICKHOUSE_USER }),
    ...(CLICKHOUSE_PASSWORD && { password: CLICKHOUSE_PASSWORD }),
  });
  return {
    location: `${CLICKHOUSE_NATIVE_URL}/${CLICKHOUSE_DB}`,
    url: `clickhouse://${CLICKHOUSE_NATIVE_URL}?${connection}`,
  };
}
