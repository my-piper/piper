export function stringifyParams(obj: object) {
  const params = [];
  Object.keys(obj).forEach((key) => {
    const isObject = typeof obj[key] === "object";
    const isArray = isObject && obj[key]?.length >= 0;
    if (!isObject) {
      params.push(`${key}=${obj[key]}`);
    }

    if (isObject && isArray) {
      obj[key].forEach((element) => {
        params.push(`${key}=${encodeURIComponent(element)}`);
      });
    }
  });

  return params.join("&");
}

// The public URL of an object, with each segment of its key percent-encoded
export function objectUrl(base: string, bucket: string, key: string) {
  const path = key
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return [base, bucket, path].join("/");
}

// A URL with the characters that need it percent-encoded (spaces, …), keeping
// existing escapes; data URIs and values that are not URLs stay as they are
export function normalizeUrl(value: string) {
  if (value.startsWith("data:")) {
    return value;
  }
  try {
    return new URL(value).href;
  } catch {
    return value;
  }
}

// The path of a URL under a base URL, as written or normalized, or null when
// the URL is not under it
export function pathUnder(url: string, base: string): string | null {
  const bases = new Set([base, normalizeUrl(base).replace(/\/+$/, "")]);
  for (const prefix of bases) {
    if (url.startsWith(`${prefix}/`)) {
      return url.substring(prefix.length + 1);
    }
  }
  return null;
}
