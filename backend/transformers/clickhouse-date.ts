import { TransformationType } from "core-kit/packages/transform";

// A ClickHouse DateTime or DateTime64(3) as JSONEachRow reads and writes it:
// "yyyy-MM-dd HH:mm:ss" or "yyyy-MM-dd HH:mm:ss.SSS", without a zone. The
// ClickHouse server runs in UTC and the Kafka engine only parses this basic
// form (no "T", no "Z"), so the value is always UTC, whatever the time zone of
// the Node process.
const CLICKHOUSE_DATE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/;

// The column type the value is written for: a DateTime column refuses the
// fractional part (checked on clickhouse-server 24.8.4).
export type ClickhouseDateColumn = "DateTime" | "DateTime64";

export function parseClickhouseDate(source: string): Date | null {
  const match = CLICKHOUSE_DATE.exec(source);
  const date = new Date(match ? `${match[1]}T${match[2]}Z` : source);
  return isNaN(date.getTime()) ? null : date;
}

export function formatClickhouseDate(
  date: Date,
  column: ClickhouseDateColumn = "DateTime64"
): string {
  // toISOString is "yyyy-MM-ddTHH:mm:ss.SSSZ" in UTC.
  const length = column === "DateTime" ? 19 : 23;
  return date.toISOString().slice(0, length).replace("T", " ");
}

export const clickhouseDateTransformer =
  (column: ClickhouseDateColumn = "DateTime64") =>
  ({
    value,
    type,
  }: {
    value: string | Date | null | undefined;
    type: TransformationType;
  }) => {
    switch (type) {
      case TransformationType.PLAIN_TO_CLASS:
        if (value instanceof Date) {
          return value;
        }
        return value ? parseClickhouseDate(value) : null;
      case TransformationType.CLASS_TO_PLAIN:
        return value instanceof Date
          ? formatClickhouseDate(value, column)
          : undefined;
      default:
        throw new Error("It is not supported");
    }
  };
