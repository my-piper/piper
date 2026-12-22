import { Observable, of, Subject } from "rxjs";
import {
  CHUNK_RELOAD_KEY,
  CHUNK_RELOAD_WINDOW,
  recoverFromChunkError,
  shouldReloadForChunk,
} from "src/providers/chunk-reload";
import { SaveStatus } from "src/services/project.manager";

function memoryStorage(entries: Record<string, string> = {}) {
  return {
    getItem: (key: string) => entries[key] ?? null,
    setItem: (key: string, value: string) => {
      entries[key] = value;
    },
    entries,
  };
}

const NOW = 1_000_000;

describe("chunk reload", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://piper/chunk-a.js",
    "error loading dynamically imported module: https://piper/chunk-a.js",
    "Importing a module script failed.",
  ])("reloads for %s", (message) => {
    const storage = memoryStorage();

    const reload = shouldReloadForChunk(new TypeError(message), storage, NOW);

    expect(reload).toBe(true);
    expect(storage.entries[CHUNK_RELOAD_KEY]).toBe(String(NOW));
  });

  it("leaves other navigation errors alone", () => {
    const storage = memoryStorage();

    const reload = shouldReloadForChunk(
      new Error("resolver failed"),
      storage,
      NOW,
    );

    expect(reload).toBe(false);
    expect(storage.entries).toEqual({});
  });

  it("does not reload twice within the window", () => {
    const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: String(NOW - 1000) });
    const error = new TypeError("Failed to fetch dynamically imported module");

    const reload = shouldReloadForChunk(error, storage, NOW);

    expect(reload).toBe(false);
  });

  it("reloads again once the window has passed", () => {
    const last = NOW - CHUNK_RELOAD_WINDOW - 1;
    const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: String(last) });
    const error = new TypeError("Failed to fetch dynamically imported module");

    const reload = shouldReloadForChunk(error, storage, NOW);

    expect(reload).toBe(true);
  });

  it("does not reload when storage is unavailable", () => {
    const storage = {
      getItem: (): string | null => {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem: (): void => undefined,
    };
    const error = new TypeError("Failed to fetch dynamically imported module");

    const reload = shouldReloadForChunk(error, storage, NOW);

    expect(reload).toBe(false);
  });
});

function recovery(status: SaveStatus | null, flushed: Observable<boolean>) {
  const reloads: string[] = [];
  return {
    reloads,
    deps: {
      storage: memoryStorage(),
      projects: {
        status: () => status,
        flush: () => flushed,
      },
      reload: () => {
        reloads.push("reload");
      },
    },
  };
}

describe("chunk recovery", () => {
  const stale = new TypeError("Failed to fetch dynamically imported module");

  it("reloads at once without pending project edits", () => {
    const { reloads, deps } = recovery(null, of(true));

    const handled = recoverFromChunkError(stale, deps);

    expect(handled).toBe(true);
    expect(reloads).toEqual(["reload"]);
  });

  it("saves pending project edits before reloading", () => {
    const flushed = new Subject<boolean>();
    const { reloads, deps } = recovery("dirty", flushed);

    recoverFromChunkError(stale, deps);
    const beforeSave = [...reloads];
    flushed.next(true);

    expect(beforeSave).toEqual([]);
    expect(reloads).toEqual(["reload"]);
  });

  it("stays when pending project edits can't be saved", () => {
    const { reloads, deps } = recovery("error", of(false));

    recoverFromChunkError(stale, deps);

    expect(reloads).toEqual([]);
  });

  it("stays when storage is blocked", () => {
    const { reloads, deps } = recovery(null, of(true));

    const handled = recoverFromChunkError(stale, { ...deps, storage: null });

    expect(handled).toBe(false);
    expect(reloads).toEqual([]);
  });
});
