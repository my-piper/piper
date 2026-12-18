import { Location } from "@angular/common";
import { inject } from "@angular/core";
import { NavigationError } from "@angular/router";

// Chrome, Firefox and Safari word a failed dynamic import differently.
const CHUNK_LOAD_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

export const CHUNK_RELOAD_KEY = "piper.chunkReloadAt";

/** A second failure this soon after a reload is not a stale build: give up. */
export const CHUNK_RELOAD_WINDOW = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return CHUNK_LOAD_ERROR.test(message);
}

/**
 * Whether to reload the page for a failed navigation: its lazy chunk belongs
 * to another build, because the tab was opened before a deploy or the page
 * came from a replica on the other build (#953). Reloads once per window, so
 * a chunk that is really missing does not loop.
 */
export function shouldReloadForChunk(
  error: unknown,
  storage: Pick<Storage, "getItem" | "setItem">,
  now = Date.now(),
): boolean {
  if (!isChunkLoadError(error)) return false;
  try {
    const last = Number(storage.getItem(CHUNK_RELOAD_KEY));
    if (last && now - last < CHUNK_RELOAD_WINDOW) return false;
    storage.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    // without storage there is no loop guard: keep the error, do not reload
    return false;
  }
}

/** For withNavigationErrorHandler: loads the target URL with the new build. */
export function reloadOnChunkLoadError({ error, url }: NavigationError): void {
  if (!shouldReloadForChunk(error, sessionStorage)) return;
  window.location.assign(inject(Location).prepareExternalUrl(url));
}
