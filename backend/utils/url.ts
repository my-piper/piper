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

// An object as "<bucket>/<key>", with each segment of its key percent-encoded
export function objectPath(bucket: string, key: string) {
  const path = key
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return [bucket, path].join("/");
}

// The public URL of an object, with each segment of its key percent-encoded
export function objectUrl(base: string, bucket: string, key: string) {
  return [base, objectPath(bucket, key)].join("/");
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

const USERINFO_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/?#@]*):[^\s/?#@]*@/gi;
const SECRET_PARAM =
  /([?&][^\s=&#]*(?:pass|secret|token|key|auth(?!(?:source|mechanism)=))[^\s=&#]*=)[^\s&#"]*/gi;

// Text with the credentials of the URLs in it masked: the password of their
// userinfo and the values of password, secret, token, key and auth parameters (not authSource or authMechanism),
// for log lines that name a connection or quote a failed command
export function redactCredentials(text: string) {
  return text
    .replace(USERINFO_PASSWORD, "$1:***@")
    .replace(SECRET_PARAM, "$1***");
}
