/**
 * JSON text of a value with every object's keys sorted, so equal values give
 * equal text whatever order their keys were set in (a content hash, #941).
 * Otherwise as `JSON.stringify`: arrays keep their order, `toJSON` is called
 * (a Date gives its ISO string), object entries that are `undefined`, a
 * function or a symbol are left out and become `null` in arrays, and
 * non-finite numbers become `null`. Answers `undefined` for a value that
 * `JSON.stringify` answers `undefined` for.
 */
export function stableStringify(value: unknown): string | undefined {
  const json = toJSON(value);
  if (json === null || typeof json !== "object") {
    return JSON.stringify(json);
  }
  if (Array.isArray(json)) {
    return `[${json.map((item) => stableStringify(item) ?? "null").join(",")}]`;
  }
  const entries = Object.keys(json)
    .sort()
    .flatMap((key) => {
      const text = stableStringify((json as Record<string, unknown>)[key]);
      return text === undefined ? [] : [`${JSON.stringify(key)}:${text}`];
    });
  return `{${entries.join(",")}}`;
}

function toJSON(value: unknown): unknown {
  return value !== null &&
    typeof value === "object" &&
    typeof (value as { toJSON?: unknown }).toJSON === "function"
    ? (value as { toJSON: () => unknown }).toJSON()
    : value;
}
