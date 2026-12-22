import { Location } from "@angular/common";
import { inject } from "@angular/core";
import { NavigationError } from "@angular/router";
import { Observable } from "rxjs";
import { ProjectManager, SaveStatus } from "src/services/project.manager";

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

/** What recovering from a stale chunk reads and does. */
export interface ChunkRecovery {
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  projects: { status(): SaveStatus | null; flush(): Observable<boolean> };
  reload: () => void;
}

/**
 * Reloads the page for a stale chunk. Pending project edits are saved first;
 * when they can't be saved the page stays, with its edits and the failed
 * navigation. Returns whether it took care of the error.
 */
export function recoverFromChunkError(
  error: unknown,
  { storage, projects, reload }: ChunkRecovery,
): boolean {
  if (!storage || !shouldReloadForChunk(error, storage)) return false;
  const status = projects.status();
  if (status === null || status === "saved") {
    reload();
    return true;
  }
  projects.flush().subscribe((saved) => {
    if (saved) reload();
  });
  return true;
}

/**
 * Loads the target URL with the new build when the navigation failed for a
 * stale chunk; false for any other error (see providers/navigation-error).
 */
export function reloadOnChunkLoadError({
  error,
  url,
}: NavigationError): boolean {
  const target = inject(Location).prepareExternalUrl(url);
  return recoverFromChunkError(error, {
    storage: sessionStorageOrNull(),
    projects: inject(ProjectManager),
    reload: () => window.location.assign(target),
  });
}

/** The getter itself throws where storage is blocked. */
function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
