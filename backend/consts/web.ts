import "utils/env";
import { S3_BASE_URL, S3_ENDPOINT_URL } from "consts/s3";

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

// Hosts `download()` may reach on a private address: our own storage, plus
// DOWNLOAD_ALLOWED_HOSTS (comma-separated host names, e.g. a model server on
// the private network whose output URLs Nodes return).
export const DOWNLOAD_ALLOWED_HOSTS: ReadonlySet<string> = new Set(
  [
    hostOf(S3_BASE_URL),
    hostOf(S3_ENDPOINT_URL),
    ...(process.env["DOWNLOAD_ALLOWED_HOSTS"] || "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host.length > 0),
  ].filter((host): host is string => !!host)
);

export const DOWNLOAD_MAX_REDIRECTS = 5;
